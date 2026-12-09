import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import crypto from 'node:crypto';
import '../Touchline/Resources/engine.js';

const file=p=>readFileSync(new URL(p,import.meta.url));
const model=JSON.parse(file('../Touchline/Resources/model.json'));
const league=JSON.parse(file('../Touchline/Resources/season.json'));
const clubOf=id=>league.clubs.find(c=>c.id===id);
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available'}));
function play(m,i){
  Engine.configure(m);
  try{
    const f={...league.fixtures[i],status:'scheduled',kickoff:1800000000};
    const s=Engine.make({f,clubs:[clubOf(f.home),clubOf(f.away)],players:[squad(f.home),squad(f.away)],seed:4242+i*31,now:f.kickoff-100,verified:true});
    Engine.advance(s,s.start+10800);return s;
  }finally{Engine.configure(model)}
}
// Engine parameters as they were before self-play added its own.
const legacy=['tempoOffset','shotScale','carryScale','riskWeight','successSkill','successRisk','lengthBias','crossBias','offsideWeight','successShift','boxShotScale','boxBias'];

test('matches saved before self-play training replay exactly: new parameters default to the old constants',()=>{
  const old={...model.processModel.engine};for(const k of Object.keys(old))if(!legacy.includes(k))delete old[k];
  const withDefaults={...old,foulRate:.0325,foulBoxRate:.0025,cardRate:.148,savedMissRate:model.shotProfile.savedMissRate,carryRisk:.04,shotDF:1,shotMF:1};
  for(const i of [0,7]){
    const a=play({...model,processModel:{...model.processModel,engine:old}},i);
    const b=play({...model,processModel:{...model.processModel,engine:withDefaults}},i);
    assert.equal(a.process.value,undefined);
    assert.deepEqual(a.events,b.events);assert.deepEqual(a.score,b.score);
  }
});

test('the trained possession value is frozen with each new match',()=>{
  const s=play(model,2);
  assert.ok(s.process.value?.scores.length===s.process.value.cols*s.process.value.rows);
  assert.equal(typeof s.process.engine.valueWeight,'number');
});

test('a downloaded policy is accepted only when newer, known and inside safe ranges',()=>{
  const v=model.processModel.selfPlay?.version??0;
  const ok={format:1,version:v+1,requires:1,engine:{shotScale:.6,foulBoxRate:.02}};
  const merged=Engine.withPolicy(model,ok);
  assert.equal(merged.processModel.engine.shotScale,.6);
  assert.equal(merged.processModel.engine.riskWeight,model.processModel.engine.riskWeight);
  assert.equal(merged.processModel.selfPlay.version,v+1);
  assert.deepEqual(merged.processModel.action,model.processModel.action);
  for(const bad of [{...ok,version:v},{...ok,format:2},{...ok,requires:Engine.policyLevel+1},{...ok,engine:{shotScale:40}},
    {...ok,engine:{shotScale:'0.6'}},{...ok,engine:{eval:1}},{...ok,engine:{}},{...ok,version:1.5}])
    assert.equal(Engine.withPolicy(model,bad),null,JSON.stringify(bad));
});

test('the published policy matches the bundled model and its manifest hash',()=>{
  const url=new URL('../Models/manifest.json',import.meta.url);
  if(!existsSync(url))return;
  const manifest=JSON.parse(readFileSync(url));
  if(!manifest.path)return;
  const body=file('../'+manifest.path);
  assert.equal(crypto.createHash('sha256').update(body).digest('hex'),manifest.sha256);
  const policy=JSON.parse(body);
  assert.match(manifest.path,/^Models\/policy-[0-9]+\.json$/);
  assert.ok(manifest.version<=model.processModel.selfPlay.version,'apps would download a policy the bundle already has or a newer one');
  if(manifest.version===model.processModel.selfPlay.version)assert.deepEqual(policy.engine,model.processModel.engine);
  assert.ok(Engine.withPolicy({...model,processModel:{...model.processModel,selfPlay:{version:policy.version-1}}},policy));
});
