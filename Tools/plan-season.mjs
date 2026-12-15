// The deterministic result layer of this season's replay: for each played fixture the engine's
// strength plan (walk-forward forecast x rated line-ups x missing regulars), without simulating
// the match, turned into 1X2 by Poisson and scored against the real result. About a second for
// the whole season, so result factors can be screened before any simulation or training.
//   node Tools/plan-season.mjs [--model=path] [--json=out.json]
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
import {matches,matchInput,res} from './season-replay-core.mjs';
const arg=k=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1];
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
export function planSeason(model,{list=matches}={}){
  Engine.configure(model);
  return list.map((m,i)=>{
    const {f,clubs,players,drafts,strength,forecast}=matchInput(m,model.ratingModel.params);
    const g=Engine.make({f,clubs,players,drafts,now:99900,verified:true,seed:i+1,strength});
    const goals=g.strengthPlan?.goals??forecast.goals,p=Ratings.outcome(goals[0],goals[1],model.ratingModel.params.rho,model.ratingModel.params.sharpen??0,model.ratingModel.params.drawGap??0).probs,r=res(m.score);
    return {id:m.id,round:m.round,r,forecast:forecast.probs,plan:p,goals,lineup:g.strengthPlan?.lineup,
      rpsF:Ratings.rps(forecast.probs,r),rps:Ratings.rps(p,r),llF:-Math.log(forecast.probs[r]),ll:-Math.log(p[r])};
  });
}
if(import.meta.url===`file://${process.argv[1]}`){
  const model=arg('model')?JSON.parse(fs.readFileSync(arg('model'))):read('model.json');
  const rows=planSeason(model),mean=k=>rows.reduce((a,r)=>a+r[k],0)/rows.length;
  console.log(JSON.stringify({matches:rows.length,rps:{forecast:+mean('rpsF').toFixed(4),plan:+mean('rps').toFixed(4)},logLoss:{forecast:+mean('llF').toFixed(4),plan:+mean('ll').toFixed(4)}}));
  if(arg('json'))fs.writeFileSync(arg('json'),JSON.stringify(rows));
}
