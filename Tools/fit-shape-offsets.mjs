// Goal offsets of each board (model.shapeModel.goals).
// The forecast does not know the board a side plays, and real sides score and concede about the
// same whatever it is: Serie A 2017/18 replayed (Tools/replay-set.json), goals over forecast by
// shape are 4-3-3 1.01/1.05 (own/conceded), 4-4-2 1.03/1.04, 4-2-3-1 .96/.89, 3-5-2 .96/.93,
// 5-3-2 1.02/.89, 3-4-3 .93/.91 (n 37-249 sides, standard error about .09): no shape is clearly
// apart, so the target is neutral. The engine was not: this tool plays current-season fixtures
// with random boards on both sides (sides alternate home and away) and measures
// the board's log effect on its own goals and on the opponent's (a Poisson fit with the forecast as
// offset over random pairs of boards, half of them against 4-3-3, so the offsets hold on average
// over opponents and not only against 4-3-3). The engine divides those effects back out of the plan.
// usage: node Tools/fit-shape-offsets.mjs [MODEL] [--matches=2000 per worker, 4 workers] [--refine] [--write]
//   --refine measures with the model's current offsets on and adds what is left over.
import fs from 'node:fs';
import {fork} from 'node:child_process';
const arg=k=>process.argv.find(a=>a.startsWith(`--${k}=`))?.split('=')[1];
const modelPath=process.argv.slice(2).find(a=>!a.startsWith('--'))||'Touchline/Resources/model.json';
const refine=process.argv.includes('--refine');
if(process.env.SHAPE_WORKER){
  const {fixtureInput}=await import('./card-core.mjs');
  const model=JSON.parse(fs.readFileSync(modelPath));
  if(!refine)delete model.shapeModel;
  Engine.configure(model);
  // Each match draws one board for one side and, half the time, another board for the other
  // (else 4-3-3, as the computer-run clubs play); both sides alternate home and away.
  const shapes=JSON.parse(process.env.SHAPE_LIST),N=+process.env.SHAPE_N,seed=+process.env.SHAPE_SEED,out=[];
  let r=(seed*2654435761>>>0)||1;const rand=()=>{r^=r<<13;r>>>=0;r^=r>>>17;r^=r<<5;r>>>=0;return r/4294967296};
  for(let n=0;n<N;n++){
    const input=fixtureInput(n+seed*7919,seed),a=shapes[Math.floor(rand()*shapes.length)],b=rand()<.5?'4-3-3':shapes[Math.floor(rand()*shapes.length)];
    const pair=n%2?[b,a]:[a,b];
    const g=Engine.make({...input,drafts:pair.map(shape=>({shape}))});Engine.advance(g,110000);
    out.push([pair,g.score,input.strength.goals]);
  }
  process.send(out);process.exit(0);
}
const engineSource=fs.readFileSync(new URL('../Touchline/Resources/engine.js',import.meta.url),'utf8');
const shapes=[...engineSource.match(/const formations=\{([\s\S]*?)\n\};/)[1].matchAll(/^ '([0-9-]+)':/gm)].map(m=>m[1]);
const N=+(arg('matches')||2000),workers=4;
const parts=await Promise.all(Array.from({length:workers},(_,k)=>new Promise((ok,bad)=>{
  const w=fork(new URL(import.meta.url).pathname,process.argv.slice(2),{env:{...process.env,SHAPE_WORKER:'1',SHAPE_LIST:JSON.stringify(shapes),SHAPE_N:String(N),SHAPE_SEED:String(k+1)}});
  w.on('message',ok);w.on('exit',c=>c&&bad(Error('worker '+c)));})));
// Poisson fit of each side's goals: log mu = log forecast + b0 + own[board] + opponent[opposing board]
// + pair (when neither side is on 4-3-3: such games ran 6% above those with a 4-3-3 side), 4-3-3 fixed
// at 0 (b0 is the engine's overall level, left to the training).
const rows=parts.flat().flatMap(([pair,score,plan])=>[0,1].map(i=>({y:score[i],off:Math.log(plan[i]),own:pair[i],opp:pair[1-i]})));
const free=shapes.filter(s=>s!=='4-3-3'),P=2+2*free.length,col=new Map(free.map((s,i)=>[s,i])),PAIR=P-1;
const xs=row=>{const x=[[0,1]];if(col.has(row.own))x.push([1+col.get(row.own),1]);if(col.has(row.opp))x.push([1+free.length+col.get(row.opp),1]);if(row.own!=='4-3-3'&&row.opp!=='4-3-3')x.push([PAIR,1]);return x};
let beta=new Array(P).fill(0);
const solve=(A,y)=>{const n=y.length,M=A.map((r,i)=>[...r,y[i]]);for(let i=0;i<n;i++){let m=i;for(let j=i+1;j<n;j++)if(Math.abs(M[j][i])>Math.abs(M[m][i]))m=j;[M[i],M[m]]=[M[m],M[i]];for(let j=0;j<n;j++)if(j!==i){const f=M[j][i]/M[i][i];for(let k=i;k<=n;k++)M[j][k]-=f*M[i][k]}}return M.map((r,i)=>r[n]/r[i])};
let H;
for(let it=0;it<30;it++){
  H=Array.from({length:P},()=>new Array(P).fill(0));const g=new Array(P).fill(0);
  for(const row of rows){const x=xs(row),mu=Math.exp(row.off+x.reduce((a,[j,v])=>a+v*beta[j],0));
    for(const [i,vi] of x){g[i]+=vi*(row.y-mu);for(const [j,vj] of x)H[i][j]+=vi*vj*mu}}
  for(let i=0;i<P;i++)H[i][i]+=1e-6;
  const d=solve(H,g);beta=beta.map((v,i)=>v+d[i]);if(Math.max(...d.map(Math.abs))<1e-8)break;
}
const se=i=>{const e=new Array(P).fill(0);e[i]=1;return Math.sqrt(solve(H,e)[i])};
const model=JSON.parse(fs.readFileSync(modelPath)),old=refine?model.shapeModel?.goals??{}:{},cap=(v,c)=>Math.max(-c,Math.min(c,v));
const pair=+((refine?model.shapeModel?.pair??0:0)+beta[PAIR]).toFixed(3);
console.log(`neither side on 4-3-3: goals x${Math.exp(beta[PAIR]).toFixed(3)} (se ${se(PAIR).toFixed(3)}), pair offset ${pair}`);
const goals={};
console.log(`${rows.length/2} matches; goals vs forecast exp(b0) = ${Math.exp(beta[0]).toFixed(3)}`);
console.log('board     own x (se)        conceded x (se)   offsets (own, opponent)');
for(const S of shapes){
  const i=col.get(S),own=i===undefined?0:beta[1+i],opp=i===undefined?0:beta[1+free.length+i];
  const o={own:+cap((old[S]?.own??0)+own,2.6).toFixed(3),opponent:+cap((old[S]?.opponent??0)+opp,1).toFixed(3)};
  if(S==='4-3-3')o.own=o.opponent=0;
  goals[S]=o;
  console.log(S.padEnd(9),Math.exp(own).toFixed(3),i===undefined?'':`(${se(1+i).toFixed(3)})`,'  ',Math.exp(opp).toFixed(3),i===undefined?'':`(${se(1+free.length+i).toFixed(3)})`,'  ',o.own,o.opponent);
}
if(process.argv.includes('--write')){
  model.shapeModel={version:1,pair,note:'Goal offsets of each board against 4-3-3 (Tools/fit-shape-offsets.mjs): log effect on the side\'s own goals and on its opponent\'s, divided back out of the plan so that the board changes how a side plays but not, on average, its result; pair applies to both sides when neither plays 4-3-3.',goals};
  fs.writeFileSync(modelPath,JSON.stringify(model));
  console.log('wrote',modelPath);
}
