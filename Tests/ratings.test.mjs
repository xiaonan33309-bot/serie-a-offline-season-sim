import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';

const read=f=>JSON.parse(readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url),'utf8'));
const model=read('model.json'),history=read('ratings-history.json'),seed=read('season.json');
const R=globalThis.Ratings,Engine=globalThis.Engine;

test('bundled history covers every current club and the fitted model beats the base rate out of sample',()=>{
  assert.ok(history.matches.length>5000);
  for(const club of seed.clubs)assert.ok(history.teams.includes(club.official),club.official);
  const v=model.ratingModel.validation;
  for(const season of [v.heldOut2024,v.heldOut2025]){
    assert.ok(season.rps<season.climatologyRps-.02);
    assert.ok(season.logLoss<season.climatologyLogLoss-.05);
    assert.ok(Math.abs(season.meanGoals-season.actualGoals)<.1);
  }
  // Re-running the walk-forward evaluation reproduces the stored score.
  const rows=R.evaluate(history,model.ratingModel.params,2019).rows.filter(r=>R.seasonOf(r.day)===2025);
  const rps=rows.reduce((a,r)=>a+R.rps(r.probs,r.result),0)/rows.length;
  assert.ok(Math.abs(rps-v.heldOut2025.rps)<1e-4);
});

test('season forecasts are probabilities that use only results from earlier days',()=>{
  R.configure(model.ratingModel.params,history);
  const out=R.season({clubs:seed.clubs,fixtures:seed.fixtures});
  assert.equal(out.table.length,20);
  assert.equal(Object.keys(out.forecasts).length,380);
  for(const f of seed.fixtures){
    const fc=out.forecasts[f.id];
    assert.ok(Math.abs(fc.probs.reduce((a,b)=>a+b,0)-1)<2e-3,f.id);
    assert.ok(fc.goals.every(g=>g>=.2&&g<=4.5));
    if(fc.asOf)assert.ok(fc.asOf<f.day,f.id);
  }
  // Changing a result changes only later forecasts.
  const played=seed.fixtures.filter(f=>f.status==='final').sort((a,b)=>a.day<b.day?-1:1);
  const first=played[0],edited=seed.fixtures.map(f=>f.id===first.id?{...f,score:[7,0]}:f);
  const again=R.season({clubs:seed.clubs,fixtures:edited});
  for(const f of seed.fixtures.filter(f=>f.day<=first.day))assert.deepEqual(again.forecasts[f.id],out.forecasts[f.id]);
  const later=seed.fixtures.find(f=>f.day>first.day&&(f.home===first.home||f.away===first.home));
  assert.notDeepEqual(again.forecasts[later.id],out.forecasts[later.id]);
});

test('a strength plan is frozen into new matches, survives a checkpoint and steers scoring',()=>{
  Engine.configure(model);
  const roles=['GK','DF','DF','DF','DF','MF','MF','MF','FW','FW','FW'];
  const clubs=['A','B'].map(id=>({id,official:id,homeKit:'173B67',awayKit:'F0EEE8'}));
  const players=clubs.map(({id:club})=>roles.map((role,i)=>({id:club+(i+1),en:club+' '+(i+1),club,role,number:i+1,availability:'available',statsCovered:true,stats:{}})));
  const base={f:{id:'demo',home:'A',away:'B',status:'scheduled',kickoff:200000},clubs,players,now:100000,verified:true};
  assert.equal(Engine.make({...base,seed:1}).strengthPlan,undefined);
  const strong={goals:[2.6,.7],probs:[.75,.15,.1],asOf:'2026-11-30'};
  const game=Engine.make({...base,seed:7,strength:strong});
  assert.deepEqual(game.strengthPlan.goals,[2.6,.7]);
  // The stronger side gets more shots per action, or (policy level 8) more of the ball and territory.
  assert.ok(game.strengthPlan.shot[0]>game.strengthPlan.shot[1]||game.strengthPlan.edge?.[0]>0);
  Engine.advance(game,game.start+1200);
  const copy=JSON.parse(JSON.stringify(game));
  Engine.advance(game,game.start+10800);Engine.advance(copy,copy.start+10800);
  assert.deepEqual(game.events,copy.events);
  let home=0,away=0,homeShots=0,awayShots=0;
  for(let seed=1;seed<=30;seed++){
    const g=Engine.make({...base,seed,strength:strong});Engine.advance(g,g.start+10800);
    home+=g.score[0];away+=g.score[1];
    for(const [k,t] of g.teams.entries())for(const p of Object.values(t.squad))if(k)awayShots+=p.stats.shots;else homeShots+=p.stats.shots;
  }
  assert.ok(home>away*2,`home ${home} away ${away}`);
  assert.ok(homeShots>awayShots,`shots ${homeShots} v ${awayShots}`);
});

test('the engine calibration tracks forecast goals across the bundled season',()=>{
  const c=model.strengthResponse.calibration;
  assert.ok(Math.abs(c.simulatedGoals-c.expectedGoals)<.15);
  assert.ok(c.goalSlope>.85&&c.goalSlope<1.15);
  c.simulated1X2.forEach((v,i)=>assert.ok(Math.abs(v-c.forecast1X2[i])<.04));
});

test('win/loss calibration sharpens the favourite and keeps the likely scores in step with the probabilities',()=>{
  const p=model.ratingModel.params;
  assert.ok(p.sharpen>0&&p.sharpen<.5&&p.drawGap<=0&&p.drawGap>-.5);
  const raw=R.outcome(2.1,.9,p.rho),cal=R.outcome(2.1,.9,p.rho,p.sharpen,p.drawGap);
  assert.ok(Math.abs(cal.probs.reduce((a,b)=>a+b,0)-1)<1e-9);
  assert.ok(cal.probs[0]>raw.probs[0]&&cal.probs[2]<raw.probs[2]&&cal.probs[1]<=raw.probs[1]);
  // A home-win scoreline gains exactly the home-win ratio.
  const m=R.scoreMatrix(2.1,.9,p.rho),two=cal.likely.find(x=>x.score[0]===2&&x.score[1]===0)??cal.likely.find(x=>x.score[0]>x.score[1]);
  assert.ok(Math.abs(two.p/m[two.score[0]][two.score[1]]-cal.probs[0]/raw.probs[0])<1e-9);
  // An even match stays even, and no calibration leaves the goal model untouched.
  const even=R.outcome(1.3,1.3,p.rho,p.sharpen,0);assert.ok(Math.abs(even.probs[0]-even.probs[2])<1e-9);
  assert.deepEqual(R.outcome(1.6,1.1,p.rho,0,0).probs,R.outcome(1.6,1.1,p.rho).probs);
});
