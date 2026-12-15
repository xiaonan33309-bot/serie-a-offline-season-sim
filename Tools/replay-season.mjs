// Replays this season's played Serie A fixtures (Tools/season-replay-2026.json) with the
// real starting elevens and substitutes, the walk-forward forecast (each fixture only sees
// earlier results) and real league minutes before kickoff, and compares with the real results:
// 1X2 accuracy (RPS, log loss), goals, home/draw/away rates, scorelines and the league table.
//   node Tools/replay-season.mjs [--seeds=24] [--auto] [--shape=4-3-3] [--model=path] [--basis=starters] [--json=out.json]
// --auto lets the engine pick both elevens (as the app does for clubs nobody manages). The board of a
// real eleven is read from its players' roles (wing-backs count as defenders); --shape forces one.
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
import {matches,matchInput,setShape,res,poisson1X2} from './season-replay-core.mjs';
const arg=k=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1];
const flag=k=>process.argv.includes('--'+k);
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
let model=arg('model')?JSON.parse(fs.readFileSync(arg('model'))):read('model.json');
if(arg('basis'))model={...model,abilityModel:{...model.abilityModel,basis:arg('basis')}};
Engine.configure(model);
const seeds=+(arg('seeds')||24),auto=flag('auto');
setShape(arg('shape'));
const rows=[],table={};
const row=c=>table[c]??={club:c,n:0,pts:0,gf:0,ga:0,xpts:0,sgf:0,sga:0,fpts:0};
const t0=Date.now();
for(const m of matches){
  const {f,clubs:cl,players,drafts,strength,forecast:fc}=matchInput(m,model.ratingModel.params,{auto});
  const sim={w:[0,0,0],g:[0,0],sc:{}};let planned=null;
  for(let k=0;k<seeds;k++){
    const g=Engine.make({f,clubs:cl,players,drafts,now:99900,verified:true,
      seed:Math.imul(rows.length+1,0x9e3779b1)^Math.imul(k+1,0x85ebca6b),strength});
    planned??=g.strengthPlan?.goals??null;
    Engine.advance(g,110000);
    const [x,y]=g.score;sim.w[res([x,y])]++;sim.g[0]+=x;sim.g[1]+=y;sim.sc[x+'-'+y]=(sim.sc[x+'-'+y]||0)+1;
  }
  const p=sim.w.map(v=>v/seeds),r=res(m.score),fp=fc.probs;
  rows.push({id:m.id,round:m.round,score:m.score,forecast:fp,goals:fc.goals,plan:planned,shapes:drafts?.map(d=>d.shape),scores:sim.sc,sim:p,simGoals:sim.g.map(v=>v/seeds),
    rpsF:Ratings.rps(fp,r),rpsS:Ratings.rps(p.map(v=>v*.98+.02/3),r),llF:-Math.log(fp[r]),llS:-Math.log(p[r]*.98+.02/3)});
  const H=row(m.home),A=row(m.away),[hg,ag]=m.score;
  H.n++;A.n++;H.gf+=hg;H.ga+=ag;A.gf+=ag;A.ga+=hg;H.pts+=r===0?3:r===1?1:0;A.pts+=r===2?3:r===1?1:0;
  H.xpts+=3*p[0]+p[1];A.xpts+=3*p[2]+p[1];H.fpts+=3*fp[0]+fp[1];A.fpts+=3*fp[2]+fp[1];
  H.sgf+=sim.g[0]/seeds;H.sga+=sim.g[1]/seeds;A.sgf+=sim.g[1]/seeds;A.sga+=sim.g[0]/seeds;
}
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
const plan=mean(rows.map(r=>r.plan?r.plan[0]+r.plan[1]:NaN));
const n=rows.length,realG=mean(rows.map(r=>r.score[0]+r.score[1])),simG=mean(rows.map(r=>r.simGoals[0]+r.simGoals[1])),fG=mean(rows.map(r=>r.goals[0]+r.goals[1]));
const rate=(k,src)=>mean(rows.map(r=>src==='real'?+(res(r.score)===k):r[src][k]));
const T=Object.values(table),corr=(x,y)=>{const mx=mean(x),my=mean(y);let a=0,b=0,c=0;x.forEach((v,i)=>{a+=(v-mx)*(y[i]-my);b+=(v-mx)**2;c+=(y[i]-my)**2});return a/Math.sqrt(b*c)};
const summary={matches:n,seeds,mode:auto?'auto XI':'real XI',seconds:Math.round((Date.now()-t0)/1000),
  rps:{forecast:+mean(rows.map(r=>r.rpsF)).toFixed(4),sim:+mean(rows.map(r=>r.rpsS)).toFixed(4)},
  logLoss:{forecast:+mean(rows.map(r=>r.llF)).toFixed(4),sim:+mean(rows.map(r=>r.llS)).toFixed(4)},
  goals:{plan:+plan.toFixed(3),real:+realG.toFixed(3),forecast:+fG.toFixed(3),sim:+simG.toFixed(3),realHome:+mean(rows.map(r=>r.score[0])).toFixed(3),simHome:+mean(rows.map(r=>r.simGoals[0])).toFixed(3)},
  hda:{real:[0,1,2].map(k=>+rate(k,'real').toFixed(3)),forecast:[0,1,2].map(k=>+rate(k,'forecast').toFixed(3)),sim:[0,1,2].map(k=>+rate(k,'sim').toFixed(3))},
  table:{pointsR:{sim:+corr(T.map(t=>t.xpts),T.map(t=>t.pts)).toFixed(3),forecast:+corr(T.map(t=>t.fpts),T.map(t=>t.pts)).toFixed(3)},
    pointsMAE:{sim:+mean(T.map(t=>Math.abs(t.xpts-t.pts))).toFixed(2),forecast:+mean(T.map(t=>Math.abs(t.fpts-t.pts))).toFixed(2)},
    gfR:+corr(T.map(t=>t.sgf),T.map(t=>t.gf)).toFixed(3),gaR:+corr(T.map(t=>t.sga),T.map(t=>t.ga)).toFixed(3)}};
console.log(JSON.stringify(summary,null,1));
console.log('club  real pts / sim xPts / forecast xPts | GF real/sim | GA real/sim');
for(const t of T.sort((a,b)=>b.pts-a.pts))console.log(t.club,String(t.pts).padStart(4),t.xpts.toFixed(1).padStart(6),t.fpts.toFixed(1).padStart(6),'|',String(t.gf).padStart(3),t.sgf.toFixed(1).padStart(5),'|',String(t.ga).padStart(3),t.sga.toFixed(1).padStart(5));
if(arg('json'))fs.writeFileSync(arg('json'),JSON.stringify({summary,rows,table:T},null,1));
