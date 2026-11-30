// Prepare the public player inputs with python Tools/fitness-input.py.
import assert from 'node:assert/strict';
import {read,json,hash,write,input,teams,clubs,kickoff,now,inputHash,rates,rounded,cohort,engineSnapshot,liveEngine} from './player-season-cohort.mjs';

const sources={before:engineSnapshot('Tests/fixtures/context-baseline.json.gz'),after:liveEngine()};
const {start,season,compare}=cohort('context',sources);
const initial=[1001,1002,1003,1004],replication=[1011,1012,1013,1014,1015,1016];
const probeBatches=[0,1,2,3],perBatch=16;
const shot=e=>['goal','save','miss'].includes(e.kind);
const clone=obj=>JSON.parse(JSON.stringify(obj));
const controlClubs=['INT','GEN'];
const controlInput={f:{id:'context-sensitivity',home:'INT',away:'GEN',kickoff,status:'scheduled'},
  now,verified:true,clubs:controlClubs.map(clubs),players:controlClubs.map(teams)};
function finish(game){
  Engine.advance(game,game.start+10800);
  assert.equal(game.phase,'final');
  return game;
}
function totals(game){
  return game.teams.map((team,index)=>({
    goals:game.score[index],
    shots:game.events.filter(e=>shot(e)&&e.side===index&&e.shotOrigin!=='penalty').length,
    xg:Object.values(team.squad).reduce((total,p)=>total+(p.stats.simXG||0),0)
  }));
}
function remaining(game,before,side){
  const end=totals(game);
  return Object.fromEntries(['goals','shots','xg'].flatMap(key=>[[key+'For',end[side][key]-before[side][key]],
    [key+'Against',end[1-side][key]-before[1-side][key]]]));
}
function checkpoint(s,minute){
  const half=minute<=45?1:2,seconds=(minute-(half===1?0:45))*60;
  while((s.half<half||s.inHalf<seconds||s.pendingCard||s.referee.waiting)&&s.phase!=='final'){
    Engine.advance(s,s.start+s.next);
  }
  assert.equal(s.half,half);assert.equal(s.phase,'playing');
  return clone(s);
}
function dismiss(state,side,neutral){
  const game=clone(state),team=game.teams[side];
  const player=team.ids.find(id=>id&&team.squad[id].role==='MF'&&id!==game.owner);
  assert.ok(player);
  if(neutral)Object.assign(game.matchContext.manpower,{oneMore:1,oneFewer:1});
  game.pendingCard={side,player,caution:false,dismissal:'straight'};
  finish(game);
  assert.equal(team.squad[player].stats.red,1);
  assert.ok(!team.ids.includes(player));
  return game;
}
function shotSequences(game){
  const bins={};
  let shots=0,heads=0,headGoals=0,fromCross=0,xg=0;
  for(const [index,e] of game.events.entries()){
    if(!shot(e))continue;
    assert.ok(['foot','head'].includes(e.shotBody));
    assert.ok(['pass','long','cross','carry','loose','penalty'].includes(e.shotOrigin));
    const preceding=game.events[index-1];
    if(['pass','cross','long'].includes(e.shotOrigin)){
      assert.equal(preceding?.kind,'pass');assert.equal(preceding.side,e.side);
      assert.equal(preceding.b,e.a);assert.equal(preceding.half,e.half);
      assert.equal(preceding.move??'pass',e.shotOrigin);
    }
    if(e.shotOrigin==='carry'){
      assert.equal(preceding?.kind,'carry');assert.equal(preceding.side,e.side);
      assert.equal(preceding.a,e.a);assert.equal(preceding.half,e.half);
    }
    assert.ok(e.expectedGoals>0&&e.expectedGoals<1);xg+=e.expectedGoals;
    const row=bins[e.shotOrigin]??={shots:0,headers:0,goals:0};
    row.shots++;shots++;
    if(e.shotBody==='head'){row.headers++;heads++;if(e.kind==='goal')headGoals++}
    if(e.shotOrigin==='cross')fromCross++;
    if(e.shotOrigin==='penalty')assert.equal(e.shotBody,'foot');
    if(e.kind==='goal')row.goals++;
  }
  const players=Engine.report(game),sum=key=>players.reduce((a,p)=>a+(p.stats[key]||0),0);
  assert.equal(sum('shots'),shots);assert.equal(sum('headedShots'),heads);
  assert.equal(sum('headedGoals'),headGoals);assert.equal(sum('shotsAfterCross'),fromCross);
  assert.ok(Math.abs(sum('simXG')-xg)<1e-8);
  return bins;
}
function runProbes(batch){
  assert.ok(probeBatches.includes(batch));
  const signature=start('after'),rows=[];
  for(let i=0;i<perBatch;i++){
    const seed=0x7c0000+batch*perBatch+i;
    const base=Engine.make({...controlInput,seed});
    assert.deepEqual(base.matchContext.shotRates,[1,1]);
    const early=checkpoint(base,20),late=checkpoint(base,75);
    finish(base);
    const red=[];
    // Use the same eligible seeds for both minutes. The initial eleven on either
    // side must still be represented by eleven active players at the late checkpoint.
    if(late.teams.every(t=>t.ids.filter(Boolean).length===11)){
      for(const [minute,state] of [[20,early],[75,late]]){
        const before=totals(state);
        const untouched=finish(clone(state));
        assert.deepEqual(untouched.score,base.score);
        for(const side of [0,1]){
          red.push({minute,side,elapsedPlaySeconds:state.play,
            eleven:remaining(untouched,before,side),
            tenGeometryOnly:remaining(dismiss(state,side,true),before,side),
            tenWithManpower:remaining(dismiss(state,side,false),before,side)});
        }
      }
    }
    const form={};
    for(const [label,attack] of [['low',-.08],['high',.08]]){
      const game=Engine.make({...controlInput,seed,teamForm:[{games:5,attack,defence:0},{games:5,attack:0,defence:0}]});
      assert.equal(rounded(game.matchContext.shotRates[0]),rounded(Math.exp(attack)));
      assert.equal(game.matchContext.shotRates[1],1);
      form[label]=totals(finish(game))[0];
    }
    rows.push({seed,red,form:{...form,neutral:totals(base)[0]},shotOrigins:shotSequences(base)});
  }
  write('.cache/context-probe-'+batch+'.json',{batch,...signature,inputHash,rows});
}
function average(rows){
  assert.ok(rows.length);
  return Object.fromEntries(Object.keys(rows[0]).map(key=>[key,rounded(rows.reduce((n,r)=>n+r[key],0)/rows.length)]));
}
function reportProbes(){
  const signature=start('after');
  const rows=probeBatches.flatMap(batch=>{
    const pack=json('.cache/context-probe-'+batch+'.json');
    assert.equal(pack.engine,signature.engine);assert.equal(pack.model,signature.model);assert.equal(pack.inputHash,inputHash);
    assert.equal(pack.batch,batch);
    return pack.rows;
  });
  assert.equal(new Set(rows.map(r=>r.seed)).size,perBatch*probeBatches.length);
  const red=rows.flatMap(r=>r.red);
  const dismissals=[20,75].map(minute=>{
    const matches=red.filter(r=>r.minute===minute);
    assert.equal(matches.filter(r=>r.side===0).length,matches.filter(r=>r.side===1).length);
    return {minute,pairedScenarios:matches.length,
      ...Object.fromEntries(['eleven','tenGeometryOnly','tenWithManpower'].map(k=>[k,average(matches.map(r=>r[k]))])),
      pairedShotDifferenceBySeed:rows.filter(r=>r.red.length).map(r=>{
        const both=r.red.filter(caseRow=>caseRow.minute===minute);
        const difference=(key)=>rounded(both.reduce((total,x)=>total+x.tenWithManpower[key]-x.tenGeometryOnly[key],0)/2);
        return {seed:r.seed,shotsFor:difference('shotsFor'),shotsAgainst:difference('shotsAgainst')};
      })};
  });
  const shotOrigins={};
  for(const r of rows)for(const [key,stats] of Object.entries(r.shotOrigins)){
    const b=shotOrigins[key]??={shots:0,headers:0,goals:0};
    for(const field of Object.keys(b))b[field]+=stats[field];
  }
  // The same home shot-rate signal can come from the away team's defence.
  const seed=rows[0].seed;
  const defenceCase=Engine.make({...controlInput,seed,teamForm:[{games:5,attack:0,defence:0},{games:5,attack:0,defence:.08}]});
  assert.deepEqual(defenceCase.matchContext.shotRates,[Math.exp(.08),1]);
  const outcomeHome=totals(finish(defenceCase))[0];
  assert.deepEqual(outcomeHome,rows[0].form.high);
  return {controlClubs,seeds:rows.map(r=>r.seed),eligibleForForcedDismissals:rows.filter(r=>r.red.length).length,dismissals,
    syntheticPrematchAttack:Object.fromEntries(['low','neutral','high'].map(k=>[k,average(rows.map(r=>r.form[k]))])),
    equivalentAwayDefence:{seed,defence:.08,outcomeHome},
    shotOrigins};
}
function stage(seeds){
  const result=compare(seeds),critical={4:3.182,6:2.571,10:2.262}[seeds.length];
  const intervals={};
  for(const key of Object.keys(result.limits)){
    const differences=result.after.rowBySeed.map((row,i)=>rates([row])[key]-rates([result.before.rowBySeed[i]])[key]);
    const mean=differences.reduce((a,b)=>a+b)/seeds.length;
    const se=Math.sqrt(differences.reduce((sum,n)=>sum+(n-mean)**2,0)/(seeds.length*(seeds.length-1)));
    intervals[key]=[rounded(mean-critical*se),rounded(mean+critical*se)];
  }
  return {...result,pairedDelta95:intervals};
}
const [command,arm,...seeds]=process.argv.slice(2);
if(command==='season'){
  assert.ok(seeds.length>0);
  for(const value of seeds)season(arm,Number(value));
}else if(command==='probe')runProbes(Number(arm));
else if(command==='summary'){
  const result=reportProbes();
  console.log(JSON.stringify({...result,seeds:result.seeds.length,
    dismissals:result.dismissals.map(({pairedShotDifferenceBySeed,...r})=>r)}));
}
else if(command==='evidence'){
  const real=json('docs/serie-a-calibration-reference.json').totals.calibration;
  const row={...real,seedSet:0,fixtures:real.matches,drawScoreCounts:['0-0','1-1','2-2','3+-3+'].map(k=>real.drawScoreCounts[k])};
  const reference=rates([row],real.shots.home+real.shots.away);
  write('docs/match-context-validation.json',{source:input.provenance,kickoffUTC:new Date(kickoff*1000).toISOString(),inputHash,
    files:Object.fromEntries(['Touchline/Resources/season.json','Touchline/Resources/player-positions.json','.cache/fitness-input.json']
      .map(file=>[file,hash(read(file))])),
    initial:stage(initial),replication:stage(replication),pooled:stage([...initial,...replication]),reference,
    controlExperiments:reportProbes()});
}else throw Error('Usage: season before|after SEED [SEED ...], probe BATCH (0–3), or evidence');
