// Paired full-season scoreline audit. Capture the inputs using compare-seasons.mjs --scorelines.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {joinRuns} from './compare-seasons.mjs';
import {addCounts, emptyScorelines} from './scoreline-metrics.mjs';
import {emptyRegulation,emptyChase} from './regulation-scorelines.mjs';

const development=[101,102,103,104],validation=[201,202,203,204,205,206,207,208];
const rounded=n=>Number(n.toFixed(5));
const sum=pair=>pair[0]+pair[1];
const ratesFor=(numerator,denominator)=>denominator===0?null:rounded(numerator/denominator);
function cleanNumbers(value){
  if(typeof value==='number')return rounded(value);
  if(Array.isArray(value))return value.map(cleanNumbers);
  return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,cleanNumbers(v)]));
}
export function aggregate(seasons){
  const counts=emptyScorelines(),perSeed=[];
  for(const s of seasons){
    const all=s.scorelines.fullTime.all;
    if(all.matches!==s.fixtures||all.ft00!==s.drawScoreCounts[0]||all.ft22!==s.drawScoreCounts[2]||
      all.hda[0]!==s.homeWins||all.hda[1]!==s.draws||all.hda[2]!==s.awayWins||
      all.goals[0]!==s.homeGoals||all.goals[1]!==s.awayGoals||
      ![['shots','shotsBySide'],['onTarget','onTargetBySide'],['shotGoals','nonOwnGoalsBySide']]
        .every(([a,b])=>all[a].every((n,i)=>n===s[b][i])))
      throw Error('Event, player or scoreboard totals disagree for seed '+s.seedSet);
    addCounts(counts,s.scorelines);
    perSeed.push({seed:s.seedSet,fixtures:s.fixtures,hda:[s.homeWins,s.draws,s.awayWins],
      goals:all.goals,drawScores:s.drawScoreCounts,nilPct:ratesFor(100*all.ft00,s.fixtures),
      twoPct:ratesFor(100*all.ft22,s.fixtures),homeGoalEdge:ratesFor(s.homeGoals-s.awayGoals,s.fixtures)});
  }
  const all=counts.fullTime.all,n=all.matches;
  return {perSeed,rates:{nilPct:ratesFor(100*all.ft00,n),twoPct:ratesFor(100*all.ft22,n),
    homeGoalEdge:ratesFor(all.goals[0]-all.goals[1],n),goalsPerGame:ratesFor(sum(all.goals),n),
    shotsPerGame:ratesFor(sum(all.shots),n),onTargetPerGame:ratesFor(sum(all.onTarget),n),
    modelXgPerShot:ratesFor(sum(all.xG),sum(all.shots)),shotConversion:ratesFor(sum(all.shotGoals),sum(all.shots)),
    hdaPct:all.hda.map(v=>ratesFor(100*v,n))},...cleanNumbers(counts)};
}
export function describePairedChanges(differences){
  const n=differences.length,mean=differences.reduce((a,b)=>a+b)/n;
  const sd=Math.sqrt(differences.reduce((s,d)=>s+(d-mean)**2,0)/(n-1));
  const margin=({4:3.18245,8:2.36462,16:2.13145}[n])*sd/Math.sqrt(n);
  if(!Number.isFinite(margin))throw Error('Expected a prespecified cohort of four, eight or sixteen season pairs');
  return {mean:rounded(mean),min:rounded(Math.min(...differences)),max:rounded(Math.max(...differences)),
    meanCI95:[rounded(mean-margin),rounded(mean+margin)],negative:differences.filter(x=>x<0).length,
    positive:differences.filter(x=>x>0).length};
}
function pairedChanges(before,after){
  return Object.fromEntries(['nilPct','twoPct','homeGoalEdge'].map(k=>
    [k,describePairedChanges(after.map((s,i)=>s[k]-before[i][k]))]));
}
export function pairedScorelineCohort(base,candidate,seeds,targetRates){
  if(base.seasonSHA256!==candidate.seasonSHA256)throw Error('Different fixture/roster snapshots');
  if(base.playerOverlaySHA256!==candidate.playerOverlaySHA256)throw Error('Different player overlays');
  if(base.legacyBalance||candidate.legacyBalance)throw Error('The study requires the existing venue model in both arms');
  const select=run=>aggregate(run.seasons.filter(s=>seeds.includes(s.seedSet)));
  const baseline=select(base),updated=select(candidate);
  const approach=k=>Math.abs(updated.rates[k]-targetRates[k])<Math.abs(baseline.rates[k]-targetRates[k]);
  const goalEdgeChange=updated.fullTime.all.goals[0]-updated.fullTime.all.goals[1]
    -baseline.fullTime.all.goals[0]+baseline.fullTime.all.goals[1];
  return {seeds,baseline,updated,pairedChange:pairedChanges(baseline.perSeed,updated.perSeed),
    checks:{nilCloserToReal:approach('nilPct'),twoCloserToReal:approach('twoPct'),
      homeGoalEdgePositive:updated.rates.homeGoalEdge>0,
      homeGoalEdgeChangeWithin005:Math.abs(goalEdgeChange)*20<=updated.fullTime.all.matches}};
}
export function compareScorelines(before,after,reference){
  const sets=[...development,...validation];
  const base=joinRuns(before,sets),candidate=joinRuns(after,sets);
  if(base.playerOverlaySHA256||candidate.playerOverlaySHA256)throw Error('Primary cohort must use the bundled roster');
  const target=reference.totals.calibration,goals=target.drawScoreCounts;
  const targetRates={nilPct:100*goals['0-0']/target.matches,twoPct:100*goals['2-2']/target.matches};
  const cohorts={development:pairedScorelineCohort(base,candidate,development,targetRates),validation:pairedScorelineCohort(base,candidate,validation,targetRates)};
  const hashes=run=>({engineSHA256:run.engineSHA256,modelSHA256:run.modelSHA256,seasonSHA256:run.seasonSHA256,playerOverlaySHA256:run.playerOverlaySHA256});
  return {fixturesPerSeason:380,inputs:{baseline:hashes(base),updated:hashes(candidate)},
    conventions:{pairs:'[home,away]',hda:'[home win,draw,away win]',drawScores:'[0-0,1-1,2-2,3+-3+]',
      xG:'Sum of actual engine probabilities at shot decision time, including penalties. Not provider xG.',
      shotGoals:'Converted shots only. goals includes own goals credited to the opponent.',
      fullTime:'Descriptive groups selected by final score. Shot conversion conditioned on finishing 0-0 or 2-2 cannot establish the cause of that score.',
      secondHalfAfter:'Second-half events conditional on the exact half-time score; hda, ft00 and ft22 are final outcomes.',
      preShotState:'Full-match play seconds (including stoppage time), shots taken and goals scored before the score changes. Half-time break excluded.',
      pairedChange:'Updated minus baseline across identical complete season seeds. 95% two-sided Student t interval for mean paired seed differences; excludes uncertainty in real league targets.'},
    realTargets:{source:'serie-a-calibration-reference.json',matches:target.matches,
      nilCount:goals['0-0'],twoCount:goals['2-2'],...cleanNumbers(targetRates)},cohorts};
}

function read(file){return JSON.parse(fs.readFileSync(file,'utf8'))}
export function playerSupplement(baseRaw,updatedRaw,report){
  const seeds=[401,402,403,404,405,406,407,408];
  const base=joinRuns(baseRaw,seeds),candidate=joinRuns(updatedRaw,seeds);
  for(const [run,arm] of [[base,report.inputs.baseline],[candidate,report.inputs.updated]]){
    if(!run.playerOverlaySHA256||['engineSHA256','modelSHA256','seasonSHA256'].some(k=>run[k]!==arm[k]))
      throw Error('Player overlay study uses different build/fixture inputs');
  }
  const {overlayRecords,overlayRosterMatches}=baseRaw[0];
  if(!(overlayRosterMatches>0&&overlayRecords>=overlayRosterMatches)||
    [...baseRaw,...updatedRaw].some(r=>r.overlayRecords!==overlayRecords||r.overlayRosterMatches!==overlayRosterMatches))
    throw Error('Player overlay coverage differs between runs');
  return {playerOverlaySHA256:base.playerOverlaySHA256,overlayRecords,overlayRosterMatches,
    overlayReproduction:'python Tools/player-reference.py --overlay-only',
    method:'Fixed player season and recent statistics applied by roster ID to all 380 fixtures of each season. Assesses the player-attribute model; it is not a chronological forecast.',
    ...pairedScorelineCohort(base,candidate,seeds,report.realTargets)};
}
export function regulationSupplement(baseRaw,updatedRaw,baseline,updated){
  const seeds=[101,102];
  const select=raw=>joinRuns(raw.map(r=>({...r,seasons:r.seasons.filter(s=>seeds.includes(s.seedSet))})),seeds);
  const describe=(run,arm)=>{
    for(const k of ['engineSHA256','modelSHA256','seasonSHA256','playerOverlaySHA256'])
      if(run[k]!==arm[k])throw Error('Regulation probe uses different '+k);
    const totals=emptyRegulation();
    for(const s of run.seasons)addCounts(totals,s.regulation);
    const all=Object.fromEntries(Object.keys(totals.other).map(k=>[k,0]));
    for(const row of Object.values(totals))addCounts(all,row);
    if(all.seconds!==5400*380*seeds.length)throw Error('Incomplete regulation-time exposure');
    totals.all=all;
    return Object.fromEntries(Object.entries(totals).map(([key,s])=>[key,{...s,shotsPer90:ratesFor(5400*s.shots,s.seconds),
      dangerZoneShare:ratesFor(s.dangerZoneShots,s.shots),shotGoalsPerShot:ratesFor(s.shotGoals,s.shots),
      onTargetPerShot:ratesFor(s.onTarget,s.shots)}]));
  };
  return {seeds,fixturesPerArm:seeds.length*380,reference:'scoreline-reference.json / preShotState',
    method:'Both halves truncated at 2700 seconds; stoppage-time goals still affect the score carried into the next half. Attack-oriented Wyscout percent coordinates x >= 84.29 and y in [36.29,63.71].',
    baseline:describe(select(baseRaw),baseline),updated:describe(select(updatedRaw),updated)};
}
export function chaseSupplement(raw,report,reference){
  const seeds=[301,302],run=joinRuns(raw,seeds);
  if(!report.realPlayerValidation||run.playerOverlaySHA256!==report.realPlayerValidation.playerOverlaySHA256||
    ['engineSHA256','modelSHA256','seasonSHA256'].some(k=>run[k]!==report.inputs.updated[k]))
    throw Error('Chasing-team study requires the final build and matching player overlay');
  const totals=emptyChase();
  for(const s of run.seasons)addCounts(totals,s.twoOne);
  const simulated={'minutesAt2-1EitherVenue':rounded(totals.seconds/60)};
  for(const side of ['leading','trailing']){
    const s=totals[side];
    simulated[side]={...s,shotsPer90:ratesFor(5400*s.shots,totals.seconds),shotGoalsPerShot:ratesFor(s.shotGoals,s.shots)};
  }
  return {seeds,fixtures:seeds.length*380,method:'Development-only diagnosis under fixed real player inputs after parameter lock. Both halves capped at 45 minutes. Classify by who leads immediately before the event at precisely 2-1 or 1-2. Own goals credit the opponent. Rates are observational.',
    realSource:'scoreline-reference.json / twoOneGameState',real:reference.twoOneGameState,simulated};
}
function pretty(value){return JSON.stringify(value,null,2).replace(/\[\s+([-\d.,\s]+?)\s+\]/g,(_,m)=>'['+m.trim().replace(/\s+/g,'')+']')+'\n'}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const options=Object.fromEntries(process.argv.slice(2).map(a=>{
    const pair=/^--(baseline|candidate|regulation-baseline|player-baseline|player-candidate|chase|summary|seeds|output)=(.+)$/.exec(a);
    if(!pair)throw Error('Expected --baseline=FILES --candidate=FILES or --summary=FILES --seeds=SETS');
    return pair.slice(1);
  }));
  const load=files=>files.split(',').map(read);
  let report;
  if(options.summary){
    const seeds=options.seeds.split(',').map(Number);
    const runs=load(options.summary).map(r=>({...r,seasons:r.seasons.filter(s=>seeds.includes(s.seedSet))}));
    report=aggregate(joinRuns(runs,seeds).seasons);
  }else{
    const reference=read(fileURLToPath(new URL('../docs/serie-a-calibration-reference.json',import.meta.url)));
    const updated=load(options.candidate);
    report=compareScorelines(load(options.baseline),updated,reference);
    if(options['regulation-baseline'])
      report.regulationSupplement=regulationSupplement(load(options['regulation-baseline']),updated,report.inputs.baseline,report.inputs.updated);
    if(!!options['player-baseline']!==!!options['player-candidate'])throw Error('Both player study arms required');
    if(options['player-baseline'])
      report.realPlayerValidation=playerSupplement(load(options['player-baseline']),load(options['player-candidate']),report);
    if(options.chase){
      const real=read(fileURLToPath(new URL('../docs/scoreline-reference.json',import.meta.url)));
      report.twoOneDiagnosis=chaseSupplement(load(options.chase),report,real);
    }
  }
  if(options.output)fs.writeFileSync(options.output,pretty(report));
  else process.stdout.write(pretty(report));
}
