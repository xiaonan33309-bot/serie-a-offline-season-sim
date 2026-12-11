import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/engine.js';

const file=p=>readFileSync(new URL(p,import.meta.url));
const model=JSON.parse(file('../Touchline/Resources/model.json'));
const league=JSON.parse(file('../Touchline/Resources/season.json'));
const clubOf=id=>league.clubs.find(c=>c.id===id);
// Players carry the published ratings, as in the app (the engine is calibrated with them).
const rated=JSON.parse(file('../Touchline/Resources/player-ratings.json')).players;
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available',ratings:rated[p.id]}));
function make(i){
  const f={...league.fixtures[i],status:'scheduled',kickoff:1800000000};
  return Engine.make({f,clubs:[clubOf(f.home),clubOf(f.away)],players:[squad(f.home),squad(f.away)],seed:1000+i*7919,now:f.kickoff-100,verified:true});
}
const end=s=>Engine.advance(s,s.start+10800);

test('new matches freeze the learned process, so a later refit cannot change a match in progress',()=>{
  Engine.configure(model);
  const a=make(3),b=structuredClone(a);
  assert.equal(a.decisionVersion,model.processModel.net?5:4);
  assert.deepEqual(Object.keys(a.process).sort(),['action','destination','engine','header',...(model.processModel.net?['net']:[]),'success','tempo','value']);
  Engine.advance(a,a.start+1800);
  const changed=structuredClone(model);
  changed.processModel.engine.shotScale*=3;changed.processModel.engine.valueWeight+=1;changed.processModel.value.scores=changed.processModel.value.scores.map(v=>v*2);changed.processModel.action.coef[2]=changed.processModel.action.coef[2].map(v=>v+1);
  try{Engine.configure(changed);end(a)}finally{Engine.configure(model)}
  end(b);
  assert.deepEqual(a.events,b.events);
  assert.deepEqual(a.score,b.score);
});

test('without a process model new matches keep decision version 3',()=>{
  Engine.configure({...model,processModel:undefined});
  try{
    const s=make(0);
    assert.equal(s.decisionVersion,3);assert.equal(s.process,undefined);
  }finally{Engine.configure(model)}
});

test('the learned process plays football at the held-out Serie A rates',{timeout:60000},()=>{
  Engine.configure(model);
  const keys=['passes','completed','crosses','longPasses','shots','headedShots'];
  const sum=Object.fromEntries(keys.map(k=>[k,0]));let teams=0,carries=0;
  for(let i=0;i<40;i++){
    const s=make(i);end(s);
    assert.equal(s.phase,'final');
    carries+=s.events.filter(e=>e.kind==='carry'||e.kind==='tackle').length;
    for(const t of s.teams){teams++;for(const p of Object.values(t.squad))for(const k of keys)sum[k]+=p.stats[k]||0}
  }
  const per=k=>sum[k]/teams,real=model.processModel.reference;
  const near=(value,target,tolerance,name)=>assert.ok(Math.abs(value/target-1)<tolerance,`${name} ${value.toFixed(2)} vs ${target}`);
  near(per('passes'),real.passes,.1,'passes');
  near(sum.completed/sum.passes,real.passAccuracy,.03,'completion');
  near(per('crosses'),real.crosses,.25,'crosses');
  near(per('longPasses'),real.longPasses,.2,'long passes');
  near(per('shots'),real.shots,.2,'shots');
  near(carries/teams,real.carries,.25,'carries');
  near(per('headedShots'),real.headedShots,.5,'headed shots');
});
