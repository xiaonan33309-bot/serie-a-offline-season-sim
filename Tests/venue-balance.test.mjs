import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const resource=name=>JSON.parse(readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const model=resource('model'),season=resource('season');
const fixture={...season.fixtures[0],kickoff:100000,status:'scheduled'};
const clubs=[fixture.home,fixture.away].map(id=>season.clubs.find(club=>club.id===id));
const players=clubs.map(club=>season.players.filter(p=>p.club===club.id)
  .map(p=>({...p,statsCovered:true,availability:'available'})));
// Fixed test coefficients isolate checkpoint behaviour when the shipping model is retuned.
const initialSettings={homeShotLogRatio:.15,venueResponse:1.1,matchupResponse:.65,lateRisk:.17};
function input(seed){return {f:fixture,clubs,players,verified:true,controlled:0,now:99800,seed}}

test('an actual v3 checkpoint at 19:54 survives a model upgrade, a formation change and full time',{timeout:30000},()=>{
  // Generated with the pre-calibration engine and model, seed 37. This fixture includes its
  // own teams, player data, coefficients and RNG, independently of subsequent roster updates.
  const archived=gunzipSync(readFileSync(new URL('./fixtures/venue-v3-minute-20.json.gz',import.meta.url))).toString('utf8');
  const old=JSON.parse(archived),id=old.fixture;
  assert.equal(old.decisionVersion,3);
  assert.equal(old.inHalf,1194);
  assert.ok(!Object.hasOwn(old,'venuePlan'));
  Engine.configure({...model,matchBalance:initialSettings});
  Device.restore(archived);
  try{
    Device.command(id,old.start+1195,0,'shape','3-5-2');
    Device.tickQuiet(id,old.start+10800);
    const end=JSON.parse(Device.save(id)),report=Device.report(id);
    assert.deepEqual(end.score,[0,2]);
    assert.equal(end.phase,'final');
    assert.equal(end.elapsed,6678);
    const digest=createHash('sha256').update(JSON.stringify({score:end.score,events:end.events,report})).digest('hex');
    assert.equal(digest,'020a4bc3fbd63a0a745cb66b532ae0c078fa4998e43b89a5978a3a2ff852e7dd');
  }finally{Device.release(id);Engine.configure(model)}
});

test('new matches retain their frozen venue and late-match plan across a model replacement, reload and tactical change',{timeout:30000},()=>{
  const args=input(917),id=args.f.id;
  const updated={...model,matchBalance:{...initialSettings,homeShotLogRatio:.43,lateRisk:.03}};
  try{
    Engine.configure({...model,matchBalance:initialSettings});
    const raw=Device.start(args),initial=JSON.parse(raw);
    assert.equal(initial.venuePlan.lateRisk,initialSettings.lateRisk);
    assert.equal(initial.venuePlan.shotRate.length,2);
    assert.ok(initial.venuePlan.shotRate.every(value=>Number.isFinite(value)&&value>0));
    Device.restore(raw);
    Device.tickQuiet(id,args.now+1195);
    const checkpoint=Device.save(id);
    Device.command(id,args.now+2220,0,'shape','3-5-2');
    Device.tickQuiet(id,args.now+10800);
    const uninterrupted=Device.save(id);
    Device.release(id);

    Engine.configure(updated);
    assert.notDeepEqual(JSON.parse(Device.start(args)).venuePlan,initial.venuePlan);
    Device.restore(checkpoint);
    Device.command(id,args.now+2220,0,'shape','3-5-2');
    Device.tickQuiet(id,args.now+10800);
    assert.deepEqual(JSON.parse(Device.save(id)).venuePlan,initial.venuePlan);
    assert.equal(Device.save(id),uninterrupted);
  }finally{Device.release(id);Engine.configure(model)}
});

test('equal teams earn more home chances and an exceptional visitor can outweigh the venue',()=>{
  const args=input(530);
  const [home,away]=args.clubs.map(c=>c.official);
  function rates(ratings){
    Engine.configure({...model,matchBalance:initialSettings,teamModel:{...model.teamModel,teams:ratings}});
    return Engine.make(args).venuePlan.shotRate;
  }
  try{
    const equal=rates({[home]:[0,0],[away]:[0,0]});
    assert.ok(equal[0]>equal[1]);
    assert.equal(equal[0]+equal[1],2);
    const visitors=rates({[home]:[-.65,.45],[away]:[.65,-.45]});
    assert.ok(visitors[1]>visitors[0]);
    assert.ok(visitors.every(x=>x>0));
  }finally{Engine.configure(model)}
});

test('terminal scores, shots, saves and concessions reconcile to players and events for each side',{timeout:30000},()=>{
  Engine.configure({...model,matchBalance:initialSettings});
  try{
    for(const seed of [37,411,719,1291]){
      const state=Engine.make(input(seed));
      Engine.advance(state,state.start+10800);
      assert.equal(state.phase,'final');
      assert.equal(state.events.filter(e=>e.kind==='full').length,1);
      const report=Engine.report(state);
      for(const side of [0,1]){
        const team=state.teams[side],other=state.teams[1-side];
        const count=(kind,index)=>state.events.filter(e=>e.kind===kind&&e.side===index).length;
        const total=(stat,club)=>report.filter(p=>p.club===club).reduce((sum,p)=>sum+p.stats[stat],0);
        const shots=count('goal',side)+count('save',side)+count('miss',side);
        assert.equal(total('shots',team.club),shots);
        assert.equal(total('onTarget',team.club),count('goal',side)+count('save',side));
        assert.equal(total('goals',team.club),count('goal',side));
        assert.equal(total('ownGoals',other.club),count('ownGoal',1-side));
        assert.equal(total('saves',other.club),count('save',side));
        assert.equal(total('conceded',other.club),state.score[side]);
        assert.equal(state.score[side],count('goal',side)+count('ownGoal',1-side));
      }
      const lines=new Map(report.map(p=>[p.id,{shots:0,onTarget:0,goals:0,ownGoals:0,saves:0}]));
      for(const e of state.events){
        if(!['goal','ownGoal','miss','save'].includes(e.kind))continue;
        assert.ok(state.teams[e.side].squad[e.a]?.appeared);
        const player=lines.get(e.a);
        if(e.kind==='ownGoal'){player.ownGoals++;continue}
        player.shots++;
        if(e.kind==='miss')continue;
        player.onTarget++;
        if(e.kind==='goal')player.goals++;
        else{
          assert.ok(state.teams[1-e.side].squad[e.b]?.appeared);
          lines.get(e.b).saves++;
        }
      }
      for(const p of report)for(const [stat,value] of Object.entries(lines.get(p.id))){
        assert.equal(p.stats[stat],value,p.id+' '+stat);
      }
    }
  }finally{Engine.configure(model)}
});
