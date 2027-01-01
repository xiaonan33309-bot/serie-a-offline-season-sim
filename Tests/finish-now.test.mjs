import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const resource=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const season=resource('season');
const f={...season.fixtures[0],status:'scheduled',kickoff:100000};
const clubs=[f.home,f.away].map(id=>season.clubs.find(c=>c.id===id));
const players=clubs.map(c=>season.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
Engine.configure(resource('model'));
function start(seed){
  Device.restore(Device.start({f,clubs,players,now:99400,seed,verified:true,controlled:0,speed:4}));
}

test('finishing now plays to full time at once, ends no later than now and lets the assistant substitute',()=>{
  start(71429);
  Device.tick(f.id,99700);
  const result=Device.finishNow(f.id,99701);
  assert.equal(result.phase,'final');
  const state=JSON.parse(Device.save(f.id));
  assert.ok(state.endedAt<=99701);
  assert.equal(state.autoManage,true);
  assert.ok(state.teams[0].subs>0,'the managed side made substitutions');
  assert.deepEqual(Device.tick(f.id,99702).score,result.score);
  assert.ok(Device.report(f.id).length>=22);
});

test('a paused match cannot be finished until it is resumed',()=>{
  start(5);
  Device.restore(Device.interrupt(f.id,99800));
  assert.throws(()=>Device.finishNow(f.id,99900),/paused/);
});

test('a managed side makes planned substitutions only when handed to the assistant',()=>{
  start(17);
  const manual=JSON.parse(Device.save(f.id));manual.pace={speed:4,wall:99400,sim:manual.start};
  Device.restore(JSON.stringify(manual));
  Device.tick(f.id,99400+3*3600/4);
  const without=JSON.parse(Device.save(f.id));
  assert.equal(without.phase,'final');
  assert.equal(without.teams[0].subs,0);
  start(17);
  Device.autoManage(f.id,99400,true);
  Device.tick(f.id,99400+3*3600/4);
  const assisted=JSON.parse(Device.save(f.id));
  assert.ok(assisted.teams[0].subs>0);
  Device.autoManage(f.id,99400+3*3600/4,false);
  assert.equal(JSON.parse(Device.save(f.id)).autoManage,undefined);
});

test('the match view lists every goal and card with its player, beyond the last 35 commentary lines',()=>{
  start(71429);
  Device.tick(f.id,99700);
  Device.finishNow(f.id,99701);
  const view=Device.finalView(f.id),log=Device.log(f.id).slice().reverse();
  const expected=log.filter(e=>['goal','ownGoal','yellow','red'].includes(e.kind));
  assert.deepEqual(view.keyEvents.map(e=>e.id),expected.map(e=>e.id));
  assert.ok(view.events.length<=35&&log.length>35);
  const goals=[0,0];
  for(const e of view.keyEvents){
    assert.ok(e.a,'each goal and card names a player');
    if(e.kind==='goal')goals[e.side]++;else if(e.kind==='ownGoal')goals[1-e.side]++;
  }
  assert.deepEqual(goals,view.score);
});

// The app plays the rest of a match in a second engine, away from the main thread (MatchFinisher in Runtime.swift).
test('a saved match finishes the same in another engine',()=>{
  start(4471);
  Device.tick(f.id,99700);
  const saved=Device.save(f.id),context=vm.createContext({});
  for(const file of ['Film/net.js','engine.js','device.js'])
    vm.runInContext(fs.readFileSync(new URL('../Touchline/Resources/'+file,import.meta.url),'utf8'),context);
  context.Engine.configure(resource('model'));
  context.Device.restore(saved);
  const there=context.Device.finishNow(f.id,99701),here=Device.finishNow(f.id,99701);
  assert.deepEqual([there.phase,...there.score],[here.phase,...here.score]);
  assert.equal(context.Device.save(f.id),Device.save(f.id));
});

test('settling a stored match gives what the app stores of it and leaves no match behind',()=>{
  start(71429);
  const raw=Device.save(f.id),meta={app:'1',policy:17};
  Device.finishNow(f.id,99701);
  const state=Device.save(f.id),report=Device.report(f.id),share=Device.share(f.id,meta);
  const done=Device.settle(raw,99701,meta),check=JSON.parse(done.check),final=JSON.parse(state);
  assert.equal(done.state,state);
  assert.equal(done.phase,'final');
  assert.deepEqual(done.score,final.score);
  assert.deepEqual(JSON.parse(done.report),JSON.parse(JSON.stringify(report)));
  assert.equal(done.share,share);
  for(const key of ['fixture','phase','score','endedAt','start','elapsed'])assert.deepEqual(check[key],final[key]);
  assert.throws(()=>Device.finishNow(f.id,99702),/paused/);
  assert.equal(Device.settle(raw,99701,null).share,null);
});
