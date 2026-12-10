// Self-play training of the match engine's decision parameters.
//
// The learned pieces of the engine come from published work: player choices are
// cloned from Wyscout's public events (Pappalardo et al. 2019), passes are risked
// with a pitch-control arrival model (Spearman 2018) and valued with VAEP labels
// (Decroos et al. 2019) in an EPV-style success/turnover split (Fernandez et al.
// 2019); pre-match strength comes from dynamic ratings (Tools/fit-ratings.mjs).
// This tool tunes the remaining engine-side parameters jointly: it plays the
// bundled season with many candidate settings and moves them with CMA-ES
// (Hansen 2016) until simulated matches look like real Serie A matches
// (Tools/selfplay-targets.json) and still reproduce the pre-match forecasts.
//
//   node Tools/self-train.mjs [--generations=40] [--matches=190] [--workers=4] [--write]
//
// Every generation plays the same fixtures and seeds for all candidates (common
// random numbers) and changes them between generations so no single draw is fitted.
// The result is accepted only if it beats the current parameters on seeds that
// were never used in training.
import fs from 'node:fs';
import os from 'node:os';
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import {slope,strengthKeys} from './selfplay-eval.mjs';


// Trainable parameters: name, lower and upper bound, and whether they are searched on a log scale.
// boxShotScale stays near the learned rate or above: players must shoot when they are in the box.
export const knobs=[
  ['tempoOffset',0,5,false],['shotScale',.2,1.5,true],['boxShotScale',.85,2.5,true],['carryScale',.5,3,true],
  ['riskWeight',.5,6,true],['successRisk',.2,4,true],['lengthBias',-1,2,false],['crossBias',-1,3,false],
  ['offsideWeight',.03,1,true],['successShift',-1,1.5,false],['boxBias',-3,1,false],['valueWeight',-1,3,false],
  ['foulRate',.01,.08,true],['foulBoxRate',.0005,.06,true],['cardRate',.05,.35,true],['savedMissRate',.1,.5,true],
  ['shotDF',.5,3,true],['shotMF',.3,3,true],
  // Rebounds and long shots (model.playTypes.tactics): how often a save or block falls loose, how often players shoot from range.
  ['tt_parry',.2,.9,false],['tt_blockSpill',.1,.8,false],['tt_outsideShot',.6,2,true],
  // Set pieces.
  ['cornerClear',.02,.8,true],['cornerSave',.05,.8,true],['cornerMiss',.02,.5,true],['cornerWin',.05,.8,true],['cornerDF',.5,5,true],['freeKickShot',.02,.9,true],['freeKickCross',.05,.9,true],
  // How strongly the pre-match forecast drives chances and finishing (model.strengthResponse).
  ['shotResponse',.5,3,true],['finishResponse',.2,2,true],['finishScale',.4,1.3,true]];
// Fixed by design, not by self-play: the bundled squads all carry the default
// passing ability, so how much a better passer picks better options is set here.
const fixed={valueSkill:4};

function targets(){
  const t=JSON.parse(fs.readFileSync(new URL('./selfplay-targets.json',import.meta.url)));
  const fd=t.footballData,wy=t.wyscout;
  return {
    // Statistic, real value, weight, source. Counts are compared on a log scale.
    counts:[['shots',fd.perTeam.shots,3,'fd'],['fouls',fd.perTeam.fouls,2,'fd'],['yellow',fd.perTeam.yellow,2,'fd'],
      ['passes',wy.perTeam.passes,10,'wy'],['crosses',wy.perTeam.crosses,2,'wy'],['longPasses',wy.perTeam.longPasses,2,'wy'],
      ['carries',wy.perTeam.carries,1,'wy'],['headedShots',wy.perTeam.headedShots,.5,'wy'],['offsides',wy.perTeam.offsides,.5,'wy'],
      ['penalties',wy.perTeam.penalties,1,'wy'],['interceptions',10,1,'estimate'],['red',fd.perTeam.red,1,'fd'],['corners',fd.perTeam.corners,2,'fd'],['freeKickShots',wy.perTeam.freeKickShots,.5,'wy']],
    shares:[['passAccuracy',wy.passAccuracy,.01],['onTargetShare',fd.onTargetShare,.015],['boxShotShare',wy.boxShotShare,.02]],
    positionShare:wy.positionShare,totalGoals:fd.totalGoals,margin:fd.margin};
}

export function loss(o,T){
  const parts={};
  for(const [k,real,w] of T.counts)parts[k]=w*Math.log(Math.max(o[k],1e-3)/real)**2;
  for(const [k,real,sd] of T.shares)parts[k]=((o[k]-real)/sd)**2*.02;
  // Who takes the shots, scores and wins the ball back, by position.
  let pos=0;for(const k of ['shots','goals','passes','regains'])for(const r of ['DF','MF','FW'])pos+=(o.positionShare[k][r]-T.positionShare[k][r])**2;
  parts.positionShare=pos*10;
  // Who scores is weighted on its own as well: the calibration card checks it to ±3 points.
  parts.goalShare=['DF','MF','FW'].reduce((t,r)=>t+(o.positionShare.goals[r]-T.positionShare.goals[r])**2,0)/.03**2*.1;
  // Results must keep following the pre-match forecasts, and look like real Serie A scorelines.
  parts.forecastGoals=8*Math.log(o.goalsPerMatch/o.forecastGoalsPerMatch)**2;
  parts.forecastSlope=40*(o.goalDifferenceSlope-1)**2;
  parts.scorelines=['totalGoals','margin'].reduce((t,k)=>t+o[k].reduce((u,p,i)=>u+(p-T[k][i])**2/T[k][i],0),0)*2;
  return {total:Object.values(parts).reduce((a,b)=>a+b,0),parts};
}

const toUnit=(v,[,lo,hi,log])=>log?Math.log(v/lo)/Math.log(hi/lo):(v-lo)/(hi-lo);
const fromUnit=(u,[,lo,hi,log])=>{u=Math.min(1,Math.max(0,u));return log?lo*(hi/lo)**u:lo+(hi-lo)*u};
const decode=x=>({...fixed,...Object.fromEntries(knobs.map((k,i)=>[k[0],+fromUnit(x[i],k).toPrecision(5)]))});

// Deterministic generator so a training run can be repeated.
function rng(seed){let a=seed>>>0;return()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296}}
function gauss(r){let u=0,v=0;while(!u)u=r();while(!v)v=r();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v)}

// Symmetric eigen-decomposition (Jacobi), enough for a 20x20 covariance matrix.
function eig(A){
  const n=A.length,a=A.map(r=>r.slice()),V=a.map((_,i)=>a.map((_,j)=>+(i===j)));
  for(let sweep=0;sweep<60;sweep++){
    let off=0;for(let i=0;i<n;i++)for(let j=i+1;j<n;j++)off+=a[i][j]**2;
    if(off<1e-18)break;
    for(let p=0;p<n;p++)for(let q=p+1;q<n;q++){
      if(Math.abs(a[p][q])<1e-15)continue;
      const th=(a[q][q]-a[p][p])/(2*a[p][q]),t=Math.sign(th||1)/(Math.abs(th)+Math.sqrt(th*th+1)),c=1/Math.sqrt(t*t+1),s=t*c;
      for(let k=0;k<n;k++){const akp=a[k][p],akq=a[k][q];a[k][p]=c*akp-s*akq;a[k][q]=s*akp+c*akq}
      for(let k=0;k<n;k++){const apk=a[p][k],aqk=a[q][k];a[p][k]=c*apk-s*aqk;a[q][k]=s*apk+c*aqk}
      for(let k=0;k<n;k++){const vkp=V[k][p],vkq=V[k][q];V[k][p]=c*vkp-s*vkq;V[k][q]=s*vkp+c*vkq}
    }
  }
  return {values:a.map((r,i)=>Math.max(1e-20,r[i])),vectors:V};
}

function pool(size){
  const workers=Array.from({length:size},()=>new Worker(new URL(import.meta.url)));
  let next=0;const waiting=new Map();
  for(const w of workers)w.on('message',({id,result})=>{waiting.get(id)(result);waiting.delete(id)});
  const run=(engine,fixtures,seed)=>new Promise(resolve=>{const id=next++;waiting.set(id,resolve);workers[id%size].postMessage({id,engine,fixtures,seed})});
  // Split one evaluation across all workers and merge the per-fixture averages.
  const evaluate=async(engine,fixtures,seed)=>{
    const chunks=Array.from({length:size},(_,i)=>fixtures.filter((_,j)=>j%size===i)).filter(c=>c.length);
    return merge(await Promise.all(chunks.map(c=>run(engine,c,seed))));
  };
  return {run,evaluate,close:()=>workers.forEach(w=>w.terminate())};
}
function merge(parts){
  const n=parts.reduce((t,p)=>t+p.matches,0),w=p=>p.matches/n,out={matches:n};
  for(const k of Object.keys(parts[0])){
    if(k==='matches')continue;
    const v=parts[0][k];
    if(typeof v==='number')out[k]=parts.reduce((t,p)=>t+p[k]*w(p),0);
    else if(Array.isArray(v))out[k]=v.map((_,i)=>parts.reduce((t,p)=>t+p[k][i]*w(p),0));
    else if(k==='slopeSums')out[k]=Object.fromEntries(Object.keys(v).map(a=>[a,parts.reduce((t,p)=>t+p[k][a],0)]));
    else out[k]=Object.fromEntries(Object.keys(v).map(a=>[a,Object.fromEntries(Object.keys(v[a]).map(b=>[b,parts.reduce((t,p)=>t+p[k][a][b]*w(p),0)]))]));
  }
  out.goalDifferenceSlope=slope(out.slopeSums);
  return out;
}

async function main(){
  const args=Object.fromEntries(process.argv.slice(2).filter(a=>a.startsWith('--')&&a.includes('=')).map(a=>a.slice(2).split('=')));
  const generations=+(args.generations||40),perGen=+(args.matches||190),size=+(args.workers||Math.min(4,os.cpus().length));
  const modelURL=new URL('../Touchline/Resources/model.json',import.meta.url),model=JSON.parse(fs.readFileSync(modelURL));
  const {fixtureCount}=await import('./selfplay-eval.mjs');
  const T=targets(),P=pool(size),r=rng(20261209),all=[...Array(fixtureCount).keys()];
  const current={...model.processModel.engine,...Object.fromEntries(strengthKeys.map(k=>[k,model.strengthResponse[k]]))};
  const tactics=model.playTypes?.tactics||{};for(const [k] of knobs)if(k.startsWith('tt_'))current[k]=tactics[k.slice(3)];
  const start={...current};for(const [k,lo,hi] of knobs)start[k]=Math.min(hi,Math.max(lo,start[k]??{cornerClear:.35,cornerSave:.45,cornerMiss:.15,cornerWin:.45,cornerDF:4,freeKickShot:.5,freeKickCross:.6,valueWeight:0,foulRate:.0325,foulBoxRate:.0025,cardRate:.148,savedMissRate:model.shotProfile.savedMissRate,shotDF:1,shotMF:1}[k]));
  // CMA-ES with the default population and learning rates (Hansen 2016, "The CMA Evolution Strategy: A Tutorial").
  const n=knobs.length,lambda=+(args.population||4+Math.floor(3*Math.log(n))+2),mu=Math.floor(lambda/2);
  let wts=Array.from({length:mu},(_,i)=>Math.log(mu+.5)-Math.log(i+1));const ws=wts.reduce((a,b)=>a+b,0);wts=wts.map(v=>v/ws);
  const mueff=1/wts.reduce((a,b)=>a+b*b,0);
  const cc=(4+mueff/n)/(n+4+2*mueff/n),cs=(mueff+2)/(n+mueff+5),c1=2/((n+1.3)**2+mueff),cmu=Math.min(1-c1,2*(mueff-2+1/mueff)/((n+2)**2+mueff));
  const damps=1+2*Math.max(0,Math.sqrt((mueff-1)/(n+1))-1)+cs,chiN=Math.sqrt(n)*(1-1/(4*n)+1/(21*n*n));
  let m=knobs.map(k=>toUnit(start[k[0]],k)),sigma=+(args.sigma||.08);
  let C=m.map((_,i)=>m.map((_,j)=>+(i===j))),pc=new Array(n).fill(0),ps=new Array(n).fill(0);
  const sample=()=>{const s=[...all];for(let i=s.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[s[i],s[j]]=[s[j],s[i]]}return s.slice(0,perGen)};
  const log=[];let best=null;
  for(let g=0;g<generations;g++){
    const {values,vectors}=eig(C),D=values.map(Math.sqrt);
    const fixtures=sample(),seed=1000+g;
    const z=Array.from({length:lambda},()=>Array.from({length:n},()=>gauss(r)));
    const y=z.map(zi=>vectors.map(row=>row.reduce((t,v,j)=>t+v*D[j]*zi[j],0)));
    const x=y.map(yi=>yi.map((v,i)=>m[i]+sigma*v));
    // Mean point is scored too, on the same draws, so progress is visible without noise from sampling.
    const scored=await Promise.all([...x,m].map(xi=>P.evaluate(decode(xi),fixtures,seed)));
    const L=scored.map(o=>loss(o,T).total),order=[...Array(lambda).keys()].sort((a,b)=>L[a]-L[b]);
    const old=m.slice();
    m=m.map((_,i)=>order.slice(0,mu).reduce((t,k,j)=>t+wts[j]*x[k][i],0));
    const yw=m.map((v,i)=>(v-old[i])/sigma);
    // C^-1/2 * yw
    const proj=values.map((_,j)=>vectors.reduce((t,row,k)=>t+row[j]*yw[k],0)/D[j]);
    const invsq=vectors.map(row=>row.reduce((t,v,j)=>t+v*proj[j],0));
    ps=ps.map((v,i)=>(1-cs)*v+Math.sqrt(cs*(2-cs)*mueff)*invsq[i]);
    const psn=Math.hypot(...ps),hsig=psn/Math.sqrt(1-(1-cs)**(2*(g+1)))/chiN<1.4+2/(n+1)?1:0;
    pc=pc.map((v,i)=>(1-cc)*v+hsig*Math.sqrt(cc*(2-cc)*mueff)*yw[i]);
    C=C.map((row,i)=>row.map((v,j)=>(1-c1-cmu)*v+c1*(pc[i]*pc[j]+(1-hsig)*cc*(2-cc)*v)
      +cmu*order.slice(0,mu).reduce((t,k,q)=>t+wts[q]*y[k][i]*y[k][j],0)));
    sigma*=Math.exp((cs/damps)*(psn/chiN-1));sigma=Math.min(sigma,.3);
    const meanLoss=L.at(-1);
    log.push({generation:g,sigma:+sigma.toFixed(4),bestCandidate:+L[order[0]].toFixed(4),mean:+meanLoss.toFixed(4)});
    console.error(`gen ${g} sigma ${sigma.toFixed(4)} best ${L[order[0]].toFixed(4)} mean(prev) ${meanLoss.toFixed(4)}`);
  }
  const trained=decode(m);
  // Held-out check: every fixture, two seeds never used in training, current versus trained.
  const check=async e=>{const runs=[];for(const seed of [7001,7002])runs.push(await P.evaluate(e,all,seed));return merge(runs)};
  const before=await check({...current,...fixed,valueWeight:current.valueWeight??0}),after=await check(trained);
  P.close();
  const lb=loss(before,T),la=loss(after,T);
  const round=o=>JSON.parse(JSON.stringify(o,(k,v)=>typeof v==='number'?+v.toPrecision(4):v));
  const report={generations,matchesPerGeneration:perGen,population:lambda,validationMatches:after.matches,
    lossBefore:round(lb),lossAfter:round(la),simulatedBefore:round(before),simulatedAfter:round(after),trained,log};
  fs.writeFileSync(new URL('./self-train-report.json',import.meta.url),JSON.stringify(report,null,1)+'\n');
  console.log(JSON.stringify({lossBefore:lb.total,lossAfter:la.total,trained}));
  if(process.argv.includes('--write')){
    if(la.total>=lb.total){console.error('trained parameters do not beat the current ones on held-out seeds; model.json unchanged');return}
    const T0=JSON.parse(fs.readFileSync(new URL('./selfplay-targets.json',import.meta.url)));
    const all={...current,...trained};
    model.processModel.engine=Object.fromEntries(Object.entries(all).filter(([k])=>!strengthKeys.includes(k)&&!k.startsWith('tt_')));
    if(model.playTypes)Object.assign(model.playTypes.tactics,Object.fromEntries(Object.entries(all).filter(([k])=>k.startsWith('tt_')).map(([k,v])=>[k.slice(3),v])));
    model.strengthResponse={...model.strengthResponse,...Object.fromEntries(strengthKeys.map(k=>[k,all[k]]))};
    model.processModel.selfPlay={version:(model.processModel.selfPlay?.version||0)+1,trainedAt:new Date().toISOString().slice(0,10),
      method:'CMA-ES self-play over the bundled season with rating forecasts; common random numbers per generation',
      sources:[T0.footballData.source+', '+T0.footballData.seasons.length+' seasons',T0.wyscout.source],
      generations,matchesPerGeneration:perGen,validationMatches:after.matches,lossBefore:+lb.total.toFixed(4),lossAfter:+la.total.toFixed(4)};
    fs.writeFileSync(modelURL,JSON.stringify(model)+'\n');
    console.error('wrote processModel.engine and processModel.selfPlay');
  }
}

if(!isMainThread){
  const {evaluate}=await import('./selfplay-eval.mjs');
  parentPort.on('message',({id,engine,fixtures,seed})=>parentPort.postMessage({id,result:evaluate(engine,fixtures,seed)}));
}else await main();
