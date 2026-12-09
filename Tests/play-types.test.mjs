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

test('forwards on the ball in the box shoot more often than the location model alone says',()=>{
  const share=m=>{Engine.configure(m);let fw=0,all=0;
    for(let i=0;i<40;i++){const s=play(i);for(const t of s.teams)for(const p of Object.values(t.squad)){all+=p.stats.shots||0;if(p.role==='FW')fw+=p.stats.shots||0}}
    return {fw,all}};
  const tactics={...model.playTypes.tactics,boxForward:0,boxClose:0,boxFree:0};
  const off=share({...model,playTypes:{...model.playTypes,tactics}}),on=share(model);
  assert.ok(on.fw>off.fw*1.08,JSON.stringify({off,on}));
  assert.ok(on.fw/on.all>off.fw/off.all,JSON.stringify({off,on}));
});
