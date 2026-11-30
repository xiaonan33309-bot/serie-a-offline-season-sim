// Reproduce a full-season cohort with the shipped engine. An earlier engine/model may be supplied for paired comparisons.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInThisContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { emptyScorelines, instrumentShots, recordScorelines } from './scoreline-metrics.mjs';
import { emptyRegulation, emptyChase, instrumentZone, recordRegulation } from './regulation-scorelines.mjs';

const resources=fileURLToPath(new URL('../Touchline/Resources/',import.meta.url));
const fields=['fixtures','homeWins','draws','awayWins','homeGoals','awayGoals'];
const defaultSeeds=[0,1,2,3,10,11,12,13];
const replicationSeeds=[20,21,22,23,24,25,26,27];

export function emptySeason(seedSet){
  return {seedSet,fixtures:0,homeWins:0,draws:0,awayWins:0,homeGoals:0,awayGoals:0,drawScoreCounts:[0,0,0,0]};
}
export function recordScore(totals,home,away){
  if(!Number.isInteger(home)||home<0||!Number.isInteger(away)||away<0)throw Error('Invalid full-time score');
  totals.fixtures++;
  totals.homeGoals+=home;
  totals.awayGoals+=away;
  if(home>away)totals.homeWins++;
  else if(away>home)totals.awayWins++;
  else{totals.draws++;totals.drawScoreCounts[Math.min(home,3)]++}
}
export function recordHalfTime(totals,game){
  const score=[0,0];
  for(const event of game.events){
    if(event.kind==='half'){
      if(score[0]===score[1]){
        const [home,away]=game.score;
        totals[home>away?0:home===away?1:2]++;
      }
      return;
    }
    if(event.kind==='goal')score[event.side]++;
    if(event.kind==='ownGoal')score[1-event.side]++;
  }
  throw Error('Missing half-time whistle');
}
function rates(row){
  return {homeWinPct:100*row.homeWins/row.fixtures,drawPct:100*row.draws/row.fixtures,
    awayWinPct:100*row.awayWins/row.fixtures,homeGoalsPerGame:row.homeGoals/row.fixtures,
    awayGoalsPerGame:row.awayGoals/row.fixtures,totalGoalsPerGame:(row.homeGoals+row.awayGoals)/row.fixtures,
    homeGoalAdvantage:(row.homeGoals-row.awayGoals)/row.fixtures};
}
const round=n=>Number(n.toFixed(5));
export function summarize(seasons){
  if(!seasons.length||new Set(seasons.map(s=>s.seedSet)).size!==seasons.length)throw Error('Missing or duplicate seed set');
  const totals=emptySeason(null);
  delete totals.seedSet;
  for(const s of seasons){
    if(!(s.fixtures>0)||s.homeWins+s.draws+s.awayWins!==s.fixtures||s.drawScoreCounts.reduce((a,b)=>a+b,0)!==s.draws)
      throw Error('Inconsistent season '+s.seedSet);
    for(const key of fields)totals[key]+=s[key];
    s.drawScoreCounts.forEach((n,i)=>{totals.drawScoreCounts[i]+=n});
  }
  if(seasons.every(s=>s.halfTimeDrawTo1X2)){
    totals.halfTimeDrawTo1X2=[0,0,0];
    for(const s of seasons)s.halfTimeDrawTo1X2.forEach((n,i)=>{totals.halfTimeDrawTo1X2[i]+=n});
  }
  if(seasons.every(s=>s.shotsBySide)){
    for(const field of ['shotsBySide','onTargetBySide','nonOwnGoalsBySide']){
      totals[field]=[0,0];
      for(const s of seasons)s[field].forEach((n,i)=>{totals[field][i]+=n});
    }
  }
  const pooled=rates(totals),seasonRates=seasons.map(rates),spread={};
  for(const key of Object.keys(pooled)){
    const values=seasonRates.map(s=>s[key]),mean=values.reduce((a,b)=>a+b)/values.length;
    const variance=values.reduce((sum,v)=>sum+(v-mean)**2,0)/Math.max(1,values.length-1);
    spread[key]={min:round(Math.min(...values)),max:round(Math.max(...values)),sampleSD:values.length>1?round(Math.sqrt(variance)):null};
    pooled[key]=round(pooled[key]);
  }
  return {totals,rates:pooled,seedSpread:spread};
}

function digest(data){return createHash('sha256').update(data).digest('hex')}
export function withPlayerOverlay(players,overlay){
  const records=new Map(Object.entries(overlay));
  for(const [id,record] of records){
    if(!record||typeof record!=='object'||Array.isArray(record)||!Object.keys(record).length||
      !Object.entries(record).every(([key,stats])=>(key==='stats'||key==='recent')&&stats&&
        typeof stats==='object'&&!Array.isArray(stats)&&Object.values(stats).every(Number.isFinite)))
      throw Error('Invalid stats/recent player overlay record '+id);
  }
  let matched=0;
  const updated=players.map(p=>{
    const data=records.get(String(p.id));
    if(!data)return p;
    matched++;
    return {...p,...data};
  });
  if(!matched)throw Error('Player overlay has no matching roster IDs');
  return {players:updated,matched,provided:records.size};
}
export function joinRuns(runs,expected=defaultSeeds){
  const {engineSHA256,modelSHA256,seasonSHA256}=runs[0],legacyBalance=!!runs[0].legacyBalance;
  const playerOverlaySHA256=runs[0].playerOverlaySHA256??null;
  for(const run of runs){
    if(run.engineSHA256!==engineSHA256||run.modelSHA256!==modelSHA256||run.seasonSHA256!==seasonSHA256||
      (run.playerOverlaySHA256??null)!==playerOverlaySHA256||!!run.legacyBalance!==legacyBalance)throw Error('Inputs changed between seeds');
  }
  const seasons=runs.flatMap(r=>r.seasons).sort((a,b)=>a.seedSet-b.seedSet);
  if(seasons.some(s=>s.fixtures!==380)||seasons.map(s=>s.seedSet).join(',')!==expected.join(','))throw Error('Comparison needs exactly the prespecified complete matched seasons per engine');
  return {engineSHA256,modelSHA256,seasonSHA256,playerOverlaySHA256,legacyBalance,seasons};
}
export function compare(baseline,candidate,extended=false){
  if(baseline.seasonSHA256!==candidate.seasonSHA256)throw Error('Fixture or roster snapshot differs between runs');
  if((baseline.playerOverlaySHA256??null)!==(candidate.playerOverlaySHA256??null))throw Error('Player overlay differs between runs');
  const groups=extended ? {
    originalValidation:defaultSeeds.slice(4),
    replication:replicationSeeds,
    allIndependent:[...defaultSeeds.slice(4),...replicationSeeds],
    combined:[...defaultSeeds,...replicationSeeds]
  } : {exploratory:defaultSeeds.slice(0,4),validation:defaultSeeds.slice(4),combined:defaultSeeds};
  const cohorts={};
  for(const [name,seeds] of Object.entries(groups)){
    const before=baseline.seasons.filter(s=>seeds.includes(s.seedSet)),after=candidate.seasons.filter(s=>seeds.includes(s.seedSet));
    const differences=after.map((s,i)=>{
      const old=rates(before[i]),current=rates(s);
      return Object.fromEntries(Object.entries(current).map(([k,v])=>[k,v-old[k]]));
    });
    const pairedChange={};
    for(const key of Object.keys(differences[0])){
      const values=differences.map(d=>d[key]),mean=values.reduce((a,b)=>a+b)/values.length;
      pairedChange[key]={mean:round(mean),min:round(Math.min(...values)),max:round(Math.max(...values)),
        sampleSD:round(Math.sqrt(values.reduce((a,v)=>a+(v-mean)**2,0)/(values.length-1)))};
    }
    cohorts[name]={seeds,baseline:summarize(before),candidate:summarize(after),pairedChange};
  }
  return {fixturesPerSeed:380,drawScoreBands:['0-0','1-1','2-2','3-3+'],baseline,candidate,cohorts};
}
async function main(){
  const options={engine:path.join(resources,'engine.js'),model:path.join(resources,'model.json'),seeds:defaultSeeds.join(','),output:null,baseline:null,candidate:null,previous:null,legacyBalance:false};
  for(const arg of process.argv.slice(2)){
    if(arg==='--scorelines'){options.scorelines=true;continue}
    if(arg==='--regulation'){options.regulation=true;continue}
    if(arg==='--legacy-balance'){options.legacyBalance=true;continue}
    const pair=/^--(engine|model|snapshot|player-overlay|seeds|output|baseline|candidate|previous)=(.+)$/.exec(arg);
    if(!pair)throw Error('Run with --engine=FILE --model=FILE --seeds=0,1,2 --output=FILE; compare with --baseline=FILES --candidate=FILES');
    options[pair[1]]=pair[2];
  }
  if(options.baseline||options.candidate||options.previous){
    if(!options.baseline||!options.candidate)throw Error('Both --baseline and --candidate are required');
    const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
    const previous=options.previous?read(options.previous):null;
    const expected=previous?[...defaultSeeds,...replicationSeeds]:defaultSeeds;
    const load=key=>{
      const runs=options[key].split(',').map(read);
      if(previous)runs.push(previous[key]);
      return joinRuns(runs,expected);
    };
    const json=JSON.stringify(compare(load('baseline'),load('candidate'),!!previous),null,2)+'\n';
    if(options.output)fs.writeFileSync(options.output,json);else process.stdout.write(json);
    return;
  }
  if(!/^\d{1,6}(,\d{1,6})*$/.test(options.seeds))throw Error('Invalid seed sets');
  const sets=options.seeds.split(',').map(Number);
  if(new Set(sets).size!==sets.length)throw Error('Duplicate seed sets');
  if(options.snapshot&&process.argv.slice(2).some(arg=>/^--(engine|model)=/.test(arg)))throw Error('Choose a snapshot or separate engine/model inputs');
  const snapshot=options.snapshot&&JSON.parse(gunzipSync(fs.readFileSync(options.snapshot)));
  const source=snapshot?Buffer.from(snapshot['engine.js']):fs.readFileSync(options.engine);
  const model=snapshot?Buffer.from(snapshot['model.json']):fs.readFileSync(options.model);
  const season=fs.readFileSync(path.join(resources,'season.json'));
  const league=JSON.parse(season),identities=new Set(league.fixtures.map(f=>f.id));
  if(identities.size!==380||league.fixtures.length!==380)throw Error('Expected 380 unique fixtures');
  let overlayInfo={};
  if(options['player-overlay']){
    const bytes=fs.readFileSync(options['player-overlay']);
    const {players,matched,provided}=withPlayerOverlay(league.players,JSON.parse(bytes));
    league.players=players;
    overlayInfo={playerOverlaySHA256:digest(bytes),overlayRosterMatches:matched,overlayRecords:provided};
  }
  if(options.scorelines||options.regulation||snapshot){
    let script=source.toString();
    if(options.scorelines)script=instrumentShots(script);
    if(options.regulation)script=instrumentZone(script);
    runInThisContext(script,{filename:options.snapshot||options.engine});
  }else await import(pathToFileURL(path.resolve(options.engine)).href);
  const engine=globalThis.Engine;
  const fitted=JSON.parse(model);
  if(options.legacyBalance)delete fitted.matchBalance;
  engine.configure(fitted);
  const clubByID=new Map(league.clubs.map(c=>[c.id,c]));
  const playersByID=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id)
    .map(p=>({...p,statsCovered:true,availability:'available'}))]));
  const inputs=league.fixtures.map(f=>({f:{...f,kickoff:100000,status:'scheduled'},
    clubs:[clubByID.get(f.home),clubByID.get(f.away)],players:[playersByID.get(f.home),playersByID.get(f.away)],
    now:99900,verified:true}));
  const seasons=[];
  for(const seedSet of sets){
    const row=emptySeason(seedSet);
    if(options.scorelines)row.scorelines=emptyScorelines();
    if(options.regulation){row.regulation=emptyRegulation();row.twoOne=emptyChase()}
    row.halfTimeDrawTo1X2=[0,0,0];
    row.shotsBySide=[0,0];row.onTargetBySide=[0,0];row.nonOwnGoalsBySide=[0,0];
    for(const [i,input] of inputs.entries()){
      const seed=Math.imul(i+1,0x9e3779b1)^Math.imul(seedSet,0x85ebca6b);
      const game=engine.make({...input,seed});
      engine.advance(game,110000);
      if(game.phase!=='final')throw Error('Missing full time '+input.f.id);
      recordScore(row,...game.score);
      if(options.scorelines)recordScorelines(row.scorelines,game);
      if(options.regulation)recordRegulation(row.regulation,game,row.twoOne);
      recordHalfTime(row.halfTimeDrawTo1X2,game);
      for(const [side,team] of game.teams.entries()){
        for(const p of Object.values(team.squad)){
          row.shotsBySide[side]+=p.stats.shots;
          row.onTargetBySide[side]+=p.stats.onTarget;
          row.nonOwnGoalsBySide[side]+=p.stats.goals;
        }
      }
    }
    seasons.push(row);
    const report={engineSHA256:digest(source),modelSHA256:digest(model),seasonSHA256:digest(season),...overlayInfo,legacyBalance:options.legacyBalance,seasons,summary:summarize(seasons)};
    if(options.output){
      // Publish complete sets as they finish; a reader cannot see a partially written JSON document.
      const tmp=options.output+'.tmp';
      fs.writeFileSync(tmp,JSON.stringify(report,null,2)+'\n');
      fs.renameSync(tmp,options.output);
    }
    const {scorelines,regulation,twoOne,...brief}=row;
    console.error('finished seed '+seedSet+': '+JSON.stringify(brief));
    if(!options.output && seasons.length===sets.length)console.log(JSON.stringify(report,null,2));
  }
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
