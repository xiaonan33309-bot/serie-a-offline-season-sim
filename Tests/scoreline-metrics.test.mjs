import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileFunction} from 'node:vm';
import test from 'node:test';
import {emptyScorelines,instrumentShots,recordScorelines} from '../Tools/scoreline-metrics.mjs';
import {aggregate,playerSupplement} from '../Tools/compare-scorelines.mjs';
import {wilson} from '../Tools/compare-chase-seasons.mjs';
import {joinRuns,withPlayerOverlay} from '../Tools/compare-seasons.mjs';
import {emptyRegulation,emptyChase,recordRegulation,instrumentZone} from '../Tools/regulation-scorelines.mjs';

test('pooled Wilson limits include the observed extremes and reject impossible counts',()=>{
  assert.deepEqual(wilson(0,100),[0,3.69935]);
  assert.deepEqual(wilson(100,100),[96.30065,100]);
  assert.deepEqual(wilson(50,100),[40.38315,59.61685]);
  assert.throws(()=>wilson(101,100),/binomial/);
});

test('the optional player overlay only accepts stats and recent and its fingerprint is part of the cohort',()=>{
  const players=[{id:'a',stats:{shots:2}},{id:'b',stats:{}}];
  const result=withPlayerOverlay(players,{a:{stats:{shots:4},recent:{minutes:90}},new:{recent:{}}});
  assert.deepEqual(result,{matched:1,provided:2,players:[{id:'a',stats:{shots:4},recent:{minutes:90}},players[1]]});
  assert.equal(players[0].stats.shots,2);
  assert.throws(()=>withPlayerOverlay(players,{a:{club:'replace'}}),/Invalid/);
  assert.throws(()=>withPlayerOverlay(players,{a:{stats:{shots:'invalid'}}}),/Invalid/);
  const run={engineSHA256:'e',modelSHA256:'m',seasonSHA256:'s',seasons:[{seedSet:101,fixtures:380}]};
  assert.throws(()=>joinRuns([run,{...run,playerOverlaySHA256:'new'}],[101,102]),/Inputs changed/);
  const arm={...run,overlayRecords:2,overlayRosterMatches:2,playerOverlaySHA256:'same',
    seasons:[401,402,403,404,405,406,407,408].map(seedSet=>({seedSet,fixtures:380}))};
  const report={inputs:{baseline:run,updated:run},realTargets:{}};
  assert.throws(()=>playerSupplement([arm],[{...arm,playerOverlaySHA256:'different'}],report),/Different player overlays/);
  assert.throws(()=>playerSupplement([arm],[{...arm,engineSHA256:'another'}],report),/different build/);
});
test('regulation excludes boundary shots but carries their goals into the next half',()=>{
  const event=(kind,time,side=-1)=>({kind,time,side});
  const out=emptyRegulation();
  recordRegulation(out,{score:[1,1],studyZones:[1,0,1],
    events:[event('miss',500,0),event('goal',2700,0),event('half',2800),event('second',2800),
      event('goal',2820,1),event('full',5600)]});
  assert.equal(out['0-0'].seconds,2700);
  assert.equal(out['0-0'].shots,1);
  assert.equal(out['0-0'].shotGoals,0);
  assert.equal(out.oneGoalMargin.seconds,20);
  assert.equal(out.oneGoalMargin.dangerZoneShots,1);
  assert.equal(out['1-1'].seconds,2680);
});
test('a trailing-team shot and an equalising own goal are attributed before either score changes',()=>{
  const event=(kind,time,side=-1)=>({kind,time,side});
  const chase=emptyChase();
  recordRegulation(emptyRegulation(),{score:[2,2],studyZones:[1,1,0,1],
    events:[event('goal',100,0),event('goal',200,1),event('goal',300,0),event('half',2800),
      event('second',2800),event('save',2850,1),event('ownGoal',2900,0),event('full',5600)]},chase);
  assert.equal(chase.seconds,2500);
  assert.deepEqual(chase.leading,{shots:0,shotGoals:0,allGoals:0});
  assert.deepEqual(chase.trailing,{shots:1,shotGoals:0,allGoals:1});
});

test('state time, second-half transitions, shot probability and own goal credit use the pre-event score',()=>{
  const make=(kind,time,side=-1)=>({kind,time,side});
  const game={score:[2,2],studyShots:[[0,.2],[1,.1],[0,.6],[1,.3],[1,.15]],
    events:[make('goal',100,0),make('ownGoal',200,0),make('half',2700),make('miss',2750,1),
      make('goal',2800,0),make('goal',3200,1),make('save',4100,1),make('full',5700)]};
  const out=emptyScorelines();recordScorelines(out,game);
  assert.deepEqual(out.preShotState['0-0'].shots,[1,0]);
  assert.equal(out.preShotState['0-0'].seconds,100);
  assert.equal(out.preShotState['1-1'].seconds,2600);
  assert.equal(out.preShotState['2-2'].seconds,2500);
  assert.deepEqual(out.fullTime['2-2'].goals,[2,2]);
  assert.deepEqual(out.fullTime['2-2'].shotGoals,[2,1]);
  assert.deepEqual(out.fullTime['2-2'].shots,[2,3]);
  assert.deepEqual(out.fullTime['2-2'].onTarget,[2,2]);
  assert.deepEqual(out.fullTime['2-2'].xG,[.8,.55]);
  assert.deepEqual(out.secondHalfAfter['1-1'].shots,[1,3]);
  assert.equal(out.secondHalfAfter['1-1'].ft22,1);
  assert.throws(()=>recordScorelines(emptyScorelines(),{...game,studyShots:[]}),/mismatch/);
  assert.throws(()=>recordScorelines(emptyScorelines(),{...game,score:[1,2]}),/event history/);
  const row={seedSet:17,fixtures:1,homeWins:0,draws:1,awayWins:0,homeGoals:2,awayGoals:2,
    drawScoreCounts:[0,0,1,0],scorelines:out,shotsBySide:[2,3],onTargetBySide:[2,2],nonOwnGoalsBySide:[2,1]};
  assert.equal(aggregate([row]).rates.shotConversion,.6);
  assert.throws(()=>aggregate([{...row,shotsBySide:[3,2]}]),/disagree/);
});

test('observing every shot preserves the complete shipped match state and RNG',()=>{
  const source=name=>readFileSync(new URL('../Touchline/Resources/'+name,import.meta.url),'utf8');
  const league=JSON.parse(source('season.json')),model=JSON.parse(source('model.json')),engine=source('engine.js');
  const f={...league.fixtures[0],kickoff:100000,status:'scheduled'};
  const clubs=[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id));
  const players=clubs.map(c=>league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
  const play=src=>{
    const scope={};compileFunction(src,['globalThis'])(scope);scope.Engine.configure(model);
    const s=scope.Engine.make({f,clubs,players,seed:42839,now:99900,verified:true});
    scope.Engine.advance(s,110000);
    return s;
  };
  const ordinary=play(engine),probed=play(instrumentZone(instrumentShots(engine)));
  assert.equal(probed.phase,'final');
  assert.ok(probed.studyShots.length>0);
  recordScorelines(emptyScorelines(),probed);
  recordRegulation(emptyRegulation(),probed);
  delete probed.studyShots;
  delete probed.studyZones;
  assert.deepEqual(probed,ordinary);
});
