import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const resource=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const season=resource('season');
const f={...season.fixtures[2],status:'scheduled',kickoff:100000};
const clubs=[f.home,f.away].map(id=>season.clubs.find(c=>c.id===id));
const players=clubs.map(c=>season.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
Engine.configure(resource('model'));
const begin=99400;
const start=speed=>Device.start({f,clubs,players,now:begin,seed:5151,verified:true,controlled:0,speed});

test('a faster match plays the same football in less real time and reports when it really ends',()=>{
  const real=JSON.parse(start(undefined)),fast=JSON.parse(start(4));
  assert.equal(real.pace,undefined);assert.deepEqual(fast.pace,{speed:4,wall:begin,sim:begin});
  const realEnd=Device.forecast(JSON.stringify(real)),fastEnd=Device.forecast(JSON.stringify(fast));
  assert.ok(Math.abs((fastEnd-begin)*4-(realEnd-begin))<1e-6,`${fastEnd} ${realEnd}`);
  Device.restore(JSON.stringify(fast));
  const at=Device.tick(f.id,begin+600);
  assert.equal(at.elapsed,2400);assert.equal(at.speed,4);
  Device.tick(f.id,fastEnd);
  const done=JSON.parse(Device.save(f.id));
  assert.equal(done.phase,'final');assert.equal(done.endedAt,fastEnd);
  Device.release(f.id);
});

test('changing speed mid-match keeps the clock continuous and moves the final whistle',()=>{
  Device.restore(start(1));
  const before=Device.tick(f.id,begin+900);
  assert.equal(before.elapsed,900);assert.equal(before.speed,1);
  const view=Device.speed(f.id,begin+900,8);
  assert.equal(view.elapsed,900);assert.equal(view.speed,8);
  assert.equal(Device.tick(f.id,begin+1000).elapsed,1700);
  const end=Device.finishTime(f.id);
  Device.speed(f.id,begin+1000,2);
  assert.ok(Device.finishTime(f.id)>end);
  assert.equal(Device.tick(f.id,begin+1010).elapsed,1720);
  assert.throws(()=>Device.speed(f.id,begin+1010,3),/control/);
  Device.release(f.id);
});

test('a paused fast match resumes at the same match second and keeps its speed',()=>{
  Device.restore(start(4));
  const paused=JSON.parse(Device.interrupt(f.id,begin+300));
  assert.equal(paused.pausedAt,begin+1200);assert.equal(paused.pausedWall,begin+300);
  assert.throws(()=>Device.resume(f.id,begin+200,f),/clock/);
  const resumed=JSON.parse(Device.resume(f.id,begin+5000,f));
  assert.deepEqual(resumed.pace,{speed:4,wall:begin+5000,sim:begin+1200});
  assert.equal(resumed.pausedWall,undefined);
  Device.restore(JSON.stringify(resumed));
  assert.equal(Device.tick(f.id,begin+5100).elapsed,1600);
  Device.release(f.id);
});

test('the clock stands still while the lineup screen is open, and commands apply at the held moment',()=>{
  Device.restore(start(4));
  assert.equal(Device.tick(f.id,begin+300).elapsed,1200);
  const held=Device.hold(f.id,begin+300,true);
  assert.equal(held.elapsed,1200);
  assert.equal(Device.tick(f.id,begin+900).elapsed,1200);
  assert.throws(()=>Device.finishTime(f.id),/paused/);
  const view=Device.command(f.id,begin+900,0,'shape','3-5-2');
  assert.equal(view.elapsed,1200);assert.equal(view.teams[0].shape,'3-5-2');
  const saved=JSON.parse(Device.save(f.id));
  assert.equal(saved.hold,begin+1200);
  const released=Device.hold(f.id,begin+950,false);
  assert.equal(released.elapsed,1200);
  assert.equal(Device.tick(f.id,begin+1000).elapsed,1400);
  assert.equal(JSON.parse(Device.save(f.id)).hold,undefined);
  assert.equal(Device.hold(f.id,begin+1000,false).elapsed,1400);
  assert.equal(Device.tick(f.id,begin+1000).teams[0].shape,'3-5-2');
  Device.release(f.id);
});

test('leaving the match while the lineup screen is open pauses at the held moment',()=>{
  Device.restore(start(4));
  Device.hold(f.id,begin+300,true);
  const paused=JSON.parse(Device.interrupt(f.id,begin+700));
  assert.equal(paused.hold,undefined);assert.equal(paused.pausedAt,begin+1200);
  const resumed=JSON.parse(Device.resume(f.id,begin+5000,f));
  Device.restore(JSON.stringify(resumed));
  assert.equal(Device.tick(f.id,begin+5100).elapsed,1600);
  Device.release(f.id);
});
