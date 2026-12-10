import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {runInNewContext} from 'node:vm';
import '../Touchline/Resources/engine.js';

const file=p=>readFileSync(new URL(p,import.meta.url));
const model=JSON.parse(file('../Touchline/Resources/model.json'));
const league=JSON.parse(file('../Touchline/Resources/season.json'));
const fixture={...league.fixtures[0],status:'scheduled',kickoff:1800000000};
const clubs=[fixture.home,fixture.away].map(id=>league.clubs.find(c=>c.id===id));
const players=clubs.map(c=>league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
const args={clubs,players,f:fixture,seed:134777,now:fixture.kickoff-100,verified:true};
const make=(extra={})=>Engine.make({...args,...extra});
const end=s=>Engine.advance(s,s.start+10800);
Engine.configure(model);

test('only usable prematch rates affect the side facing that defence, and the matchup is frozen',()=>{
  assert.deepEqual(make().matchContext.shotRates,[1,1]);
  const form=[{games:4,attack:.09,defence:-.04},{games:5,attack:-.10,defence:.10}];
  const s=make({teamForm:form});
  assert.deepEqual(s.matchContext.shotRates,[Math.exp(.18),Math.exp(-.14)]);
  form[0].attack=-.09;
  assert.equal(s.matchContext.shotRates[0],Math.exp(.18));
  assert.deepEqual(make({teamForm:[{attack:Infinity,defence:.09,games:0}]}).matchContext.shotRates,[1,1]);
  const snapshot=structuredClone(s);
  Engine.advance(s,s.start+3000);
  const resumed=structuredClone(s);
  try{
    Engine.configure({...model,matchContext:undefined});
    end(s);end(resumed);end(snapshot);
    assert.deepEqual(s.events,resumed.events);
    assert.deepEqual(Engine.report(s),Engine.report(snapshot));
  }finally{Engine.configure(model)}
});

// Identical ball location and opponents, one decision after the specified previous touch.
function situation(previous,penalty=false){
  const s=make();
  const id=s.owner,other=s.teams[0].ids[4];
  s.elapsed=s.next=s.play=s.inHalf=400;
  s.motion.ballTo={x:92,y:34};
  if(penalty)s.restart='penalty';
  s.events.push({id:1,kind:'pass',a:other,b:id,time:399,half:1,side:0,move:'cross',...previous});
  return s;
}
const outcomes=new Set(['miss','save','goal']);
function attempt(s,seed){
  const copy=structuredClone(s);copy.rng=seed;
  Engine.advance(copy,copy.start+copy.next);
  return copy.events.slice(s.events.length).find(e=>outcomes.has(e.kind));
}
// The first decision version keeps the fitted header shares from model.matchContext.
function v3(state){state.decisionVersion=3;delete state.process;return state}
test('a central cross can produce a header; new possession, a carry and stale deliveries remove it',()=>{
  const fromCross=v3(situation({}));
  let headedSeed;
  for(let seed=1;seed<=1000;seed++){
    const e=attempt(fromCross,seed);
    if(e?.shotBody==='head'){assert.equal(e.shotOrigin,'cross');headedSeed=seed;break}
  }
  assert.ok(headedSeed);
  for(const [previous,origin] of [
    [{kind:'intercept'},'loose'],[{side:1},'loose'],[{b:'not-the-shooter'},'loose'],
    [{time:380},'loose'],[{half:2},'loose'],[{kind:'carry',a:fromCross.owner},'carry']
  ]){
    const e=attempt(v3(situation(previous)),headedSeed);
    assert.equal(e?.shotOrigin,origin);assert.equal(e.shotBody,'foot');
  }
  assert.equal(attempt(v3(situation({move:'long'})),headedSeed)?.shotOrigin,'long');
  assert.equal(attempt(v3(situation({move:undefined})),headedSeed)?.shotOrigin,'pass');
});

test('the learned process heads crosses and loose balls in the box, as in the event data, but never a dribble',()=>{
  const bodies=(previous)=>{
    const counts={head:0,foot:0};
    for(let seed=1;seed<=1500;seed++){const e=attempt(situation(previous),seed);if(e)counts[e.shotBody]++}
    return counts;
  };
  assert.equal(situation({}).decisionVersion,model.processModel.net?5:4);
  const cross=bodies({}),loose=bodies({kind:'intercept'}),carry=bodies({kind:'carry',a:situation({}).owner}),pass=bodies({move:undefined});
  for(const c of [cross,loose])assert.ok(c.head>0&&c.head/(c.head+c.foot)>.2,JSON.stringify(c));
  assert.ok(pass.head/(pass.head+pass.foot)<.1,JSON.stringify(pass));
  assert.ok(carry.head/(carry.head+carry.foot)<.02,JSON.stringify(carry));
});

test('penalty conversion and contact are independent of previous crosses, open-play form and man advantage',()=>{
  const equal=situation({},true),short=structuredClone(equal);
  short.teams[0].ids[2]=null;short.matchContext.shotRates=[.88,1.13];
  for(const seed of [12,35,190,54321,28281]){
    const a=attempt(equal,seed),b=attempt(short,seed);
    assert.equal(a.shotBody,'foot');assert.equal(a.shotOrigin,'penalty');
    assert.equal(a.expectedGoals,b.expectedGoals);assert.equal(a.kind,b.kind);
  }
});

test('only a numerical advantage changes open-play shooting when placements and opponents are held fixed',()=>{
  const counts=[];
  for(const removed of [[0],[0,1],[1]]){
    const state=situation({kind:'intercept'});
    for(const side of removed)state.teams[side].ids[2]=null;
    const neutral=structuredClone(state);
    neutral.matchContext.manpower={oneMore:1,oneFewer:1};
    let difference=0;
    for(let i=1;i<=256;i++){
      const seed=Math.imul(i,0x9e3779b1)>>>0;
      const changed=Boolean(attempt(state,seed)),unchanged=Boolean(attempt(neutral,seed));
      if(removed.length===2)assert.equal(changed,unchanged);
      difference+=Number(changed)-Number(unchanged);
    }
    counts.push(difference);
  }
  assert.ok(counts[0]<0&&counts[1]===0&&counts[2]>0,JSON.stringify(counts));
});

test('the shot trace reconciles to each player’s headers, crosses and simulated expected goals',()=>{
  const s=make();end(s);
  const shots=s.events.filter(e=>outcomes.has(e.kind)),rows=Engine.report(s);
  assert.ok(shots.length>0);
  assert.ok(shots.every(e=>e.expectedGoals>0&&e.expectedGoals<1));
  for(const r of rows){
    const attempts=shots.filter(e=>e.a===r.id),sum=attempts.reduce((n,e)=>n+e.expectedGoals,0);
    assert.equal(r.stats.shots,attempts.length);assert.equal(r.stats.simXG,sum);
    assert.equal(r.stats.headedShots,attempts.filter(e=>e.shotBody==='head').length);
    assert.equal(r.stats.headedGoals,attempts.filter(e=>e.shotBody==='head'&&e.kind==='goal').length);
    assert.equal(r.stats.shotsAfterCross,attempts.filter(e=>e.shotOrigin==='cross').length);
  }
});

test('a checkpoint made before match contexts reproduces the previous engine’s complete final report',()=>{
  const files=JSON.parse(gunzipSync(file('./fixtures/context-baseline.json.gz'))),old={};
  runInNewContext(files['engine.js'],old);old.Engine.configure(JSON.parse(files['model.json']));
  const baseline=old.Engine.make(args);
  old.Engine.advance(baseline,baseline.start+2700);
  const restored=JSON.parse(JSON.stringify(baseline));
  old.Engine.advance(baseline,baseline.start+10800);end(restored);
  assert.equal(JSON.stringify(restored.events),JSON.stringify(baseline.events));
  assert.equal(JSON.stringify(Engine.report(restored)),JSON.stringify(old.Engine.report(baseline)));
});
