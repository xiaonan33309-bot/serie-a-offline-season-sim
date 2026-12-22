import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';
import {accept} from '../Tools/sim-relay/worker.js';

const resource=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const season=resource('season');
const f={...season.fixtures[3],status:'scheduled',kickoff:100000};
const clubs=[f.home,f.away].map(id=>season.clubs.find(c=>c.id===id));
const players=clubs.map(c=>season.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
Engine.configure(resource('model'));
const begin=99400;

test('a finished match gives a compact anonymous record with the manager decisions',()=>{
  Device.restore(Device.start({f,clubs,players,now:begin,seed:777,verified:true,controlled:0}));
  assert.throws(()=>Device.share(f.id,{}),/missing/);
  Device.command(f.id,begin+1200,0,'shape','4-1-4-1');
  Device.tick(f.id,Device.finishTime(f.id));
  const record=JSON.parse(Device.share(f.id,{app:'1.4.3 (20)',policy:16}));
  assert.equal(record.schema,1);assert.equal(record.fixture,f.id);assert.equal(record.seed,777);
  assert.equal(record.policy,16);assert.equal(record.controlled,0);
  assert.equal(record.kickoff.length,2);assert.equal(record.kickoff[0].ids.length,11);
  assert.equal(record.decisions.length,1);
  assert.deepEqual({kind:record.decisions[0].kind,second:record.decisions[0].second},{kind:'shape',second:1200});
  assert.equal(record.final[0].shape,'4-1-4-1');
  assert.ok(record.events.some(e=>e.kind==='sub'||e.kind==='goal'||e.kind==='save'));
  assert.ok(record.events.every(e=>!['pass','carry','tackle','intercept'].includes(e.kind)));
  assert.ok(record.report.length>=22);
  const text=JSON.stringify(record);
  assert.deepEqual(accept(`{"records":[${text}]}`).records,[record]);
  assert.ok(text.length<60000,`${text.length} bytes`);
  for(const key of ['profile','device','user','replayPitch','motion'])assert.ok(!text.includes(`"${key}"`),key);
  Device.release(f.id);
});

test('the relay accepts every kind of manager decision',()=>{
  Device.restore(Device.start({f,clubs,players,now:begin,seed:778,verified:true,controlled:0,strength:{goals:[1.5,1.2]}}));
  const team=Device.command(f.id,begin+300,0,'instructions',{pressing:1}).teams[0];
  Device.command(f.id,begin+400,0,'lineup',{shape:team.shape,ids:[...team.ids.slice(0,9),team.ids[10],team.ids[9]]});
  const keeper=id=>players[0].find(p=>p.id===id).role==='GK';
  Device.command(f.id,begin+500,0,'sub',[{out:team.ids[10],in:team.bench.find(id=>!keeper(id))}]);
  Device.tick(f.id,Device.finishTime(f.id));
  const text=Device.share(f.id,{app:'1.4.4 (19)',policy:16});
  assert.deepEqual(JSON.parse(text).decisions.map(d=>d.kind),['instructions','lineup','sub']);
  assert.equal(accept(`{"records":[${text}]}`).records?.length,1);
  Device.release(f.id);
});
