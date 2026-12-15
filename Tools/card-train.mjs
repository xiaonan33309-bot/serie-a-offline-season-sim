// Phase 3 of the self-trained engine plan: tune the engine-side scales that sit on
// top of the learned policy network directly against the calibration card.
//
// The network (processModel.net) decides who passes, carries or shoots and where;
// it is not changed here. What self-play tunes are the scales around it (shot and
// carry rates, risk, set pieces, rebounds, how forecasts become chances), bounded
// so the network's choices stay close to the real players' choices it was trained on.
// Loss: every card row's miss measured in its own tolerance, squared (estimate rows
// count half; the noisy 1X2 rows are left to the slope and goals rows).
//
//   node Tools/card-train.mjs [--generations=30] [--matches=380] [--workers=4] [--state=FILE]
//        [--validate=5] [--valseed=101] [--patience=10] [--test=11,12,13] [--heldout=760] [--write]
//
// Every --validate generations the mean is played on a fixed validation seed; the best
// validated point is the result. After --patience generations without progress the search
// restarts from that point with a 1.5x population (IPOP). The result is accepted only if it
// beats the start on the --test seeds (mean rows passed and mean loss), never used before.
//
// --state saves the search after every generation and resumes from it when the file
// exists, so a long run can be split over several sessions (rerun the same command).
// Knobs are matched by name, so a state file from a different knob list is refused.
//
// Candidates in one generation play the same matches and seeds (common random
// numbers).
import fs from 'node:fs';
import os from 'node:os';
import {Worker,isMainThread,parentPort,workerData} from 'node:worker_threads';

const allKnobs=[
  ['shotScale',.2,1.5,true],['boxShotScale',.4,2.5,true],['carryScale',.5,3,true],['riskWeight',.5,6,true],
  ['lengthBias',-1,2,false],['crossBias',-1,3,false],['offsideWeight',.03,1,true],['successShift',-1,1.5,false],
  ['foulRate',.01,.08,true],['foulBoxRate',.0005,.06,true],['cardRate',.05,.35,true],['savedMissRate',.1,.5,true],
  ['shotDF',.5,3,true],['shotMF',.15,3,true],['cornerWin',.05,.8,true],['cornerDF',.5,6,true],['freeKickShot',.02,.9,true],
  ['tt_parry',.2,.9,false],['tt_boxForward',-1,1,false],['tt_boxMidfield',-.5,1.5,false],['tt_lateRuns',0,1.2,false],
  ['tt_outsideShot',.6,2,true],['tt_receiverDuel',2,10,false],['tt_straightRed',.0005,.004,true],
  // Defensive block (model.defenceModel.block): how far each line follows the ball, and how hard it closes towards it.
  ['def_follow_DF',.1,.8,false],['def_follow_MF',.1,1.2,false],['def_follow_FW',0,1.2,false],['def_pull_DF',0,.5,false],['def_pull_MF',0,.8,false],['def_pull_FW',0,.6,false],
  ['def_push_DF',-.2,1.2,false],['def_push_MF',-.5,1,false],['def_push_FW',-.8,.6,false],
  // Deepest point of the back line: decides whether defenders or midfielders win the ball near their own goal.
  ['def_floor_DF',0,12,false],
  // In the own box defenders attack the ball first (block.box: arrival shift in seconds per line).
  ['def_box_DF',-1,0,false],['def_box_MF',0,1,false],['def_box_FW',0,1,false],
  // Keepers come off their line for balls into the box; in front of the box midfielders screen
  // while the back line holds (block.screen); wide players track back on their flank.
  ['def_box_GK',-1,0,false],['def_screen_DF',-.5,1,false],['def_screen_MF',-1,.5,false],['def_screen_FW',-1,.5,false],['def_track_MF',0,1,false],['def_track_FW',0,1,false],['def_track_floor',5,30,false],
  // Share of corners whose first contact is a shot.
  ['sp_firstShot',.2,.6,false],
  // What team instructions do (model.instructionEffects), fitted so real matches replayed with
  // each side's own style reproduce each club's real statistics.
  ['ie_pressFouls',-.4,.6,false],['ie_pressPass',-.03,.08,false],['ie_pressSpace',-.15,.25,false],['ie_pressShots',-.2,.3,false],
  ['ie_tempoPass',-.03,.08,false],['ie_tempoTime',-.1,.4,false],['ie_tempoShots',-.15,.25,false],['ie_cross',-.5,1.8,false],
  ['ie_wide',-.3,.8,false],['ie_direct',-.3,.8,false],['ie_pressLoad',0,.8,false],['ie_tempoCross',-1.2,.6,false],['ie_pressCross',-.6,1.2,false],
  // Fullback overlaps and wide forwards coming inside: who delivers the crosses.
  ['tt_overlap',0,1,false],['tt_wideInside',0,.8,false],
  // How much a player's own crossing habit (crosses per 90 against his position) decides who crosses.
  ['tt_crossTrait',.5,5,false],['tt_overlapTrait',0,3,false],['tt_insideTrait',0,3,false],
  // Late game and long shots: tiring defences after the hour, appetite for shots from range.
  ['tt_lateOpen',0,.8,false],['tt_lateShots',0,.8,false],['tt_longShotAppetite',0,.45,false],
  // The stronger side controls the game (strengthResponse.dominance, policy level 8): passing,
  // progression, ball length and fouls follow the forecast edge; shot response may then fall.
  // A player's own foul rate sets how hard he challenges (club foul habits); match-day tempo and
  // form draws (model.matchVariance) give results their real spread.
  ['tt_foulStyle',0,2.5,false],['mv_tempo',0,.4,false],['mv_form',0,.4,false],
  // Current players have no counted crosses or fouls: their same-line web-evidence percentiles stand in.
  ['tt_percentileHabit',0,.6,false],['tt_percentileFouls',0,1,false],
  // Corners from cut-out crosses and from balls won wide by the defenders' goal line.
  ['sp_cross',0,.5,false],['sp_wide',0,.4,false],['sp_tackle',0,.4,false],
  ['dom_pass',0,.6,false],['dom_advance',-.1,.3,false],['dom_long',-.5,.1,false],['dom_foul',-.3,.8,false],
  ['shotResponse',-.3,2.5,false],['finishResponse',.2,2,true],['finishScale',.3,1.3,true],
  // Player data into the result: how much a weaker eleven (lineupModel.k) and missing regulars
  // (availabilityModel own/opponent) move the expected goals, and how far abilities are centred on
  // the club (abilityModel.centre: 1 = team ratings alone set strength, lower lets the players count).
  ['lu_k',0,.6,false],['av_own',-.2,0,false],['av_opponent',0,.25,false],['ab_centre',.5,1,false]];
// CARD_KNOBS=a,b,c trains only those knobs (the rest keep the start model's values): after a
// screening run, the search spends its budget on the knobs that move the results.
export const knobs=process.env.CARD_KNOBS?allKnobs.filter(k=>process.env.CARD_KNOBS.split(',').includes(k[0])):allKnobs;
export {allKnobs};
const strength=['shotResponse','finishResponse','finishScale'];
// Report only: the held-out fixtures (130 matches, too noisy to train on). The scorer spread is
// trained on the replayed 2017/18 season, which has the real lineups and rotation.
const skip=new Set(['heldoutGoals','heldoutHome','heldoutDraw']);
// Results first (user rule 2026-12-13): rows about results count double, and a candidate is
// accepted only if they pass on the test seeds; process rows are optimised within that.
export const resultRows=new Set(['goalsVsForecast','forecastSlope','homeVsForecast','drawVsForecast','awayVsForecast','nilNil','pointsSD']);

export function apply(model,values){
  const m=structuredClone(model);
  for(const [k,v] of Object.entries(values)){
    if(strength.includes(k))m.strengthResponse[k]=v;
    else if(k.startsWith('tt_'))m.playTypes.tactics[k.slice(3)]=v;
    else if(k.startsWith('def_')){const [,part,role]=k.split('_');(m.defenceModel.block[part]??={})[role]=v}
    else if(k.startsWith('sp_'))m.setPieces.corner[k.slice(3)]=v;
    else if(k.startsWith('ie_'))m.instructionEffects[k.slice(3)]=v;
    else if(k.startsWith('dom_'))(m.strengthResponse.dominance??={})[k.slice(4)]=v;
    else if(k.startsWith('mv_'))(m.matchVariance??={version:1})[k.slice(3)]=v;
    else if(k==='lu_k')m.lineupModel.k=v;
    else if(k.startsWith('av_'))m.availabilityModel[k.slice(3)]=v;
    else if(k==='ab_centre')m.abilityModel.centre=v;
    else m.processModel.engine[k]=v;
  }
  return m;
}
export function current(model){
  return Object.fromEntries(knobs.map(([k])=>[k,strength.includes(k)?model.strengthResponse[k]:k.startsWith('tt_')?model.playTypes.tactics[k.slice(3)]
    :k.startsWith('def_')?model.defenceModel.block[k.split('_')[1]]?.[k.split('_')[2]]??0:k.startsWith('sp_')?model.setPieces.corner[k.slice(3)]??0:k.startsWith('ie_')?model.instructionEffects[k.slice(3)]??0:k.startsWith('dom_')?model.strengthResponse.dominance?.[k.slice(4)]??0:k.startsWith('mv_')?model.matchVariance?.[k.slice(3)]??0:k==='lu_k'?model.lineupModel?.k??0:k.startsWith('av_')?model.availabilityModel?.[k.slice(3)]??0:k==='ab_centre'?model.abilityModel?.centre??1:k==='tt_foulStyle'?model.playTypes.tactics.foulStyle??0:model.processModel.engine[k]]));
}
// CARD_OBJECTIVE=season (with CARD_SEASON runs): this season's real-eleven replay joins the
// result rows, and process rows only cost outside their tolerance (history matching: any process
// inside the real band is acceptable, so the search spends itself on the results). The held-out
// rounds (seasonLLTest, seasonGoalsTest) never enter training or validation, only acceptance.
export const seasonObjective=process.env.CARD_OBJECTIVE==='season';
// CARD_OBJECTIVE=guard: training optimises the card as usual (process rows in full), and this
// season's real-eleven replay (CARD_SEASON runs) is played only for validation and acceptance, as a
// one-sided guard: seasonLL above CARD_SEASON_MAX costs (result weight), below it nothing.
export const guardObjective=process.env.CARD_OBJECTIVE==='guard',seasonMax=+(process.env.CARD_SEASON_MAX||.88);
if(seasonObjective){for(const k of ['seasonLL','seasonGoals'])resultRows.add(k);for(const k of ['seasonLLTest','seasonGoalsTest'])skip.add(k)}
if(guardObjective){resultRows.add('seasonLL');for(const k of ['seasonGoals','seasonLLTest','seasonGoalsTest'])skip.add(k)}
const rowCost=r=>guardObjective&&r.key==='seasonLL'?Math.max(0,(r.sim-seasonMax)/.01)**2
  :resultRows.has(r.key)||!seasonObjective?r.dev**2:Math.max(0,Math.abs(r.dev)-1)**2;
export const loss=card=>card.filter(r=>!skip.has(r.key)).reduce((t,r)=>t+(resultRows.has(r.key)?2:r.source==='estimate'?.5:1)*rowCost(r),0);

const toUnit=(v,[,lo,hi,log])=>log?Math.log(v/lo)/Math.log(hi/lo):(v-lo)/(hi-lo);
const fromUnit=(u,[,lo,hi,log])=>{u=Math.min(1,Math.max(0,u));return log?lo*(hi/lo)**u:lo+(hi-lo)*u};
const decode=x=>Object.fromEntries(knobs.map((k,i)=>[k[0],+fromUnit(x[i],k).toPrecision(5)]));
function rng(seed){let a=seed>>>0;const f=()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296};f.state=()=>a;f.restore=v=>{a=v>>>0};return f}
function gauss(r){let u=0,v=0;while(!u)u=r();while(!v)v=r();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v)}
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

async function main(){
  const core=await import('./card-core.mjs');
  const args=Object.fromEntries(process.argv.slice(2).filter(a=>a.startsWith('--')&&a.includes('=')).map(a=>a.slice(2).split('=')));
  const G=+(args.generations||30),perGen=+(args.matches||380),size=+(args.workers||Math.min(4,os.cpus().length));
  const workers=Array.from({length:size},()=>new Worker(new URL(import.meta.url),{workerData:'card-train'}));
  let next=0;const waiting=new Map();
  for(const w of workers)w.on('message',({id,raw})=>{waiting.get(id)(raw);waiting.delete(id)});
  const run=(values,slots,seed,season)=>Promise.all(workers.map((w,i)=>new Promise(res=>{const id=next++;waiting.set(id,res);w.postMessage({id,values,slots:slots.filter((_,j)=>j%size===i),seed,season})})));
  // season: play this season's replay too (guard mode plays it only to validate and accept).
  const evaluate=async(values,slots,seed,season=!guardObjective)=>{const {sim,rows}=core.summarise(core.merge(await run(values,slots,seed,season)));return core.score(sim,rows)};
  // --start=FILE: knob values to start from (JSON; missing knobs keep model.json's values).
  const start={...current(core.baseModel),...(args.start?JSON.parse(fs.readFileSync(args.start)):{})};
  for(const k of Object.keys(start))if(!knobs.some(x=>x[0]===k))delete start[k];
  const n=knobs.length,sigma0=+(args.sigma||.05),V=+(args.validate||5),patience=+(args.patience||10);
  const testSeeds=(args.test||'11,12,13').split(',').map(Number),valSeed=+(args.valseed||101);
  const all=Array.from({length:+(args.heldout||760)},(_,i)=>i);
  // CMA-ES constants for a population size (a restart grows the population: IPOP).
  const setup=lambda=>{
    const mu=Math.floor(lambda/2);let wts=Array.from({length:mu},(_,i)=>Math.log(mu+.5)-Math.log(i+1));const ws=wts.reduce((a,b)=>a+b,0);wts=wts.map(v=>v/ws);
    const mueff=1/wts.reduce((a,b)=>a+b*b,0);
    const cc=(4+mueff/n)/(n+4+2*mueff/n),cs=(mueff+2)/(n+mueff+5),c1=2/((n+1.3)**2+mueff),cmu=Math.min(1-c1,2*(mueff-2+1/mueff)/((n+2)**2+mueff));
    const damps=1+2*Math.max(0,Math.sqrt((mueff-1)/(n+1))-1)+cs,chiN=Math.sqrt(n)*(1-1/(4*n)+1/(21*n*n));
    return {lambda,mu,wts,mueff,cc,cs,c1,cmu,damps,chiN};
  };
  const fresh=()=>({C:Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>+(i===j))),pc:new Array(n).fill(0),ps:new Array(n).fill(0)});
  let lambda=+(args.population||4+Math.floor(3*Math.log(n))),K=setup(lambda);
  let m=knobs.map(k=>toUnit(start[k[0]],k)),sigma=sigma0,{C,pc,ps}=fresh();
  // best: the mean with the lowest loss on the fixed validation seed (checked every V generations);
  // it, not the last mean, is the result, so late noise cannot carry the search away.
  let best=null,stall=0,restarts=0,sinceRestart=0,bestTrain=Infinity;
  const r=rng(+(args.rng||20261210));let log=[],g0=0,gated=false;
  const stateURL=args.state?new URL(args.state,'file://'+process.cwd()+'/'):null;
  const save=g=>{if(stateURL)fs.writeFileSync(stateURL,JSON.stringify({knobs:knobs.map(k=>k[0]),generation:g,m,sigma,C,pc,ps,lambda,best,stall,restarts,sinceRestart,bestTrain,rng:r.state(),start,log,current:decode(m)}))};
  if(stateURL&&fs.existsSync(stateURL)){
    const S=JSON.parse(fs.readFileSync(stateURL));
    if(JSON.stringify(S.knobs)!==JSON.stringify(knobs.map(k=>k[0])))throw Error('state file is for a different knob list');
    ({m,sigma,C,pc,ps,log}=S);g0=S.generation+1;r.restore(S.rng);Object.assign(start,S.start);
    if(S.lambda){lambda=S.lambda;K=setup(lambda);({best,stall,restarts,sinceRestart,bestTrain}=S)}
    console.error(`resuming at generation ${g0} from ${args.state}`);
  }
  const validate=async(values)=>loss(await evaluate(values,all,valSeed,true));
  if(!best){const l=await validate(start);best={loss:l,generation:-1,values:{...start}};console.error(`validation (seed ${valSeed}) start ${l.toFixed(3)}`)}
  for(let g=g0;g<G;g++){
    const {lambda:lam,mu,wts,mueff,cc,cs,c1,cmu,damps,chiN}=K;
    const {values,vectors}=eig(C),D=values.map(Math.sqrt);
    // Slots start at 0 so every block of 380 is a whole season (points spread); the seed varies.
    r();const slots=Array.from({length:perGen},(_,i)=>i),seed=2000+g;
    const z=Array.from({length:lam},()=>Array.from({length:n},()=>gauss(r)));
    const y=z.map(zi=>vectors.map(row=>row.reduce((t,v,j)=>t+v*D[j]*zi[j],0)));
    const x=y.map(yi=>yi.map((v,i)=>m[i]+sigma*v));
    const L=[];for(const xi of [...x,m])L.push(loss(await evaluate(decode(xi),slots,seed)));
    const order=[...Array(lam).keys()].sort((a,b)=>L[a]-L[b]),old=m.slice();
    m=m.map((_,i)=>order.slice(0,mu).reduce((t,k,j)=>t+wts[j]*x[k][i],0));
    const yw=m.map((v,i)=>(v-old[i])/sigma);
    const proj=values.map((_,j)=>vectors.reduce((t,row,k)=>t+row[j]*yw[k],0)/D[j]);
    const invsq=vectors.map(row=>row.reduce((t,v,j)=>t+v*proj[j],0));
    ps=ps.map((v,i)=>(1-cs)*v+Math.sqrt(cs*(2-cs)*mueff)*invsq[i]);
    sinceRestart++;
    const psn=Math.hypot(...ps),hsig=psn/Math.sqrt(1-(1-cs)**(2*sinceRestart))/chiN<1.4+2/(n+1)?1:0;
    pc=pc.map((v,i)=>(1-cc)*v+hsig*Math.sqrt(cc*(2-cc)*mueff)*yw[i]);
    C=C.map((row,i)=>row.map((v,j)=>(1-c1-cmu)*v+c1*(pc[i]*pc[j]+(1-hsig)*cc*(2-cc)*v)+cmu*order.slice(0,mu).reduce((t,k,q)=>t+wts[q]*y[k][i]*y[k][j],0)));
    sigma=Math.min(.2,sigma*Math.exp((cs/damps)*(psn/chiN-1)));
    const entry={generation:g,population:lam,sigma:+sigma.toFixed(4),best:+L[order[0]].toFixed(3),mean:+L.at(-1).toFixed(3)};
    // Stall: the mean's training loss has not improved for `patience` generations.
    if(L.at(-1)<bestTrain-1e-9){bestTrain=L.at(-1);stall=0}else stall++;
    if((g+1)%V===0||g===G-1){
      const vals=decode(m),l=await validate(vals);entry.validation=+l.toFixed(3);
      if(l<best.loss){best={loss:l,generation:g,values:vals};entry.newBest=true}
    }
    // Pilot gate (--gate=N): no validated point better than the start by generation N stops the run.
    if(args.gate&&g+1>=+args.gate&&best.generation<0){log.push(entry);save(g);console.error(`gen ${g}: no validated gain by generation ${args.gate}, stopping (gate)`);gated=true;break}
    if(stall>=patience&&g<G-1){
      // IPOP restart: from the best validated point, with a larger population and a fresh covariance.
      restarts++;lambda=Math.min(64,Math.round(lambda*1.5));K=setup(lambda);
      m=knobs.map(k=>toUnit(best.values[k[0]],k));sigma=sigma0;({C,pc,ps}=fresh());stall=0;sinceRestart=0;bestTrain=Infinity;
      entry.restart={population:lambda};
    }
    log.push(entry);save(g);
    console.error(`gen ${g} pop ${lam} sigma ${sigma.toFixed(4)} best ${entry.best} mean(prev) ${entry.mean}`+(entry.validation!==undefined?` validation ${entry.validation}${entry.newBest?' (new best)':''}`:'')+(entry.restart?` restart -> population ${lambda}`:''));
  }
  const trained=best.generation>=0?best.values:gated?{...start}:decode(m);
  // Acceptance on seeds never used in training or validation (the published card uses seed 7).
  const passes=c=>c.filter(r=>r.pass).length,test=[];
  for(const seed of testSeeds){
    const b=await evaluate(start,all,seed,true),a=await evaluate(trained,all,seed,true);
    test.push({seed,before:{loss:+loss(b).toFixed(3),pass:passes(b),failing:b.filter(r=>!r.pass).map(r=>r.key)},after:{loss:+loss(a).toFixed(3),pass:passes(a),failing:a.filter(r=>!r.pass).map(r=>r.key)},beforeCard:b,afterCard:a});
    console.error(`test seed ${seed}: before ${passes(b)} rows, loss ${loss(b).toFixed(2)}; after ${passes(a)} rows, loss ${loss(a).toFixed(2)}`);
  }
  workers.forEach(w=>w.terminate());
  const mean=f=>test.reduce((t,x)=>t+f(x),0)/test.length;
  const summary={matchesPerSeed:all.length,seeds:testSeeds,passBefore:+mean(x=>x.before.pass).toFixed(2),passAfter:+mean(x=>x.after.pass).toFixed(2),
    lossBefore:+mean(x=>x.before.loss).toFixed(3),lossAfter:+mean(x=>x.after.loss).toFixed(3),
    passRangeAfter:[Math.min(...test.map(x=>x.after.pass)),Math.max(...test.map(x=>x.after.pass))],
    resultFailsBefore:+mean(x=>x.before.failing.filter(k=>resultRows.has(k)).length).toFixed(2),resultFailsAfter:+mean(x=>x.after.failing.filter(k=>resultRows.has(k)).length).toFixed(2)};
  // Results first: no more failing result rows than the start, whatever the process rows gain.
  const row=(c,k)=>c.find(r=>r.key===k)?.sim;
  if(seasonObjective||guardObjective){
    // Held-out rounds of this season, run on the test seeds: the log loss there must fall.
    for(const x of test)for(const [w,c] of [['before',x.beforeCard],['after',x.afterCard]])x[w].seasonLLTest=+row(c,'seasonLLTest').toFixed(4),x[w].seasonLL=+row(c,'seasonLL').toFixed(4);
    summary.seasonLLTestBefore=+mean(x=>x.before.seasonLLTest).toFixed(4);summary.seasonLLTestAfter=+mean(x=>x.after.seasonLLTest).toFixed(4);
    summary.seasonLLBefore=+mean(x=>x.before.seasonLL).toFixed(4);summary.seasonLLAfter=+mean(x=>x.after.seasonLL).toFixed(4);
  }
  for(const x of test){delete x.beforeCard;delete x.afterCard}
  // Guard: the card must improve as usual and this season's replay may not get worse (.005 slack
  // for noise) on the training rounds or the held-out rounds.
  const accepted=guardObjective
    ?summary.passAfter>summary.passBefore&&summary.lossAfter<summary.lossBefore&&summary.resultFailsAfter<=summary.resultFailsBefore
      &&summary.seasonLLTestAfter<=summary.seasonLLTestBefore+.005&&summary.seasonLLAfter<=summary.seasonLLBefore+.005
    :seasonObjective
    ?summary.seasonLLTestAfter<summary.seasonLLTestBefore&&summary.seasonLLAfter<summary.seasonLLBefore&&summary.resultFailsAfter<=summary.resultFailsBefore&&summary.passAfter>=summary.passBefore-1
    :summary.passAfter>summary.passBefore&&summary.lossAfter<summary.lossBefore&&summary.resultFailsAfter<=summary.resultFailsBefore;
  const report={generations:G,matchesPerGeneration:perGen,restarts,validation:{seed:valSeed,every:V,bestGeneration:best.generation,bestLoss:+best.loss.toFixed(3)},
    test:{...summary,accepted,seeds:test},heldOut:{seed:test[0].seed,matches:all.length,before:test[0].before,after:test[0].after},start,trained,log};
  fs.writeFileSync(args.report||new URL('./card-train-report.json',import.meta.url),JSON.stringify(report,null,1)+'\n');
  console.log(JSON.stringify({validation:report.validation,test:summary,accepted}));
  if(process.argv.includes('--write')){
    if(!accepted){console.error('trained scales do not beat the start on the test seeds; model.json unchanged');return}
    const url=new URL('../Touchline/Resources/model.json',import.meta.url);
    fs.writeFileSync(url,JSON.stringify(apply(JSON.parse(fs.readFileSync(url)),trained))+'\n');
    console.error('wrote model.json');
  }
}

if(!isMainThread&&workerData==='card-train'){
  const core=await import('./card-core.mjs');
  parentPort.on('message',({id,values,slots,seed,season})=>parentPort.postMessage({id,raw:core.play(apply(core.baseModel,values),slots,seed,season?{}:{seasonRuns:0})}));
}else if(import.meta.url===new URL(process.argv[1],'file://').href||process.argv[1]?.endsWith('card-train.mjs'))await main();
