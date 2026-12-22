import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/engine.js';

const file=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const model=file('../Touchline/Resources/model.json'),league=file('../Touchline/Resources/season.json');
const clubOf=id=>league.clubs.find(c=>c.id===id);
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available'}));
function play(i,instructions){
  const f={...league.fixtures[i],status:'scheduled',kickoff:1800000000};
  const s=Engine.make({f,clubs:[clubOf(f.home),clubOf(f.away)],players:[squad(f.home),squad(f.away)],seed:500+i*104729,now:f.kickoff-100,verified:true,instructions,strength:{goals:[1.4,1.2],probs:[.42,.27,.31],asOf:'2026-11-30'}});
  Engine.advance(s,s.start+10800);return s;
}

test('passes and shots are typed with the measured Serie A types',()=>{
  Engine.configure(model);
  assert.equal(Engine.passTypeOf({x:96,y:6},{x:93,y:30},{cross:true,high:false}),'cutback');
  assert.equal(Engine.passTypeOf({x:80,y:8},{x:96,y:36},{cross:true,high:true}),'earlyCross');
  assert.equal(Engine.passTypeOf({x:30,y:34},{x:70,y:30},{counter:true}),'counterLong');
  assert.equal(Engine.shotTypeOf({x:80,y:34},{}),'longRange');
  const passes={},shots={};
  for(let i=0;i<12;i++)for(const e of play(i).events){if(e.passType)passes[e.passType]=(passes[e.passType]||0)+1;if(e.shotType)shots[e.shotType]=(shots[e.shotType]||0)+1}
  for(const k of ['short','long','switch','through','counterLong','lowCross','earlyCross','bylineCross'])assert.ok(passes[k]>0,`no ${k} passes`);
  for(const k of ['longRange','header','placed','power','volley'])assert.ok(shots[k]>0,`no ${k} shots`);
});

test('the attacking route instruction moves the mix between through balls and long counters',()=>{
  Engine.configure(model);
  const count=route=>{const c={through:0,counterLong:0};for(let i=0;i<10;i++)for(const e of play(i,[{route},{route}]).events)if(e.passType in c)c[e.passType]++;return c};
  const patient=count(-1),direct=count(1);
  assert.ok(direct.counterLong>patient.counterLong*1.2,JSON.stringify({patient,direct}));
  assert.ok(patient.through>direct.through*1.2,JSON.stringify({patient,direct}));
});

test('in the box the shot goes to the better chance, and saves and blocks can be followed up',()=>{
  // Match-day variance is switched off: it is orthogonal to shot choice and only adds noise to 40 matches.
  const run=m=>{Engine.configure({...m,matchVariance:undefined});const r={fw:0,box:0,xg:0,rebound:0,cutbackHeader:0};
    for(let i=0;i<40;i++){const s=play(i);for(const [j,e] of s.events.entries()){
      if(!e.shotType)continue;
      if(e.shotZone==='box'&&e.shotOrigin!=='penalty'){r.box++;r.xg+=e.expectedGoals}
      if(e.shotType==='rebound')r.rebound++;
      if(e.shotBody==='head'&&s.events[j-1]?.passType==='cutback')r.cutbackHeader++;
    }}
    return {...r,meanXG:r.xg/r.box}};
  const tactics={...model.playTypes.tactics,parry:0,cutbackHeader:.4};
  const off=run({...model,playTypes:{...model.playTypes,tactics}}),on=run(model);
  // Better-placed shots: chances from tight angles are passed on instead. The learned shot
  // decision (decisionModel.shot) weighs the chance itself; blind to it, shots get worse.
  const {coef}=model.decisionModel.shot,[base,,,...rest]=coef;
  const blind=run({...model,decisionModel:{...model.decisionModel,shot:{...model.decisionModel.shot,coef:[base,0,0,...rest]}}});
  assert.ok(on.meanXG>blind.meanXG*1.03,JSON.stringify({blind,on}));
  assert.ok(on.rebound>off.rebound*2,JSON.stringify({off,on}));
  assert.equal(on.cutbackHeader,0);
});
