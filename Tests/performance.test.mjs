import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { DatabaseSync } from 'node:sqlite';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const resource=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const season=resource('season');
const f={...season.fixtures[0],status:'scheduled',kickoff:100000};
const clubs=[f.home,f.away].map(id=>season.clubs.find(c=>c.id===id));
const players=clubs.map(c=>season.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
function start(){
  Engine.configure(resource('model'));
  const raw=Device.start({f,clubs,players,now:99400,seed:71429,verified:true,controlled:0});
  Device.restore(raw);
  return raw;
}
test('live selection retains frozen traits and positions across a restore and omits them from deltas',()=>{
  const state=JSON.parse(start()),team=state.teams[0];
  const starter=team.squad[team.ids[1]],reserve=team.squad[team.bench[0]],legacy=team.squad[team.ids[2]];
  const centre={id:'test-centre-back',en:'Centre-back',zh:'中后卫',ja:'センターバック'};
  const left={id:'test-left-back',en:'Left-back',zh:'左后卫',ja:'左サイドバック'};
  starter.playingTraits={interceptionFrequency:.31,passInvolvement:-.20};
  starter.providerPosition=centre;starter.positionEvidence=[left];
  reserve.playingTraits={shotVolume:-.12};reserve.positionEvidence=[left];delete reserve.providerPosition;
  delete legacy.playingTraits;delete legacy.providerPosition;delete legacy.positionEvidence;
  const mild=team.squad[team.ids[3]];mild.playingTraits={shotVolume:.119};
  Device.restore(JSON.stringify(state));
  function check(frame){
    const players=frame.game.teams[0].players, get=id=>players.find(p=>p.id===id);
    assert.deepEqual(get(starter.id).playingTendency,{kind:'interceptionFrequency',direction:'high'});
    assert.deepEqual(get(starter.id).positions,[centre]);
    assert.deepEqual(get(reserve.id).playingTendency,{kind:'shotVolume',direction:'low'});
    assert.deepEqual(get(reserve.id).positions,[left]);
    assert.equal(get(legacy.id).playingTendency,undefined);assert.equal(get(legacy.id).positions,undefined);
    assert.equal(get(mild.id).playingTendency,undefined);
  }
  const initial=Device.tickChanges(f.id,state.start,'');check(initial);
  const delta=Device.tickChanges(f.id,state.start+60,initial.revision);
  assert.ok(delta.update.teams);
  assert.ok(!/playingTendency|positions"/.test(JSON.stringify(delta)));
  Device.restore(Device.save(f.id));
  check(Device.tickChanges(f.id,state.start+60,delta.revision));
});
// Independent consumer of the Swift wire format: keep immutable squad identity and
// apply only the newly revealed events and current on-field values sent for each side.
function mergeFrame(last,raw){
  const frame=JSON.parse(JSON.stringify(raw));
  if(frame.game)last=frame.game;
  const update=frame.update;
  if(update){
    for(const key of ['phase','half','score','added'])last[key]=update[key];
    if(update.motion)last.motion=update.motion;
    last.events=[...update.events,...last.events].slice(0,35);
    // Goals and cards come whole each time (DisplayFrame.applying in Models.swift).
    if(update.keyEvents)last.keyEvents=update.keyEvents;
    update.teams?.forEach((team,side)=>{
      for(const key of ['shape','ids','subs','windows','pending'])last.teams[side][key]=team[key];
      for(const [i,p] of last.teams[side].players.entries()){
        p.played=team.played[i];p.yellow=team.yellow[i];p.appeared=team.appeared[i];
        if(team.fitness)p.fitness=team.fitness[i];
        // As DisplayFrame.TeamUpdate.apply in Models.swift.
        if(team.red)p.red=team.red[i];
        if(team.injury)p.injury=team.injury[i];
      }
    });
  }
  for(const key of ['clock','elapsed','interval','speed'])last[key]=frame[key];
  return last;
}
test('compact live frames reconstruct the full view including cards, edits, halftime, releases and full time',()=>{
  const raw=start();
  let revision='',last,compact=0,full=0;
  let cursor='',patched,rosters=0,updates=0;
  for(let second=0;second<8400;second++){
    const t=99400+second;
    if(second===71) Device.command(f.id,t,0,'shape','3-5-2');
    if(second===72){
      const team=Device.tick(f.id,t).teams[0],reserve=team.players.find(p=>team.bench.includes(p.id)&&p.role!=='GK');
      Device.command(f.id,t,0,'sub',[{out:team.ids[5],in:reserve.id}]);
    }
    const frame=Device.tickDisplay(f.id,t,revision);
    if(frame.game){last=frame.game;full++}
    else {Object.assign(last,{elapsed:frame.elapsed,clock:frame.clock,interval:frame.interval,speed:frame.speed});compact++}
    const expected=Device.tick(f.id,t);
    const changes=Device.tickChanges(f.id,t,cursor);
    if(changes.game)rosters++;
    if(changes.update)updates++;
    patched=mergeFrame(patched,changes);cursor=changes.revision;
    // Compare serialized output to avoid shared JS object references hiding stale native state.
    assert.equal(JSON.stringify(last),JSON.stringify(expected),'second '+second);
    assert.equal(JSON.stringify(patched),JSON.stringify(expected),'changes at second '+second);
    if(frame.game)last=JSON.parse(JSON.stringify(last));
    revision=frame.revision;
    if(last.phase==='final'||last.phase==='abandoned')break;
  }
  assert.ok(compact>full);
  assert.equal(rosters,1);assert.ok(updates>100);
  Device.release(f.id);Device.restore(raw);
  assert.ok(Device.tickDisplay(f.id,99400,'').game);
  assert.ok(Device.tickChanges(f.id,99400,cursor).game);
});
test('an expired or restored display cursor reloads identity; skipped play retains the last 35 real events',()=>{
  start();
  const first=Device.tickChanges(f.id,99400,'');
  let state=mergeFrame(null,first);
  const later=Device.tickChanges(f.id,99400+2400,first.revision);
  assert.equal(later.update.events.length,35);
  state=mergeFrame(state,later);
  assert.deepEqual(state,JSON.parse(JSON.stringify(Device.tick(f.id,99400+2400))));
  assert.ok(state.keyEvents.every(e=>['goal','ownGoal','yellow','red'].includes(e.kind)));
  assert.equal(state.keyEvents.filter(e=>e.kind==='goal').length+state.keyEvents.filter(e=>e.kind==='ownGoal').length,state.score[0]+state.score[1]);
  assert.ok(Device.tickChanges(f.id,99400+2401,first.revision).game);
  Device.release(f.id);
});
test('deadline caches survive normal ticks, invalidate after tactics or resume, and quiet batches isolate failures',()=>{
  start();
  const original=Engine.advance;
  let projections=0;
  Engine.advance=function(s,now){if(now-s.start===10800)projections++;return original(s,now)};
  try{
    const first=Device.finishTime(f.id);
    Device.tick(f.id,99420);assert.equal(Device.finishTime(f.id),first);
    assert.equal(projections,1);
    Device.command(f.id,99420,0,'shape','4-4-2');Device.finishTime(f.id);assert.equal(projections,2);
    Device.interrupt(f.id,99425);Device.resume(f.id,99435,f);Device.finishTime(f.id);assert.equal(projections,3);
    const [bad,ok]=Device.tickQuietMany(['missing',f.id],99440);assert.equal(bad.error,'missing');
    assert.deepEqual(ok,{id:f.id,...Device.tickQuiet(f.id,99440)});
  }finally{Engine.advance=original;Device.release(f.id)}
});
test('an isolated background runtime projects the same deadline without changing the live checkpoint',()=>{
  start();
  const worker=vm.createContext({});
  for(const name of ['engine','device']){
    const url=new URL('../Touchline/Resources/'+name+'.js',import.meta.url);
    vm.runInContext(fs.readFileSync(url,'utf8'),worker);
  }
  worker.Engine.configure(resource('model'));
  try{
    let t=99400+2700;
    while(Device.tickQuiet(f.id,t).phase==='playing'&&t<99400+3600)t+=5;
    const game=Device.tick(f.id,t);
    assert.equal(game.phase,'break');
    Device.command(f.id,t,0,'shape','3-5-2');
    const team=game.teams[0],reserve=team.players.find(p=>team.bench.includes(p.id)&&p.role!=='GK');
    Device.command(f.id,t,0,'sub',[{out:team.ids[5],in:reserve.id}]);
    const snapshot=Device.save(f.id);
    assert.equal(worker.Device.forecast(snapshot),Device.finishTime(f.id));
    assert.equal(Device.save(f.id),snapshot);
    const interrupted=Device.interrupt(f.id,t);
    assert.throws(()=>worker.Device.forecast(interrupted),/paused/);
    const abandoned={...JSON.parse(snapshot),phase:'abandoned'};
    assert.equal(worker.Device.forecast(JSON.stringify(abandoned)),abandoned.start+abandoned.elapsed);
  }finally{Device.release(f.id)}
});
test('SQL athlete totals isolate origin, group a transferred player and retain multilingual names',()=>{
  const source=fs.readFileSync(new URL('../Touchline/Storage.swift',import.meta.url),'utf8');
  const sql=source.match(/func leaders\([\s\S]*?let sql="""([\s\S]*?)"""/)[1];
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE player_reports(origin TEXT,fixture TEXT,club TEXT,player TEXT,value TEXT)');
    const add=db.prepare('INSERT INTO player_reports VALUES(?,?,?,?,?)');
    function line(origin,id,club,goals,assists){add.run(origin,id,club,'p',JSON.stringify({en:'Player',zh:'球员',ja:'選手',stats:{goals,assists}}))}
    line('real','a','MIL',2,0);line('real','b','ROM',1,3);line('sim','a','MIL',7,4);
    const query=db.prepare(sql);query.setReturnArrays(true);
    assert.deepEqual(query.all('real','$.stats.goals','["a","b"]'),[['p','Player','球员','選手',3]]);
    assert.deepEqual(query.all('real','$.stats.goals','["b"]'),[['p','Player','球员','選手',1]]);
    assert.deepEqual(query.all('sim','$.stats.assists','["a"]'),[['p','Player','球员','選手',4]]);
  }finally{db.close()}
});
