import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {emptyFile,update,nextLock,summary,missingByClub,pick,iso} from '../Tools/predictions-core.mjs';

const read=f=>JSON.parse(readFileSync(new URL('../'+f,import.meta.url),'utf8'));
const season=read('Touchline/Resources/season.json'),model=read('Touchline/Resources/model.json'),history=read('Touchline/Resources/ratings-history.json');
const ratingInput=read('Tools/rating-input.json');
const kickoff=Date.parse('2026-12-20T14:00:00Z')/1000;
const target=season.fixtures.find(f=>f.round===16);
const schedule=(status='scheduled',extra={})=>season.fixtures.map(f=>f.id===target.id?{...f,day:'2026-12-20',kickoff,status,score:null,...extra}:
  f.round<16?f:{...f,status:'unconfirmed',kickoff:null,score:null});
const ctx=s=>({season,schedule:s,model,history,availability:null,ratingInput});

test('a prediction is locked once, one minute before kickoff, and never rewritten',()=>{
  const file=emptyFile(kickoff-86400);
  assert.equal(update(file,ctx(schedule()),kickoff-600).length,0,'10 minutes before: too early');
  const plan=nextLock(file,schedule(),kickoff-1800,2400);
  assert.deepEqual(plan.fixtures,[target.id]);
  assert.equal(plan.wait,1800-75);
  assert.deepEqual(update(file,ctx(schedule()),kickoff-60),['lock '+target.id]);
  const e=file.predictions[target.id];
  assert.equal(e.lockedAt,iso(kickoff-60));
  assert.equal(e.probs.length,3);assert.ok(Math.abs(e.probs.reduce((a,b)=>a+b)-1)<1e-3);
  assert.equal(e.result,e.score[0]>e.score[1]?'H':e.score[0]===e.score[1]?'D':'A');
  const before=JSON.stringify(e);
  assert.equal(update(file,ctx(schedule()),kickoff-30).length,0);
  assert.equal(JSON.stringify(file.predictions[target.id]),before);
  assert.equal(nextLock(file,schedule(),kickoff-30,2400),null);
});

test('the real result is recorded and judged; a postponed match is voided and locked again later',()=>{
  const file=emptyFile(kickoff-86400);
  update(file,ctx(schedule()),kickoff-60);
  const e=file.predictions[target.id],actual=[...e.score];
  update(file,ctx(schedule('final',{score:actual})),kickoff+7200);
  assert.equal(e.status,'final');assert.deepEqual(e.actual,actual);
  assert.deepEqual(summary(file),{n:1,correct:1,exact:1,rps:summary(file).rps});
  const other=emptyFile(kickoff-86400);
  update(other,ctx(schedule()),kickoff-60);
  assert.deepEqual(update(other,ctx(schedule('postponed',{kickoff:null})),kickoff+600),['void '+target.id]);
  const later=kickoff+3*86400;
  assert.deepEqual(update(other,ctx(schedule('scheduled',{kickoff:later})),later-60),['lock '+target.id]);
  assert.equal(other.predictions[target.id].voided.length,1);
});

test('a kickoff with no run in time is marked missed, never predicted late',()=>{
  const file=emptyFile(kickoff-86400);
  assert.deepEqual(update(file,ctx(schedule()),kickoff+300),['missed '+target.id]);
  assert.equal(file.predictions[target.id].score,undefined);
});

test('missing regulars lower a side\'s predicted goals',()=>{
  const club=target.home,stats=ratingInput.seasons[0].stats;
  const regulars=ratingInput.players.filter(p=>p.club===club).sort((a,b)=>(stats[b.id]?.minutes??0)-(stats[a.id]?.minutes??0)).slice(0,3);
  const availability={version:1,generatedAt:iso(kickoff-3600),players:Object.fromEntries(regulars.map(p=>[p.id,{status:'out'}]))};
  const miss=missingByClub(ratingInput,availability,kickoff);
  assert.ok(miss[club]>1.5);assert.equal(miss[target.away],0);
  const plain=emptyFile(kickoff-86400),hurt=emptyFile(kickoff-86400);
  const am={...model,availabilityModel:{version:1,own:-.067,opponent:.088,centre:1.925,cap:.35}};
  update(plain,{...ctx(schedule()),model:am},kickoff-60);
  update(hurt,{...ctx(schedule()),model:am,availability},kickoff-60);
  const [a,b]=[plain,hurt].map(f=>f.predictions[target.id]);
  assert.ok(b.goals[0]<a.goals[0]&&b.goals[1]>a.goals[1]);
  assert.ok(b.availability.missing[0]>1.5);
});

test('the pick is the most likely result, then its most likely score',()=>{
  const r=pick([2.2,0.7],-.12);
  assert.equal(r.result,'H');assert.ok(r.score[0]>r.score[1]);
  const d=pick([1.0,1.0],-.12);
  assert.ok(d.probs[1]<Math.max(d.probs[0],d.probs[2])||d.result==='D');
});
