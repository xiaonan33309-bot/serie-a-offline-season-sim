// Replays real matches with the players who played them and compares the simulation
// with what really happened, match by match and club by club.
//
// Tools/replay-set.json (Tools/build-replay-set.py): Serie A 2017/18, 380 matches, each
// with the real starting elevens in their shape, the substitutes who came on, each
// side's style as team instructions, a strength forecast that leaves the match out,
// and the real team statistics. Players carry attributes from that same season.
//
//   node Tools/replay-card.mjs [MODEL.json] [--seeds=4] [--neutral] [--json=OUT] [--effect=pressFouls=0 ...]
//
// Reported: league means (sim vs real), the correlation between simulated and real
// statistics across matches and across the 20 clubs' seasons, and how well the
// simulated results predict the real ones (RPS) against the forecast alone.
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
import {R,keys,replay,addByClub,clubCorrelations,corr} from './replay-core.mjs';

const args=process.argv.slice(2),opt=k=>args.find(a=>a.startsWith(`--${k}=`))?.slice(k.length+3);
const modelFile=args.find(a=>!a.startsWith('--'));
const model=JSON.parse(fs.readFileSync(modelFile||new URL('../Touchline/Resources/model.json',import.meta.url)));
for(const a of args.filter(a=>a.startsWith('--effect='))){const [k,v]=a.slice(9).split('=');model.instructionEffects[k]=+v}
const seeds=+(opt('seeds')??4),neutral=args.includes('--neutral');
Engine.configure(model);
const t0=Date.now(),rows=[],byClub={};
for(let i=0;i<R.matches.length;i++){
  const sims=[];let m,probs;
  for(let k=0;k<seeds;k++){const r=replay(i,k,{neutral,rho:model.ratingModel?.params?.rho});m=r.m;probs=r.probs;sims.push(r.st);addByClub(byClub,r.m,r.st)}
  const mean=j=>Object.fromEntries(keys.map(k=>[k,sims.reduce((a,s)=>a+s[j][k],0)/seeds]));
  const outcome=sims.map(([h,a])=>h.goals>a.goals?0:h.goals===a.goals?1:2);
  rows.push({id:m.id,clubs:[m.home.club,m.away.club],real:[m.home.real,m.away.real],sim:[mean(0),mean(1)],
    simProbs:[0,1,2].map(o=>(outcome.filter(x=>x===o).length+.5)/(seeds+1.5)),forecast:probs});
}
const rps=(p,o)=>{const c=[p[0],p[0]+p[1]],r=[o===0?1:0,o<=1?1:0];return ((c[0]-r[0])**2+(c[1]-r[1])**2)/2};
const sides=rows.flatMap(r=>[0,1].map(i=>({real:r.real[i],sim:r.sim[i]})));
const report={matches:rows.length,seeds,neutral,league:{},perMatch:{},perClub:clubCorrelations(byClub),results:{}};
for(const k of keys){
  const real=sides.map(s=>s.real[k]),sim=sides.map(s=>s.sim[k]),avg=v=>v.reduce((a,b)=>a+b,0)/v.length;
  report.league[k]={real:avg(real),sim:avg(sim)};report.perMatch[k]=corr(sim,real);
}
const pts=new Map();
for(const r of rows){const [h,a]=[r.real[0].goals,r.real[1].goals],p=r.simProbs;
  for(const [i,club] of r.clubs.entries()){const e=pts.get(club)??{real:0,sim:0};e.real+=i===0?(h>a?3:h===a?1:0):(a>h?3:h===a?1:0);
    e.sim+=i===0?3*p[0]+p[1]:3*p[2]+p[1];pts.set(club,e)}}
const pv=[...pts.values()],res=r=>Math.sign(r.real[1].goals-r.real[0].goals)+1;
report.results={rpsSim:rows.reduce((t,r)=>t+rps(r.simProbs,res(r)),0)/rows.length,rpsForecast:rows.reduce((t,r)=>t+rps(r.forecast,res(r)),0)/rows.length,
  pointsCorr:corr(pv.map(e=>e.sim),pv.map(e=>e.real)),pointsMAE:pv.reduce((t,e)=>t+Math.abs(e.sim-e.real),0)/pv.length};

const f=v=>typeof v==='number'?(Math.abs(v)>=100?v.toFixed(0):Math.abs(v)>=10?v.toFixed(1):v.toFixed(3)):v;
console.log(`| Statistic | Real (per team) | Simulated | Match-by-match correlation | Club-season correlation |\n| --- | --- | --- | --- | --- |`);
for(const k of keys)console.log(`| ${k} | ${f(report.league[k].real)} | ${f(report.league[k].sim)} | ${f(report.perMatch[k])} | ${f(report.perClub[k])} |`);
console.log(`\nResults: RPS of the simulated 1X2 ${report.results.rpsSim.toFixed(4)} (forecast alone ${report.results.rpsForecast.toFixed(4)}); club points vs simulated expectation r=${report.results.pointsCorr.toFixed(3)}, mean miss ${report.results.pointsMAE.toFixed(2)} pts.`);
console.log(`${rows.length} matches x ${seeds} seeds${neutral?' (neutral styles)':''}, ${((Date.now()-t0)/1000).toFixed(0)} s.`);
if(opt('json'))fs.writeFileSync(opt('json'),JSON.stringify({...report,rows})+'\n');
