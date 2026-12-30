import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/season-odds.js';
import {pastSeason,score} from '../Tools/check-season-odds.mjs';

const {simulate,run}=globalThis.SeasonOdds;
const read=name=>JSON.parse(readFileSync(new URL('../Touchline/Resources/'+name,import.meta.url),'utf8'));
const ids=n=>Array.from({length:n},(_,i)=>'T'+String(i).padStart(2,'0'));
const clubs=n=>ids(n).map(id=>({id,goalsFor:1.3,goalsAgainst:1.3}));
const close=(a,b,e,m)=>assert.ok(Math.abs(a-b)<=e,`${m??''} ${a} is not within ${e} of ${b}`);
const top=(c,k)=>c.places.slice(0,k).reduce((s,v)=>s+v,0);
// Every pairing home and away; `result` gives the score, null leaves the match to play.
function league(n,result){
  const played=[],left=[];
  for(const h of ids(n))for(const a of ids(n))if(h!==a){
    const s=result(h,a);
    if(s)played.push({home:h,away:a,score:s});else left.push({id:h+a,home:h,away:a,goals:[1.5,1.2]});
  }
  return {clubs:clubs(n),played,left};
}
// The lower number wins 1-0 at home and away unless a test says otherwise.
const byNumber=(h,a)=>h<a?[1,0]:[0,1];

test('a finished season returns the real table with no doubt left',()=>{
  const r=simulate({...league(20,byNumber),runs:50});
  assert.equal(r.left,0);
  r.clubs.forEach((c,i)=>{assert.equal(c.places[i],1);assert.equal(c.low,c.high)});
});

test('level clubs are separated by their own matches before goal difference',()=>{
  // T04 and T05 end level: T05 lost to T04 at home and away but beat T03 once, and
  // scored far more goals elsewhere.
  const r=simulate({...league(20,(h,a)=>{
    if(h==='T05'&&a==='T03')return [9,0];
    if(h==='T05'&&a==='T02')return [9,0];
    return byNumber(h,a);
  }),runs:50});
  assert.equal(r.clubs[4].points,r.clubs[5].points);
  assert.equal(r.clubs[4].places[4],1);assert.equal(r.clubs[5].places[5],1);
});

test('a tie for the title and for the last safe place goes to a play-off, others do not',()=>{
  // T01 wins its home match against T00, T00 the return by more: level on points if T01
  // also drops nothing else. The same at places 17 and 18 (T16, T17).
  const pairs=new Set(['T01T00','T17T16']);
  const r=simulate({...league(20,(h,a)=>pairs.has(h+a)?[1,0]:byNumber(h,a)),runs:4000});
  assert.equal(r.clubs[0].points,r.clubs[1].points);
  assert.equal(r.clubs[16].points,r.clubs[17].points);
  for(const i of [0,1])assert.ok(r.clubs[i].places[0]>.35&&r.clubs[i].places[0]<.65,'title '+r.clubs[i].places[0]);
  for(const i of [16,17])assert.ok(r.clubs[i].places[16]>.4&&r.clubs[i].places[16]<.6,'survival '+r.clubs[i].places[16]);
});

test('places always add up, and equal clubs have equal chances',()=>{
  const r=simulate({...league(20,()=>null),runs:4000});
  for(let k=0;k<20;k++)close(r.clubs.reduce((s,c)=>s+c.places[k],0),1,1e-9);
  for(const c of r.clubs){close(top(c,1),.05,.02,c.club);close(top(c,4),.2,.03,c.club)}
});

test('goals keep the forecast on average with and without a rating error',()=>{
  for(const spread of [0,.11]){
    const input=league(20,()=>null);
    input.left.forEach(f=>{f.goals=[1.6,1.1]});
    const r=simulate({...input,runs:3000,spread});
    // Poisson(1.6) against Poisson(1.1): home .4903, draw .2497, away .2600 -> 2.7503 points a match.
    close(r.clubs.reduce((s,c)=>s+c.points,0)/380,2.75,.02,'spread '+spread);
  }
});

test('a rating error widens the points range and never turns the favourite round',()=>{
  const input=league(20,()=>null);
  input.left.forEach(f=>{const x=f.home==='T00'?2.1:1.4,y=f.away==='T00'?1.8:1.1;f.goals=[x,y]});
  const sure=simulate({...input,runs:3000,spread:0}).clubs[0],open=simulate({...input,runs:3000,spread:.11}).clubs[0];
  assert.ok(open.high-open.low>sure.high-sure.low);
  assert.ok(open.places[0]>.3&&open.places[0]<sure.places[0]+.03);
});

test('the watched match splits the seasons by its result, and winning never hurts',()=>{
  const input=league(20,(h,a)=>h==='T00'&&a==='T01'?null:byNumber(h,a)==null?null:Number(h.slice(1))+Number(a.slice(1))<19?byNumber(h,a):null);
  const r=simulate({...input,runs:4000,watch:'T00T01'});
  assert.equal(r.swing.home,'T00');assert.equal(r.swing.away,'T01');
  close(r.swing.results.reduce((s,x)=>s+x.share,0),1,1e-9);
  const whole=r.swing.results.reduce((s,x)=>s+x.share*x.home[0],0);
  close(whole,r.clubs[0].places[0],1e-9);
  assert.ok(r.swing.results[0].home[0]>=r.swing.results[2].home[0]);
  assert.ok(r.swing.results[2].away[0]>=r.swing.results[0].away[0]);
  assert.equal(simulate({...input,runs:20}).swing,null);
});

test('the same input gives the same odds, as text too',()=>{
  const input={...league(20,()=>null),runs:200};
  assert.deepEqual(simulate(input),simulate(input));
  assert.deepEqual(JSON.parse(run(JSON.stringify(input))),simulate(input));
});

test('on past seasons the odds beat knowing nothing, and the rating error helps',()=>{
  const history=read('ratings-history.json'),params=read('model.json').ratingModel.params;
  const total=[],fitted=globalThis.SeasonOdds.defaults.spread;
  for(const spread of [0,fitted]){
    let s=0,n=0;
    for(const year of [2021,2022,2023,2025])for(const at of [0,100,210]){
      const past=pastSeason(year,history,params,at);
      s+=score(simulate({...past.input,runs:1000,spread,seed:7}).clubs,past.truth).total;n++;
    }
    total.push(s/n);
  }
  assert.ok(total[1]<.75,'total '+total[1]); // 1.12 with the same chance for every club
  assert.ok(total[1]<total[0],`${total[1]} against ${total[0]}`);
});
