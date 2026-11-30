import assert from 'node:assert/strict';
import test from 'node:test';
import {emptySeason,recordScore,recordHalfTime,summarize,joinRuns,compare} from '../Tools/compare-seasons.mjs';

test('season diagnostics distinguish 1X2, team goals and each draw band',()=>{
  const a=emptySeason(1);
  for(const score of [[2,0],[0,1],[0,0],[1,1],[2,2],[5,5]])recordScore(a,...score);
  assert.deepEqual([a.homeWins,a.draws,a.awayWins,a.homeGoals,a.awayGoals],[1,4,1,10,9]);
  assert.deepEqual(a.drawScoreCounts,[1,1,1,1]);
  const {rates,seedSpread}=summarize([a]);
  assert.equal(rates.drawPct,66.66667);
  assert.equal(rates.homeGoalAdvantage,0.16667);
  assert.equal(seedSpread.drawPct.sampleSD,null);
  assert.throws(()=>recordScore(a,2,-1));
});

test('pooling preserves counts and seed-level spread is a sample standard deviation',()=>{
  const a=emptySeason(0),b=emptySeason(10);
  for(const score of [[1,0],[0,1]])recordScore(a,...score);
  for(const score of [[2,2],[0,0]])recordScore(b,...score);
  const {totals,rates,seedSpread}=summarize([a,b]);
  assert.deepEqual([totals.homeWins,totals.draws,totals.awayWins],[1,2,1]);
  assert.deepEqual([rates.homeWinPct,rates.drawPct,rates.awayWinPct],[25,50,25]);
  assert.deepEqual(seedSpread.drawPct,{min:0,max:100,sampleSD:70.71068});
  assert.throws(()=>summarize([a,a]),/duplicate/);
  assert.throws(()=>summarize([{...a,draws:1}]),/Inconsistent/);
});

test('half-time draws include an own goal for the opposing team and ignore later goals',()=>{
  const totals=[0,0,0],events=[{kind:'goal',side:0},{kind:'ownGoal',side:0},{kind:'half',side:-1},{kind:'goal',side:0}];
  recordHalfTime(totals,{events,score:[2,1]});
  recordHalfTime(totals,{events:events.slice(1),score:[2,2]});
  recordHalfTime(totals,{events:[{kind:'half'}],score:[1,2]});
  assert.deepEqual(totals,[1,0,1]);
  assert.throws(()=>recordHalfTime(totals,{events:[],score:[2,1]}),/half-time/);
});

test('the additional 8 seasons, independent 12 and complete 16 use disjoint seed lists and exact denominators',()=>{
  const original=[0,1,2,3,10,11,12,13],extra=[20,21,22,23,24,25,26,27],sets=[...original,...extra];
  const run=seeds=>({engineSHA256:'engine',modelSHA256:'model',seasonSHA256:'schedule',seasons:seeds.map(seed=>{
    const row=emptySeason(seed);
    for(let i=0;i<380;i++)recordScore(row,seed<4?1:0,0);
    return row;
  })});
  const both=joinRuns([run(extra),run(original)],sets);
  const {cohorts}=compare(both,both,true);
  assert.deepEqual(Object.values(cohorts).map(c=>c.candidate.totals.fixtures),[1520,3040,4560,6080]);
  assert.equal(cohorts.allIndependent.candidate.rates.drawPct,100);
  assert.equal(cohorts.combined.candidate.rates.drawPct,75);
  assert.equal(cohorts.replication.pairedChange.drawPct.mean,0);
  assert.throws(()=>joinRuns([run(original),run([...extra.slice(0,7),20])],sets),/prespecified/);
  assert.throws(()=>joinRuns([run(original),{...run(extra),engineSHA256:'different'}],sets),/Inputs changed/);
});
