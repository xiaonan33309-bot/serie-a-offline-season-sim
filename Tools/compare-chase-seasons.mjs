// Compare fresh, matched full-season simulations of the original release and the chasing-team update.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {joinRuns} from './compare-seasons.mjs';
import {describePairedChanges,pairedScorelineCohort} from './compare-scorelines.mjs';

const neutral=[501,502,503,504,505,506,507,508],players=[601,602,603,604,605,606,607,608];
const round=n=>Number(n.toFixed(5));
export function wilson(count,n){
  if(!Number.isSafeInteger(n)||!Number.isSafeInteger(count)||n<=0||count<0||count>n)throw Error('Invalid binomial count');
  const p=count/n,z=1.959963984540054,centre=(p+z*z/(2*n))/(1+z*z/n);
  const margin=z/(1+z*z/n)*Math.sqrt((p*(1-p)+z*z/(4*n))/n);
  return [round(100*Math.max(0,centre-margin)),round(100*Math.min(1,centre+margin))];
}
function pack(s,target){
  const {matches,hda,ft00,ft22,goals,shots,onTarget,shotGoals,xG}=s.fullTime.all;
  const nil=100*ft00/matches-target.nilPct,two=100*ft22/matches-target.twoPct;
  return {matches,hda,ft00,ft22,goals,shots,onTarget,shotGoals,xG,rates:s.rates,
    scorelineWilson95Pct:{nil:wilson(ft00,matches),two:wilson(ft22,matches)},
    signedErrorFromRealPP:{nil:round(nil),two:round(two)},absoluteErrorFromRealPP:{nil:round(Math.abs(nil)),two:round(Math.abs(two))},perSeed:s.perSeed};
}
function addDrawChange(comparison){
  const prior=comparison.baseline.perSeed;
  return {...comparison.pairedChange,drawPct:describePairedChanges(comparison.updated.perSeed.map((s,i)=>
    100*(s.hda[1]-prior[i].hda[1])/s.fixtures))};
}
function compareArm(before,middle,after,seeds,target,inputs,overlayHash){
  const base=joinRuns(before,seeds),stage=joinRuns(middle,seeds),updated=joinRuns(after,seeds);
  for(const [arm,expect] of [[base,inputs.baseline],[stage,inputs.stageOne],[updated,inputs.updated]]){
    for(const key of ['engineSHA256','modelSHA256','seasonSHA256'])if(arm[key]!==expect[key])throw Error('Unexpected '+key);
    if(arm.playerOverlaySHA256!==overlayHash)throw Error('Unexpected player overlay');
  }
  if(overlayHash&&[...before,...middle,...after].some(r=>r.overlayRecords!==inputs.overlayRecords||r.overlayRosterMatches!==inputs.overlayRosterMatches))
    throw Error('Player overlay coverage differs between arms');
  const paired=pairedScorelineCohort(base,updated,seeds,target);
  const incremental=pairedScorelineCohort(stage,updated,seeds,target);
  const changedNilSeeds=seeds.filter((seed,i)=>incremental.baseline.perSeed[i].drawScores[0]!==incremental.updated.perSeed[i].drawScores[0]);
  return {seeds,baseline:pack(paired.baseline,target),stageOne:pack(incremental.baseline,target),updated:pack(paired.updated,target),
    pairedChange:addDrawChange(paired),checks:paired.checks,
    marginalFromStageOne:{pairedChange:addDrawChange(incremental),checks:{...incremental.checks,
      nilCountsIdenticalForEverySeed:changedNilSeeds.length===0,changedNilSeeds}}};
}
function digest(bytes){return createHash('sha256').update(bytes).digest('hex')}
function read(file){return JSON.parse(fs.readFileSync(file))}
function pretty(value){return JSON.stringify(value,null,2).replace(/\[\s+([-\d.,\s]+?)\s+\]/g,(_,m)=>'['+m.trim().replace(/\s+/g,'')+']')+'\n'}
export function buildHomeReplication(firstBefore,firstAfter,newBefore,newAfter,reportBytes){
  const report=JSON.parse(reportBytes),replica=[701,702,703,704,705,706,707,708],inputs=report.inputs,target=report.realTargets;
  if(report.realPlayers.checks.homeGoalEdgeChangeWithin005!==false)throw Error('Expected the original real-player guard breach');
  const describe=(before,after,seeds)=>{
    const base=joinRuns(before,seeds),updated=joinRuns(after,seeds);
    for(const [r,expect] of [[base,inputs.baseline],[updated,inputs.updated]]){
      if(r.playerOverlaySHA256!==inputs.playerOverlaySHA256||
        ['engineSHA256','modelSHA256','seasonSHA256'].some(k=>r[k]!==expect[k]))throw Error('Replication inputs differ from the original study');
    }
    if([...before,...after].some(r=>r.overlayRecords!==inputs.overlayRecords||r.overlayRosterMatches!==inputs.overlayRosterMatches))
      throw Error('Replication overlay coverage differs from the original study');
    const pair=pairedScorelineCohort(base,updated,seeds,target);
    const compact=s=>({matches:s.fullTime.all.matches,homeGoals:s.fullTime.all.goals[0],awayGoals:s.fullTime.all.goals[1],
      ft00:s.fullTime.all.ft00,ft22:s.fullTime.all.ft22,nilPct:s.rates.nilPct,twoPct:s.rates.twoPct,homeGoalEdge:s.rates.homeGoalEdge});
    return {seeds,baseline:compact(pair.baseline),updated:compact(pair.updated),pairedChange:pair.pairedChange,checks:pair.checks,
      perSeed:pair.updated.perSeed.map((s,i)=>({seed:s.seed,baseline:[...pair.baseline.perSeed[i].goals,pair.baseline.perSeed[i].drawScores[0],pair.baseline.perSeed[i].drawScores[2]],
        updated:[...s.goals,s.drawScores[0],s.drawScores[2]]}))};
  };
  const initial=describe(firstBefore,firstAfter,players);
  for(const arm of ['baseline','updated']){
    const a=report.realPlayers[arm],b=initial[arm];
    if(a.ft00!==b.ft00||a.ft22!==b.ft22||a.goals[0]!==b.homeGoals||a.goals[1]!==b.awayGoals||a.rates.homeGoalEdge!==b.homeGoalEdge)
      throw Error('Original results differ from the recorded study');
  }
  const combined=describe([...firstBefore,...newBefore],[...firstAfter,...newAfter],[...players,...replica]);
  delete combined.perSeed;
  return {originalStudy:'chase-seed-results.json',originalStudySHA256:digest(reportBytes.toString().replace(/\r\n/g,'\n')),
    registeredAfter:'The initial eight real-player seeds exceeded the absolute 0.05 home-goal-edge change guard. A single additional batch of eight fresh whole-season seeds was then fixed, with no parameter changes. Combined results are secondary to the two separately reported cohorts.',
    definitions:{perSeed:'[home goals,away goals,0-0 matches,2-2 matches] per complete 380-fixture season',
      pairedChange:'Updated minus original release, paired by complete season. 95% two-sided Student t intervals with 7 or 15 degrees of freedom. Scoreline rates are percentage points; home edge is home minus away goals per match.'},
    inputs,realTargets:target,initial,replication:describe(newBefore,newAfter,replica),combined};
}
export function buildChaseStudy(runs,stageOneBytes,reference){
  const first=JSON.parse(stageOneBytes),stageOneHash=digest(stageOneBytes.toString().replace(/\r\n/g,'\n'));
  // This file is the frozen first experiment; it must never be regenerated as part of the new one.
  if(stageOneHash!=='b94d03ce77006bc8f0440f568ffe8388785fc209a7b44caee33aa7a1358a9a6d')
    throw Error('Frozen first-stage report bytes changed');
  const candidate=runs['neutral-after'][0],overlay=first.realPlayerValidation;
  if(candidate.engineSHA256!=='8bbc28d698515fe714d752ac6d91038758119114d5347ca5c8f91ea16ceedd67'||
    candidate.modelSHA256!=='dc7ec85959952abc91958d9bffec55a2a8e8c72b1e773b5c23b06a115f93a869')
    throw Error('Input does not match the final engine and model locked before opening these holdouts');
  const identity=r=>Object.fromEntries(['engineSHA256','modelSHA256','seasonSHA256'].map(k=>[k,r[k]]));
  const inputs={baseline:identity(first.inputs.baseline),stageOne:identity(first.inputs.updated),updated:identity(candidate),
    neutralOverlaySHA256:null,playerOverlaySHA256:overlay.playerOverlaySHA256,overlayRecords:overlay.overlayRecords,overlayRosterMatches:overlay.overlayRosterMatches};
  const real=reference.totals.calibration,target={nilPct:100*real.drawScoreCounts['0-0']/real.matches,twoPct:100*real.drawScoreCounts['2-2']/real.matches};
  return {stageOne:{report:'scoreline-seed-results.json',reportSHA256:stageOneHash,snapshot:'Tests/fixtures/scoreline-stage-one.json.gz',
      engineSHA256:first.inputs.updated.engineSHA256,modelSHA256:first.inputs.updated.modelSHA256},
    inputs,fixturesPerSeason:380,definitions:{pairs:'[home,away]',hda:'[home win,draw,away win]',drawScores:'[0-0,1-1,2-2,3+-3+]',
      xG:'Sum of actual engine shot probabilities. shotGoals exclude own goals; goals include own goals credited to the opponent.',
      intervals:'Wilson 95% intervals describe individual pooled score frequencies under a binomial approximation. Mean paired changes use a two-sided Student t interval across eight entire matched seasons; they exclude uncertainty in historical targets.',
      errors:'Nil and two refer to full-time 0-0 and 2-2. Errors and paired changes of score frequencies are percentage points; home goal edge is home minus away goals per fixture.',
      checks:'Closer compares strict absolute distance to the four-season target. Equal rates do not count as closer. The late-stage invariant checks the 0-0 count separately in every paired season.',
      playerInput:'One fixed set of real season and recent player stats is applied throughout the schedule. No chronological forecasting interpretation.'},
    realTargets:{source:'serie-a-calibration-reference.json',matches:real.matches,ft00:real.drawScoreCounts['0-0'],ft22:real.drawScoreCounts['2-2'],
      nilPct:round(target.nilPct),twoPct:round(target.twoPct),goalEdge:round((real.homeGoals-real.awayGoals)/real.matches),goalsPerGame:round((real.homeGoals+real.awayGoals)/real.matches)},
    neutral:compareArm(runs['neutral-before'],runs['neutral-stage-one'],runs['neutral-after'],neutral,target,inputs,null),
    realPlayers:compareArm(runs['players-before'],runs['players-stage-one'],runs['players-after'],players,target,inputs,inputs.playerOverlaySHA256)};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const options=Object.fromEntries(process.argv.slice(2).map(arg=>{
    const pair=/^--(neutral-before|neutral-stage-one|neutral-after|players-before|players-stage-one|players-after|replica-before|replica-after|output)=(.+)$/.exec(arg);
    if(!pair)throw Error('Expected six input groups and optional --output=FILE');
    return pair.slice(1);
  }));
  const load=k=>options[k].split(',').map(read);
  let study;
  if(options['replica-before']||options['replica-after']){
    study=buildHomeReplication(load('players-before'),load('players-after'),load('replica-before'),load('replica-after'),
      fs.readFileSync(new URL('../docs/chase-seed-results.json',import.meta.url)));
  }else{
    const names=['neutral-before','neutral-stage-one','neutral-after','players-before','players-stage-one','players-after'];
    const runs=Object.fromEntries(names.map(k=>[k,load(k)]));
    study=buildChaseStudy(runs,fs.readFileSync(new URL('../docs/scoreline-seed-results.json',import.meta.url)),
      read(new URL('../docs/serie-a-calibration-reference.json',import.meta.url)));
  }
  if(options.output)fs.writeFileSync(options.output,pretty(study));
  else process.stdout.write(pretty(study));
}
