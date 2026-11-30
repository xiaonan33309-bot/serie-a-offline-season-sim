import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const read=name=>JSON.parse(readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const league=read('season');Engine.configure(read('model'));
const f={...league.fixtures[0],status:'scheduled',kickoff:100000};
const clubs=[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id));
const players=clubs.map(c=>league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
function game(seed=7){
  return Engine.make({f,clubs,players,now:99000,seed,controlled:0,verified:true,incidentVersion:1});
}
test('enabling the independent incident generator preserves every football action until an injury occurs',()=>{
  const old=Engine.make({f,clubs,players,now:99000,seed:7,controlled:0,verified:true});
  const current=game();current.incidents.threshold=10000;
  Engine.advance(old,old.start+16000);Engine.advance(current,current.start+16000);
  assert.deepEqual(current.events,old.events);assert.deepEqual(current.score,old.score);
  assert.equal(current.rng,old.rng);assert.equal(current.elapsed,old.elapsed);
  assert.equal(old.incidents,undefined);
});
function independentDraws(seed){
  const draw=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296};
  draw();return [draw(),draw()];
}
function force(s,side,slot,withdraw){
  const wanted=s.teams[side].ids[slot];
  const field=s.teams.flatMap(t=>t.ids.map((id,i)=>({id,weight:i===0?.7:1})).filter(p=>p.id));
  const total=field.reduce((n,p)=>n+p.weight,0),index=field.findIndex(p=>p.id===wanted);
  const lo=field.slice(0,index).reduce((n,p)=>n+p.weight,0);
  let rng=1;
  for(;rng<100000;rng++){
    const [pick,reason]=independentDraws(rng);
    if(pick*total>lo+.2&&pick*total<lo+field[index].weight-.2&&(reason<.32)===withdraw)break;
  }
  assert.ok(rng<100000);
  Engine.advance(s,s.start+s.elapsed);
  s.incidents.threshold=0;s.incidents.seconds=60;s.incidents.rng=rng;
  Engine.advance(s,s.start+s.next);
  const event=s.events.find(e=>e.kind==='injury'&&e.a===wanted);
  assert.ok(event);
  return event;
}
test('a treated player stays on, treatment consumes actual referee time and survives a checkpoint',()=>{
  const s=game(),team=s.teams[0],id=team.ids[4];
  const event=force(s,0,4,false);
  assert.equal(event.reason,'continues');assert.ok(team.ids.includes(id));
  assert.equal(team.squad[id].stats.injuries,1);assert.equal(team.squad[id].stats.injuryWithdrawals,0);
  const copy=structuredClone(s);const delay=s.referee.delay,old=s.referee.lost;
  assert.ok(delay>=18);
  Engine.advance(s,s.start+s.next);
  assert.ok(s.referee.lost>=old+delay);
  Device.restore(JSON.stringify(copy));
  const full=Device.finishTime(f.id);
  Device.tickQuiet(f.id,full);
  Engine.advance(s,full);
  assert.deepEqual(JSON.parse(Device.save(f.id)),JSON.parse(JSON.stringify(s)));
});
test('a controlled withdrawal leaves a replaceable vacancy through a formation change',()=>{
  const s=game(),team=s.teams[0],id=team.ids[4],out=team.squad[id];
  const event=force(s,0,4,true),removedAt=out.exited;
  assert.equal(event.reason,'withdrawn');assert.equal(team.ids.filter(Boolean).length,10);
  assert.ok(!s.motion.to.some(m=>m.id===id));assert.equal(out.stats.injuryWithdrawals,1);
  Engine.tactics(s,0,'shape','3-5-2');
  assert.equal(team.ids[team.injuryVacancies[id]],null);
  const sub=team.bench.find(key=>team.squad[key].role!=='GK'&&!team.ids.some(on=>on&&team.squad[on].number===team.squad[key].number));
  Engine.tactics(s,0,'sub',[{out:id,in:sub}]);
  for(let i=0;i<600 && !team.ids.includes(sub);i++)Engine.advance(s,s.start+s.next);
  assert.ok(team.ids.includes(sub));assert.equal(team.subs,1);assert.equal(team.windows,1);
  assert.equal(team.squad[id].exited,removedAt);assert.ok(!team.ids.includes(id));
  assert.equal(s.events.find(e=>e.kind==='sub'&&e.a===id)?.b,sub);
  for(const off of [id,null])assert.throws(()=>Engine.tactics(s,0,'sub',[{out:off,in:team.bench.at(-1)}]),/subChoice/);
});
test('AI and keeper withdrawals replace immediately when permitted, while limits cause a short-handed side',()=>{
  for(const [side,slot] of [[1,6],[0,0]]){
    const s=game(),team=s.teams[side],id=team.ids[slot];
    force(s,side,slot,true);
    assert.equal(team.subs,1);assert.equal(team.ids.filter(Boolean).length,11);
    assert.notEqual(team.ids[slot],id);assert.equal(team.windows,1);
    assert.equal(team.squad[id].injury,'withdrawn');
  }
  for(const [field,value,reason] of [['subs',5,'noSubstitutions'],['windows',3,'noWindow'],['bench',[],'noReplacement']]){
    const s=game(),team=s.teams[1];team[field]=value;
    const e=force(s,1,0,true);
    assert.equal(e.reason,reason);assert.ok(team.ids[0]);assert.equal(team.ids.filter(Boolean).length,10);
    Engine.advance(s,s.start+600);
    assert.equal(team.ids.filter(Boolean).length,10);
  }
});
test('a seven-player team may replace an injured player, and otherwise abandons immediately',()=>{
  for(const available of [true,false]){
    const s=game(),team=s.teams[0];
    for(let i=7;i<=10;i++)team.ids[i]=null;
    if(!available)team.subs=5;
    force(s,0,2,true);
    assert.equal(s.phase,available?'playing':'abandoned');
    assert.equal(team.ids.filter(Boolean).length,available?7:6);
    if(!available)assert.equal(s.events.at(-1).kind,'abandoned');
  }
  const keeperGame=game(),team=keeperGame.teams[0],oldKeeper=team.ids[0];
  for(let i=7;i<=10;i++)team.ids[i]=null;
  team.bench=team.bench.filter(id=>team.squad[id].role!=='GK');
  force(keeperGame,0,0,true);
  assert.equal(keeperGame.phase,'playing');assert.equal(team.ids.filter(Boolean).length,7);
  assert.notEqual(team.ids[0],oldKeeper);assert.notEqual(team.squad[team.ids[0]].role,'GK');
  assert.equal(team.subs,1);
});
test('a completed simulated report counts injuries and contains no modified real roster rows',()=>{
  const s=game(),original=JSON.stringify(players),id=s.teams[1].ids[7];
  force(s,1,7,true);Engine.advance(s,s.start+18000);
  assert.equal(s.phase,'final');
  const row=Engine.report(s).find(p=>p.id===id);
  assert.equal(row.stats.injuries,1);assert.equal(row.stats.injuryWithdrawals,1);
  assert.equal(JSON.stringify(players),original);
});
