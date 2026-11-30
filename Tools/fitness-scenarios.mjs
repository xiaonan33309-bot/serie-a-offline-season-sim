// Combine the matched-seed season runs with controlled player-level experiments.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { summarize } from './compare-seasons.mjs';
import {runInThisContext} from 'node:vm';
import {gunzipSync} from 'node:zlib';

const root=new URL('../',import.meta.url);
const bytes=p=>fs.readFileSync(new URL(p,root));
const json=p=>JSON.parse(bytes(p));
const hash=data=>createHash('sha256').update(data).digest('hex');
const league=json('Touchline/Resources/season.json'),snap=json('.cache/fitness-input.json');
const dates=json('Tests/fixtures/fitness-birthdates.json');
const kick=snap.kickoff;
const archivedFitness=JSON.parse(gunzipSync(bytes('Tests/fixtures/traits-baseline.json.gz')));
runInThisContext(archivedFitness['engine.js']);
Engine.configure(JSON.parse(archivedFitness['model.json']));
const clubs=['INT','GEN'].map(id=>league.clubs.find(c=>c.id===id));
const teams=clubs.map(c=>league.players.filter(p=>p.club===c.id).map(p=>({
  ...p,...snap.players[p.id],birthDate:dates.data[p.qid],availability:'available',statsCovered:true,
})));
const thuram=teams[0].find(p=>p.id==='Q19903718'),esposito=teams[0].find(p=>p.id==='Q119237165');
// Cross-check the named example ages with the club's profiles even if a Wikidata batch lacks the row.
for(const [p,birth] of [[thuram,'1997-08-06'],[esposito,'2005-06-28']]){
  if(p.birthDate)assert.equal(p.birthDate,birth);
  p.birthDate=birth;
}
const starter=thuram.id,sub=esposito.id;
const shape='4-2-3-1',selection=Engine.lineup(teams[0].filter(p=>![starter,sub].includes(p.id)),shape);
selection[10]=starter;
function make(seed,changes={}){
  const people=[teams[0].map(p=>p.id===starter?{...p,...changes}:p),teams[1]];
  return Engine.make({clubs,players:people,
    f:{id:'fitness-study',home:'INT',away:'GEN',kickoff:kick,status:'scheduled'},
    now:kick-60,verified:true,seed,controlled:0,drafts:[{shape,ids:selection,bench:[sub]}]});
}
const rounded=x=>Number(x.toFixed(5));
function readPlayer(p){
  return {seconds:p.played,energy:Engine.matchFitness(p),priorLoad:rounded(p.fitness.startLoad),
    matchLoad:rounded(p.fitness.sustained),recentEffort:rounded(p.fitness.burst),ageResponse:rounded(p.fitness.ageResponse)};
}
function advanceUntil(s,check){
  while(!check()&&s.phase!=='final'&&s.phase!=='abandoned')Engine.advance(s,s.start+s.next);
}
const examples=teams[0].filter(p=>[starter,sub].includes(p.id)).map(p=>({id:p.id,name:p.en,
  appearances:p.recentAppearances,profile:Engine.fitnessProfile(p,kick,kick-60)}));
const observations=(hours,minutes)=>[{fixtureID:'prior',kickoff:kick-hours*3600,minutes}];
const prior=Object.fromEntries([['twoDaysFull',48,90],['threeDaysFull',72,90],['weekFull',168,90],
  ['twoDaysShort',48,20],['twoDaysUnused',48,0]].map(([label,h,m])=>[label,
    Engine.fitnessProfile({...thuram,recentAppearances:observations(h,m)},kick,kick-60)]));
assert.ok(prior.twoDaysFull.startLoad>prior.threeDaysFull.startLoad&&prior.threeDaysFull.startLoad>prior.weekFull.startLoad);
assert.ok(prior.twoDaysShort.startLoad<prior.twoDaysFull.startLoad);
assert.equal(prior.twoDaysUnused.startLoad,0);
const noEvidence=Engine.fitnessProfile({...thuram,recentAppearances:undefined},kick,kick-60);
assert.equal(noEvidence.estimatedReadiness,null);
const coveredBench=observations(48,0);
const partialBench=Engine.fitnessProfile({...thuram,recentAppearances:coveredBench,recentAppearanceFixtures:2},kick,kick-60);
const confirmedBench=Engine.fitnessProfile({...thuram,recentAppearances:coveredBench,recentAppearanceFixtures:1},kick,kick-60);
assert.equal(partialBench.estimatedReadiness,null);
assert.equal(confirmedBench.estimatedReadiness,100);
const match=make(0xfa710141),star=match.teams[0].squad[starter],bench=match.teams[0].squad[sub];
const trace={},record=phase=>{trace[phase]={starter:readPlayer(star),substitute:readPlayer(bench)}};
record('kickoff');
advanceUntil(match,()=>match.play>=900);record('quarterHour');
advanceUntil(match,()=>match.phase==='break');record('halfTime');
assert.equal(trace.halfTime.substitute.seconds,0);
assert.equal(trace.halfTime.substitute.energy,trace.kickoff.substitute.energy);
assert.ok(trace.halfTime.starter.energy<trace.kickoff.starter.energy);
assert.ok(match.teams[0].ids.includes(starter));
Engine.tactics(match,0,'sub',[{out:starter,in:sub}]);
advanceUntil(match,()=>match.half===2&&match.inHalf>=1800);record('secondHalf30');
Engine.advance(match,match.start+10800);record('fullTime');
assert.equal(match.phase,'final');
assert.equal(trace.fullTime.starter.seconds,trace.halfTime.starter.seconds);
assert.ok(trace.fullTime.substitute.seconds>0&&trace.fullTime.substitute.energy<trace.kickoff.substitute.energy);

// Isolate the player's response under one identical tracking interval committed by the engine.
// The controlled marker is the sole changed input. These fixed-speed probes are synthetic.
function fixedMovement(age,velocity){
  const s=make(0xfa710142,{birthDate:(2026-age)+'-01-01',recentAppearances:observations(168,90)});
  const p=s.teams[0].squad[starter],before=readPlayer(p);
  Engine.advance(s,s.start);
  const dt=s.next-s.elapsed;
  const marker=s.motion.to.find(m=>m.id===starter);
  marker.vx=velocity;marker.vy=0;
  Engine.advance(s,s.start+s.next);
  return {age,metresPerSecond:velocity,seconds:dt,before,after:readPlayer(p),
    committedLoad:rounded(p.fitness.sustained+p.fitness.burst)};
}
const movement=[fixedMovement(21,2),fixedMovement(35,2),fixedMovement(21,6.5),fixedMovement(35,6.5)];
assert.ok(movement.every(m=>m.before.energy===movement[0].before.energy&&m.seconds===movement[0].seconds));
assert.equal(movement[0].committedLoad,movement[1].committedLoad);
assert.ok(movement[3].committedLoad>movement[2].committedLoad&&movement[2].committedLoad>movement[0].committedLoad);

// Natural match trajectories can diverge after the first altered action. Keep the identities,
// formation and RNG seed paired, then report the resulting spread rather than forcing a score change.
const pairedGames=[];
for(const gameSeed of [0xfa710160,0xfa710161,0xfa710162,0xfa710163]){
  for(const restHours of [48,168])for(const ageYears of [21,35]){
    const s=make(gameSeed,{birthDate:(2026-ageYears)+'-01-01',recentAppearances:observations(restHours,90)});
    const actor=s.teams[0].squad[starter],entry=readPlayer(actor);
    let move=0,fast=0;
    while(s.phase!=='final'&&s.phase!=='abandoned'){
      const m=s.motion.to.find(p=>p.id===starter);
      if(m&&s.phase==='playing'&&!s.referee?.waiting&&s.teams[0].ids.includes(starter)){
        const dt=s.next-s.elapsed,speed=Math.hypot(m.vx||0,m.vy||0);
        move+=dt*speed;
        if(speed>=4.5)fast+=dt;
      }
      Engine.advance(s,s.start+s.next);
    }
    assert.equal(s.phase,'final');
    pairedGames.push({seed:gameSeed,restHours,ageYears,entry,final:readPlayer(actor),travelMetres:rounded(move),
      secondsAtLeast4_5mps:fast,shots:actor.stats.shots,goals:actor.stats.goals,score:s.score});
  }
}

const seeds=process.argv.slice(2).length?process.argv.slice(2).map(Number):[801,802,811,812,813,814,815,816,817,818];
assert.equal(new Set(seeds).size,seeds.length);
const arms={};
for(const arm of ['before','after']){
  const runs=seeds.map(seed=>json(`.cache/fitness-${arm}-${seed}.json`));
  for(const [i,r] of runs.entries()){
    assert.equal(r.arm,arm);assert.equal(r.row.seedSet,seeds[i]);
    for(const k of ['engine','model','season','snapshot','dates'])assert.equal(r[k],runs[0][k]);
    assert.equal(r.row.fixtures,380);
  }
  const {engine,model,season,snapshot,dates:birthdates}=runs[0];
  arms[arm]={engine,model,season,snapshot,birthdates,seasons:runs.map(r=>r.row),
    summary:summarize(runs.map(r=>r.row))};
}
for(const key of ['season','snapshot','birthdates'])assert.equal(arms.before[key],arms.after[key]);
assert.equal(arms.after.engine,hash(archivedFitness['engine.js']));
assert.equal(arms.after.model,hash(archivedFitness['model.json']));
function rates(rows){
  const {totals:t,rates:r}=summarize(rows);
  return {...r,nilPct:100*t.drawScoreCounts[0]/t.fixtures,twoPct:100*t.drawScoreCounts[2]/t.fixtures,
    shotsPerMatch:(t.shotsBySide[0]+t.shotsBySide[1])/t.fixtures};
}
const limits={totalGoalsPerGame:.20,homeGoalAdvantage:.12,homeWinPct:5,drawPct:5,awayWinPct:5,nilPct:2.5,twoPct:2.5};
function diagnostic(group){
  const select=arm=>rates(arm.seasons.filter(s=>group.includes(s.seedSet)));
  const before=select(arms.before),after=select(arms.after);
  const delta=Object.fromEntries(Object.keys(before).map(k=>[k,rounded(after[k]-before[k])]));
  const paired=group.map(seed=>{
    const one=arm=>rates([arm.seasons.find(r=>r.seedSet===seed)]);
    const b=one(arms.before),a=one(arms.after);
    return Object.fromEntries(Object.keys(limits).map(k=>[k,a[k]-b[k]]));
  });
  const n=paired.length,t={2:12.706205,8:2.364624,10:2.262157}[n];
  const pairedCI95=Object.fromEntries(Object.keys(limits).map(key=>{
    const avg=paired.reduce((sum,p)=>sum+p[key],0)/n;
    const sd=Math.sqrt(paired.reduce((sum,p)=>sum+(p[key]-avg)**2,0)/(n-1));
    const half=t*sd/Math.sqrt(n);
    return [key,[rounded(avg-half),rounded(avg+half)]];
  }));
  return {seeds:group,before,after,delta,pairedCI95,exceeds:Object.keys(limits).filter(k=>Math.abs(delta[k])>limits[k])};
}
assert.ok([801,802].every(seed=>seeds.includes(seed)));
const initial=diagnostic([801,802]),replicas=seeds.filter(k=>k!==801&&k!==802);
if(replicas.length)assert.deepEqual(replicas,[811,812,813,814,815,816,817,818]);
const report={seeds,provenance:{...snap.provenance,kickoffUTC:new Date(1000*kick).toISOString(),
  dateIDs:Object.keys(dates.data).length,dateSource:dates.source,birthPrecision:dates.method,
  namedPlayerSources:['https://www.inter.it/en/teams/first-team/player/marcus-thuram','https://www.inter.it/en/teams/first-team/player/francesco-pio-esposito']},
  namedExamples:examples,controlledPrematch:prior,unknownReadiness:noEvidence.estimatedReadiness,
  benchCoverage:{documentedMinutes:0,oneOfTwo:partialBench.estimatedReadiness,oneOfOne:confirmedBench.estimatedReadiness},
  halftimeSubstitution:{starter:thuram.en,substitute:esposito.en,score:match.score,trace},
  sameMotionAgeProbe:movement,pairedGames,seasons:arms,
  leagueDiagnostics:{limits,units:'Paired change per match for goals and home edge. Percentage points for scorelines and 1X2.',
    interpretation:'Two complete seasons screen for large movement. Eight further prespecified fresh seeds were additionally requested to check draw rate and home advantage even though the initial trigger did not fire. The post-check is reported separately. Intervals are matched-seed, two-sided Student t intervals computed across seasons. They exclude real-world sampling uncertainty and are not evidence of physiological accuracy.',initial,
    replication:replicas.length?diagnostic(replicas):null,pooled:diagnostic(seeds)}};
fs.writeFileSync(new URL('docs/player-fatigue-validation.json',root),JSON.stringify(report,null,2)+'\n');
console.log('Verified scenarios and '+seeds.length+' complete seasons per version.');
