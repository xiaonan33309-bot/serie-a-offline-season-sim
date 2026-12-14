// Goal offsets of a club's own style (model.styleModel.goals).
// The forecast already holds what a club's style does to results, so when the
// engine gives a computer-run club its own style (clubStyle) it divides that
// style's simulated effect on goals back out. This tool measures the effect:
// current-season fixtures are played with random -1/0/1 levers for both sides
// (passed as explicit instructions, so nothing is compensated), and a Poisson
// fit with the forecast as offset gives each lever's log effect on the side's
// own goals and on the opponent's goals, plus a term for any non-neutral setting
// (|lever|: leaving the middle setting changes goals whichever way). Rerun after any change to
// instructionEffects or the engine scales (e.g. after a Colab run).
// --refine then plays the clubs' own styles against the same matches without styles
// and moves the constant term (base) until the goal level matches.
// usage: node Tools/fit-style-offsets.mjs [MODEL] [--seeds=4] [--refine] [--write]
import fs from 'node:fs';
import {fork} from 'node:child_process';
const arg=k=>process.argv.find(a=>a.startsWith(`--${k}=`))?.split('=')[1];
const levers=['pressing','tempo','width','route','delivery'];
if(process.env.STYLE_WORKER){
  const {fixtureInput,fixtureCount}=await import('./card-core.mjs');
  const model=JSON.parse(fs.readFileSync(process.env.STYLE_MODEL));if(model.styleModel)model.styleModel.version=1;Engine.configure(model);
  const seed=+process.env.STYLE_WORKER,rows=[],neutral=[0,0];let r=(seed*2654435761>>>0)||1;
  const rand=()=>{r^=r<<13;r>>>=0;r^=r>>>17;r^=r<<5;r>>>=0;return r/4294967296};
  for(let n=0;n<fixtureCount*2;n++){
    const st=[0,1].map(()=>Object.fromEntries(levers.map(k=>[k,Math.floor(rand()*3)-1])));
    const input=fixtureInput(n,seed);
    // --refine: clubs play their own style (compensated by the model's current offsets),
    // and the fit measures what is left over.
    const auto=process.env.STYLE_REFINE==='1';
    const g=Engine.make(auto?input:{...input,instructions:st.map(x=>({mentality:0,...x}))});Engine.advance(g,110000);
    if(auto){for(const i of [0,1])st[i]=g.teams[i].style??Object.fromEntries(levers.map(k=>[k,0]));
      const plain=Engine.make({...input,instructions:[{},{}]});Engine.advance(plain,110000);neutral[0]+=plain.score[0]+plain.score[1];neutral[1]+=g.score[0]+g.score[1]}
    for(const i of [0,1])rows.push([g.score[i],input.strength.goals[i],...levers.map(k=>st[i][k]),...levers.map(k=>st[1-i][k]),...levers.map(k=>Math.abs(st[i][k])),...levers.map(k=>Math.abs(st[1-i][k]))]);
  }
  process.send({rows,neutral});process.exit(0);
}
const modelPath=process.argv.slice(2).find(a=>!a.startsWith('--'))||'Touchline/Resources/model.json';
const seeds=+(arg('seeds')||4);
const parts=await Promise.all(Array.from({length:seeds},(_,k)=>new Promise((ok,bad)=>{
  const w=fork(new URL(import.meta.url).pathname,process.argv.slice(2),{env:{...process.env,STYLE_WORKER:String(31+k),STYLE_MODEL:modelPath,STYLE_REFINE:process.argv.includes('--refine')?'1':'0'}});
  w.on('message',ok);w.on('exit',c=>c&&bad(Error('worker '+c)));})));
const neutral=parts.reduce((a,p)=>[a[0]+p.neutral[0],a[1]+p.neutral[1]],[0,0]);
const rows=parts.flatMap(p=>p.rows).map(r=>process.argv.includes('--refine')?r.slice(0,2+2*levers.length):r),p=process.argv.includes('--refine')?1+2*levers.length:1+4*levers.length;
console.log("raw goals/forecast",(rows.reduce((a,r)=>a+r[0],0)/rows.reduce((a,r)=>a+r[1],0)).toFixed(3));
// Poisson IRLS: log mu = log forecast + b0 + sum b x.
let b=new Array(p).fill(0);
const solve=(A,y)=>{const n=y.length,M=A.map((r,i)=>[...r,y[i]]);for(let i=0;i<n;i++){let m=i;for(let j=i+1;j<n;j++)if(Math.abs(M[j][i])>Math.abs(M[m][i]))m=j;[M[i],M[m]]=[M[m],M[i]];for(let j=0;j<n;j++)if(j!==i){const f=M[j][i]/M[i][i];for(let k=i;k<=n;k++)M[j][k]-=f*M[i][k]}}return M.map((r,i)=>r[n]/r[i])};
let H;
for(let it=0;it<20;it++){
  H=Array.from({length:p},()=>new Array(p).fill(0));const g=new Array(p).fill(0);
  for(const r of rows){const x=[1,...r.slice(2)],mu=r[1]*Math.exp(x.reduce((a,v,i)=>a+v*b[i],0));
    for(let i=0;i<p;i++){g[i]+=x[i]*(r[0]-mu);for(let j=0;j<p;j++)H[i][j]+=x[i]*x[j]*mu}}
  const d=solve(H,g);b=b.map((v,i)=>v+d[i]);if(Math.max(...d.map(Math.abs))<1e-7)break;
}
const se=solve(H,new Array(p).fill(0)).map((_,i)=>{const e=new Array(p).fill(0);e[i]=1;return Math.sqrt(solve(H,e)[i])});
const L=levers.length,pick=o=>Object.fromEntries(levers.map((k,i)=>[k,+b[1+o*L+i].toFixed(4)]));
const own=pick(0),opp=pick(1);
if(neutral[0])console.log(`own styles vs none: goals x${(neutral[1]/neutral[0]).toFixed(3)}`);
console.log(`${rows.length/2} matches; goals vs forecast exp(b0) = ${Math.exp(b[0]).toFixed(3)}`);
const fmt=j=>`${b[j]>=0?'+':''}${b[j].toFixed(3)} ±${se[j].toFixed(3)}`;
levers.forEach((k,i)=>console.log(`${k.padEnd(9)} own ${fmt(1+i)}  opponent ${fmt(1+L+i)}`+(p>1+2*L?`  |own| ${fmt(1+2*L+i)}  |opponent| ${fmt(1+3*L+i)}`:'')));
if(process.argv.includes('--write')){
  const m=JSON.parse(fs.readFileSync(modelPath));
  if(process.argv.includes('--refine')){
    // Each club's style is fixed by its players, so lever effects can't be told apart from
    // club effects here; what is measured is the overall level against the same matches
    // played without styles, added to the constant term.
    const G=m.styleModel.goals;m.styleModel.goals={...G,base:+((G.base||0)+Math.log(neutral[1]/neutral[0])).toFixed(4)};
  }else m.styleModel.goals={own,opponent:opp,matches:rows.length/2};
  fs.writeFileSync(modelPath,JSON.stringify(m));console.log('wrote styleModel.goals to',modelPath);
}
