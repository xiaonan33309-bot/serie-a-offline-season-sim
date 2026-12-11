// Calibrate how the match engine responds to pre-match expected goals.
// Each of the 380 bundled fixtures receives its dynamic-rating forecast; the
// engine then plays it with the bundled squads. A calibrated engine reproduces the
// forecast: simulated goals regress on expected goals with slope ~1, and the mean
// ratio is ~1. Usage:
//   node Tools/calibrate-strength.mjs [--seeds=0,1] [--shotScale=x --shotResponse=y --finishResponse=z] [--write]
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
const modelURL=new URL('../Touchline/Resources/model.json',import.meta.url);
const model=read('model.json'),history=read('ratings-history.json'),league=read('season.json');
const args=Object.fromEntries(process.argv.slice(2).filter(a=>a.startsWith('--')&&a.includes('=')).map(a=>a.slice(2).split('=')));
const config={reference:1.35,shotScale:1,shotResponse:.6,finishResponse:.25,finishScale:1,...(model.strengthResponse||{})};delete config.calibration;
for(const k of ['reference','shotScale','shotResponse','finishResponse','finishScale'])if(args[k])config[k]=+args[k];
const seeds=(args.seeds||'0,1').split(',').map(Number);
// Neutral-venue copy of the schedule so the 1X2 comparison uses forecast inputs only.
const forecasts=Ratings.season({params:model.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const engine=globalThis.Engine;engine.configure({...model,strengthResponse:config});
const club=new Map(league.clubs.map(c=>[c.id,c]));
// Players carry the published ratings, as in the app.
const playerRatings=JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/player-ratings.json',import.meta.url))).players;
const roster=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',...(playerRatings[p.id]?{ratings:playerRatings[p.id]}:{})}))]));
const rows=[];
for(const seedSet of seeds)for(const [i,f] of league.fixtures.entries()){
  const fc=forecasts[f.id],seed=Math.imul(i+1,0x9e3779b1)^Math.imul(seedSet,0x85ebca6b);
  const g=engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],
    players:[roster.get(f.home),roster.get(f.away)],now:99900,verified:true,seed,strength:fc});
  engine.advance(g,110000);
  rows.push({l:fc.goals,p:fc.probs,g:g.score});
}
const xs=[],ys=[];for(const r of rows)for(const i of [0,1]){xs.push(r.l[i]);ys.push(r.g[i])}
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length,mx=mean(xs),my=mean(ys);
let sxy=0,sxx=0;xs.forEach((x,i)=>{sxy+=(x-mx)*(ys[i]-my);sxx+=(x-mx)**2});
const res=r=>r.g[0]>r.g[1]?0:r.g[0]===r.g[1]?1:2,n=rows.length;
const freq=[0,1,2].map(k=>rows.filter(r=>res(r)===k).length/n),pred=[0,1,2].map(k=>mean(rows.map(r=>r.p[k])));
// Slope of simulated goal difference on forecast goal difference.
const dx=rows.map(r=>r.l[0]-r.l[1]),dy=rows.map(r=>r.g[0]-r.g[1]),mdx=mean(dx),mdy=mean(dy);
let a=0,b=0;dx.forEach((x,i)=>{a+=(x-mdx)*(dy[i]-mdy);b+=(x-mdx)**2});
const out={config,matches:n,expectedGoals:+(mx*2).toFixed(3),simulatedGoals:+(my*2).toFixed(3),
  goalSlope:+(sxy/sxx).toFixed(3),goalDifferenceSlope:+(a/b).toFixed(3),
  forecast1X2:pred.map(v=>+v.toFixed(3)),simulated1X2:freq.map(v=>+v.toFixed(3)),
  simulatedRpsAgainstForecast:+mean(rows.map(r=>Ratings.rps(r.p,res(r)))).toFixed(4)};
console.log(JSON.stringify(out));
if(process.argv.includes('--write')){model.strengthResponse={...config,calibration:out};fs.writeFileSync(modelURL,JSON.stringify(model)+'\n')}
