// Shared paired-season harness: preserve fixture order, player inputs and random streams.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {runInThisContext} from 'node:vm';
import {gunzipSync} from 'node:zlib';
import {emptySeason,recordScore,summarize} from './compare-seasons.mjs';

const root=new URL('../',import.meta.url),read=path=>fs.readFileSync(new URL(path,root));
const json=path=>JSON.parse(read(path)),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
function write(path,data){fs.writeFileSync(new URL(path,root),JSON.stringify(data,null,2)+'\n')}
const league=json('Touchline/Resources/season.json'),input=json('.cache/fitness-input.json');
const births=json('Touchline/Resources/player-birthdates.json'),positions=json('Touchline/Resources/player-positions.json');
const roster=league.players.map(p=>({...p,...input.players[p.id],birthDate:births[p.qid],
  positionEvidence:(positions.byPlayer[p.qid]??[]).map(q=>positions.catalog[q]),
  availability:'available',statsCovered:true}));
// All research observations come from the same league report archive. They do not carry provider IDs.
assert.ok(roster.every(p=>p.providerID==null));
const teams=id=>roster.filter(p=>p.club===id),clubs=id=>league.clubs.find(c=>c.id===id);
const kickoff=input.kickoff,now=kickoff-60;
const inputHash=hash(JSON.stringify(roster));
const metricNames=['homeWinPct','drawPct','awayWinPct','totalGoalsPerGame','homeGoalAdvantage'];
const rounded=x=>+x.toFixed(5);
function rates(rows,reportedShots){
  const {rates:r,totals:t}=summarize(rows);
  const shots=reportedShots??t.shotsBySide.reduce((a,b)=>a+b);
  return {...Object.fromEntries(metricNames.map(k=>[k,r[k]])),shotsPerGame:rounded(shots/t.fixtures),
    nilPct:rounded(100*t.drawScoreCounts[0]/t.fixtures),twoPct:rounded(100*t.drawScoreCounts[2]/t.fixtures)};
}
export {root,read,json,hash,write,league,input,positions,roster,teams,clubs,kickoff,now,inputHash,rates,rounded};
export function engineSnapshot(path){return JSON.parse(gunzipSync(read(path)))}
export function liveEngine(){return Object.fromEntries(['engine.js','model.json'].map(n=>[n,read('Touchline/Resources/'+n)]))}
export function cohort(prefix,sourcesByArm){
  function start(arm){
    const sources=sourcesByArm[arm];
    runInThisContext(sources['engine.js'].toString());
    globalThis.Engine.configure(JSON.parse(sources['model.json']));
    return {engine:hash(sources['engine.js']),model:hash(sources['model.json'])};
  }
  const filename=(arm,seed)=>'.cache/'+prefix+'-'+arm+'-'+seed+'.json';
  function season(arm,seed){
    assert.ok(['before','after'].includes(arm)&&Number.isInteger(seed)&&seed>0);
    const code=start(arm),all=new Map(league.clubs.map(c=>[c.id,teams(c.id)])),row=emptySeason(seed);
    row.shotsBySide=[0,0];row.onTargetBySide=[0,0];row.nonOwnGoalsBySide=[0,0];
    assert.equal(new Set(league.fixtures.map(f=>f.id)).size,380);
    for(const [i,f] of league.fixtures.entries()){
      const ids=[f.home,f.away];
      const game=Engine.make({f:{...f,kickoff,status:'scheduled'},clubs:ids.map(clubs),
        players:ids.map(id=>all.get(id)),now,verified:true,seed:Math.imul(i+1,0x9e3779b1)^Math.imul(seed,0x85ebca6b)});
      Engine.advance(game,now+10800);
      assert.equal(game.phase,'final',f.id);
      recordScore(row,...game.score);
      for(const [side,t] of game.teams.entries())for(const p of Object.values(t.squad)){
        row.shotsBySide[side]+=p.stats.shots;
        row.onTargetBySide[side]+=p.stats.onTarget;
        row.nonOwnGoalsBySide[side]+=p.stats.goals;
      }
    }
    assert.equal(row.fixtures,380);
    write(filename(arm,seed),{arm,seed,...code,inputHash,row});
    console.log(arm,seed,summarize([row]).rates);
  }
  function compare(seeds){
    const packages={};
    for(const arm of ['before','after']){
      const source=sourcesByArm[arm];
      const runs=seeds.map(seed=>json(filename(arm,seed)));
      for(const [i,r] of runs.entries()){
        assert.equal(r.seed,seeds[i]);assert.equal(r.arm,arm);assert.equal(r.inputHash,inputHash);
        assert.equal(r.engine,hash(source['engine.js']));assert.equal(r.model,hash(source['model.json']));
      }
      packages[arm]={engine:runs[0].engine,model:runs[0].model,rowBySeed:runs.map(r=>r.row),rates:rates(runs.map(r=>r.row))};
    }
    const {before,after}=packages,delta=Object.fromEntries(Object.keys(before.rates).map(k=>[k,rounded(after.rates[k]-before.rates[k])]));
    const limits={homeWinPct:4,drawPct:4,awayWinPct:4,totalGoalsPerGame:.15,homeGoalAdvantage:.10,nilPct:2,twoPct:2};
    return {seeds,...packages,delta,limits,exceeds:Object.keys(limits).filter(k=>Math.abs(delta[k])>limits[k])};
  }
  return {start,season,compare};
}
