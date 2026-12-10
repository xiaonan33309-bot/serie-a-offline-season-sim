// Calibration card: one table that says whether the engine plays like real Serie A.
//
// Phase 1 of the self-trained match engine plan. Every candidate policy (the
// current CMA-ES policy, and later the learned network) is run on the same bundled
// fixtures and seeds, and each statistic is compared with a real reference and a
// tolerance. A candidate is published only when every row passes and it is not
// worse than the baseline on the forecast check.
//
//   node Tools/calibration-card.mjs [--matches=760] [--seed=7] [--out=FILE] [--baseline=FILE] [--net=FILE]
//
// --net plays decision version 5 with a learned policy exported by Tools/train-policy-net.py.
//
// References: football-data via datahub (PDDL, 2017/18-2025/26) and Wyscout Serie A
// 2017/18 (CC BY 4.0) from Tools/selfplay-targets.json, the pre-match forecasts of
// the dynamic ratings, and a few rates marked `estimate` that have no free
// per-match source yet (Opta-style tackles and interceptions, penalty conversion,
// direct free-kick goals, late goals); treat those rows as guides.
import fs from 'node:fs';
import {baseModel,play,summarise,score} from './card-core.mjs';

const arg=(k,d)=>{const a=process.argv.find(s=>s.startsWith(`--${k}=`));return a?a.slice(k.length+3):d};
const MATCHES=+arg('matches',760),SEED=+arg('seed',7),OUT=arg('out',null),BASE=arg('baseline',null),NET=arg('net',null);
const model=structuredClone(baseModel);if(NET)model.processModel.net=JSON.parse(fs.readFileSync(NET));
const t0=Date.now();
const raw=play(model,Array.from({length:MATCHES},(_,i)=>i),SEED),c=raw.c;
const {sim,rows}=summarise(raw);
const baseline=BASE?JSON.parse(fs.readFileSync(BASE)).sim:null;
const card=score(sim,rows).map(({dev,...r})=>({...r,...(baseline?{baseline:baseline[r.key]}:{})}));
const f=v=>Math.abs(v)>=10?v.toFixed(1):v.toFixed(3);
console.log(`| Statistic | Real | Simulated |${baseline?' Baseline |':''} Tolerance | Source | Pass |`);
console.log(`| --- | --- | --- |${baseline?' --- |':''} --- | --- | --- |`);
for(const r of card)console.log(`| ${r.label} | ${f(r.real)} | ${f(r.sim)} |${baseline?` ${r.baseline==null?'-':f(r.baseline)} |`:''} ${r.how==='range'?r.tol.join('–'):(r.how==='rel'?'±'+r.tol*100+'%':'±'+r.tol)} | ${r.source} | ${r.pass?'yes':'NO'} |`);
const failed=card.filter(r=>!r.pass);
console.log(`\n${c.matches} matches, seed ${SEED}, ${((Date.now()-t0)/1000).toFixed(0)} s. ${card.length-failed.length}/${card.length} pass; recoveries per team ${sim.recoveries.toFixed(1)} (no reference). ${failed.length?'Failing: '+failed.map(r=>r.key).join(', '):'All green.'}`);
if(OUT)fs.writeFileSync(OUT,JSON.stringify({matches:c.matches,seed:SEED,policy:model.processModel?.selfPlay?.version??null,sim,card},null,1)+'\n');
process.exitCode=failed.some(r=>r.source!=='estimate')?1:0;
