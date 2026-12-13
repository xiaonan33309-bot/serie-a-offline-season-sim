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

const setPieceKeys=['cornerClear','cornerSave','cornerMiss','cornerWin','cornerDF','freeKickShot','freeKickCross'];
test('corners and direct free kicks exist only for a policy that knows set pieces',()=>{
  const off={...model.processModel.engine};for(const k of setPieceKeys)delete off[k];
  const on={...off,cornerClear:.35,cornerSave:.45,cornerMiss:.15,cornerWin:.45,cornerDF:4,freeKickShot:.5,freeKickCross:.6};
  const run=engine=>[0,3,5].map(i=>play({...model,processModel:{...model.processModel,engine}},i));
  const without=run(off).flatMap(s=>s.events);
  assert.equal(without.filter(e=>e.kind==='corner').length,0);
  const games=run(on),events=games.flatMap(s=>s.events);
  const corners=events.filter(e=>e.kind==='corner');
  assert.ok(corners.length>=6,`only ${corners.length} corners in 3 matches`);
  for(const e of corners)assert.ok(typeof e.a==='string'&&e.a.length,'every corner names its taker');
  assert.equal(Engine.withPolicy(model,{format:1,version:(model.processModel.selfPlay?.version??0)+1,requires:2,engine:{cornerWin:2}}),null,'out-of-range set-piece values are refused');
});

test('a level-7 policy can carry fullback overlaps and inside runs, each inside its range',()=>{
  const ok={format:1,version:(model.processModel.selfPlay?.version??0)+1,requires:7,engine:{shotScale:.6},tactics:{overlap:.2,wideInside:.3}};
  assert.equal(Engine.withPolicy(model,ok).playTypes.tactics.overlap,.2);
  for(const bad of [{overlap:1.5},{wideInside:-.1}])assert.equal(Engine.withPolicy(model,{...ok,tactics:bad}),null);
});
test('a level-8 policy can carry control of the game and crossing habits, each inside its range',()=>{
  const ok={format:1,version:(model.processModel.selfPlay?.version??0)+1,requires:8,engine:{shotScale:.6},
    strength:{shotResponse:-.1,dominance:{pass:.2,advance:.03,long:-.2,foul:.2}},tactics:{crossTrait:3,overlapTrait:2,insideTrait:0}};
  const merged=Engine.withPolicy(model,ok);
  assert.equal(merged.strengthResponse.dominance.pass,.2);assert.equal(merged.strengthResponse.shotResponse,-.1);
  assert.equal(merged.playTypes.tactics.overlapTrait,2);
  for(const bad of [{pass:2},{unknown:.1},{long:'x'}])assert.equal(Engine.withPolicy(model,{...ok,strength:{dominance:bad}}),null);
  assert.equal(Engine.withPolicy(model,{...ok,strength:{dominance:{}}}),null);
  assert.equal(Engine.withPolicy(model,{...ok,tactics:{overlapTrait:9}}),null);
  // A stronger forecast edge gives the stronger side more of the ball.
  const plan=Engine.make({f:{id:'d',home:'A',away:'B',status:'scheduled',kickoff:200000},clubs:['A','B'].map(id=>({id,official:id,homeKit:'173B67',awayKit:'F0EEE8'})),
    players:['A','B'].map(club=>['GK','DF','DF','DF','DF','MF','MF','MF','FW','FW','FW'].map((role,i)=>({id:club+i,en:club+i,club,role,number:i+1,availability:'available',statsCovered:true,stats:{}}))),
    now:100000,verified:true,seed:3,strength:{goals:[2.4,.8],probs:[.7,.18,.12]}}).strengthPlan;
  if(model.strengthResponse.dominance)assert.ok(plan.edge[0]>0&&plan.edge[1]<0);
});
test('a level-7 policy can carry instruction effects, each inside its range',()=>{
  const ok={format:1,version:(model.processModel.selfPlay?.version??0)+1,requires:7,engine:{shotScale:.6},instructions:{pressFouls:0,pressPass:.03,cross:.8}};
  const merged=Engine.withPolicy(model,ok);
  assert.equal(merged.instructionEffects.pressFouls,0);assert.equal(merged.instructionEffects.cross,.8);
  assert.equal(merged.instructionEffects.tempoLoad,model.instructionEffects.tempoLoad);
  for(const bad of [{pressFouls:2},{unknown:.1},{cross:'x'}])assert.equal(Engine.withPolicy(model,{...ok,instructions:bad}),null);
});
test('a level-7 block can carry the keeper claim, the midfield screen and wide track-back, each checked',()=>{
  const block={follow:{DF:.4,MF:.7,FW:.3},pull:{DF:0,MF:.5,FW:.1},box:{DF:-.3,MF:.4,FW:.3,GK:-.45},screen:{DF:.3,MF:-.3,FW:-.2},track:{DF:0,MF:0,FW:.8,floor:12}};
  const ok={format:1,version:(model.processModel.selfPlay?.version??0)+1,requires:7,engine:{shotScale:.6},defence:{block}};
  assert.deepEqual(Engine.withPolicy(model,ok).defenceModel.block,block);
  for(const bad of [{...block,box:{...block.box,GK:.5}},{...block,screen:{...block.screen,MF:-2}},{...block,track:{...block.track,FW:1.5}},{...block,track:{...block.track,floor:60}},{...block,screen:{DF:.3,MF:-.3}}])
    assert.equal(Engine.withPolicy(model,{...ok,defence:{block:bad}}),null);
});
test('a level-4 policy can carry the network, the defensive block and play-type tactics, each checked',()=>{
  const v=(model.processModel.selfPlay?.version??0)+1,net=model.processModel.net;
  const block={follow:{DF:.4,MF:.7,FW:.3},pull:{DF:0,MF:.5,FW:.1}};
  const ok={format:1,version:v,requires:4,engine:{shotScale:.6},net,defence:{block},tactics:{parry:.5}};
  const merged=Engine.withPolicy(model,ok);
  assert.ok(merged);
  assert.equal(merged.processModel.net,net);
  assert.deepEqual(merged.defenceModel.block,block);
  assert.equal(merged.playTypes.tactics.parry,.5);
  // A network with the wrong shape, a block out of range, or an unknown tactic is refused.
  assert.equal(Engine.withPolicy(model,{...ok,net:{...net,trunk:[{w:[[1]],b:[1]}]}}),null);
  assert.equal(Engine.withPolicy(model,{...ok,net:{...net,dest:{...net.dest,lin:net.dest.lin.map(()=>NaN)}}}),null);
  assert.equal(Engine.withPolicy(model,{...ok,defence:{block:{...block,follow:{...block.follow,MF:3}}}}),null);
  assert.equal(Engine.withPolicy(model,{...ok,tactics:{teleport:1}}),null);
  assert.equal(Engine.withPolicy(model,{...ok,requires:Engine.policyLevel+1}),null,'needs a newer engine');
});

test('a level-9 policy carries match-day variance, line-up selection, missing regulars and crowd mood',()=>{
  const v=model.processModel.selfPlay?.version??0;
  const ok={format:1,version:v+1,requires:9,engine:{shotScale:.6},variance:{tempo:.15,form:.2},selection:{share:.05,load:.07},
    availability:{own:-.06,opponent:.09,centre:1.9,cap:.35},lineup:{k:.17,cap:.3},mood:{crowdMood:0}};
  const merged=Engine.withPolicy(model,ok);
  assert.ok(merged);
  assert.deepEqual(merged.matchVariance,{version:1,tempo:.15,form:.2});
  assert.equal(merged.selectionModel.load,.07);
  assert.equal(merged.availabilityModel.opponent,.09);
  assert.equal(merged.lineupModel.k,.17);
  assert.equal(merged.personality.crowdMood,0);
  for(const bad of [{...ok,variance:{tempo:.9}},{...ok,selection:{share:.05,extra:1}},{...ok,availability:{own:.1}},{...ok,mood:{}}])
    assert.equal(Engine.withPolicy(model,bad),null,JSON.stringify(bad));
});
