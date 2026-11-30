// Usage: bun Tools/check-trait-impact.mjs season before|after SEED
//        bun Tools/check-trait-impact.mjs evidence [SEEDS,COMMA,SEPARATED]
// Run python Tools/fitness-input.py once to prepare the pinned public player evidence.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {root,read,json,hash,write,input,positions,roster,teams,clubs,kickoff,now,inputHash,rates,rounded,cohort,engineSnapshot} from './player-season-cohort.mjs';
const files=engineSnapshot('Tests/fixtures/context-baseline.json.gz');
const {start,season,compare}=cohort('traits',{before:engineSnapshot('Tests/fixtures/traits-baseline.json.gz'),after:files});
function reports(){
  const all=roster.map(p=>[p,Engine.playerProfile(p).traits]);
  const eligible=all.filter(([,traits])=>traits.length);
  for(const [p,traits] of all){
    if((p.stats.minutes||0)<450)assert.equal(traits.length,0);
    const counts={shotVolume:'shots',passInvolvement:'completed'};
    for(const trait of traits){
      assert.ok(trait.kind in counts,p.en);
      assert.equal(trait.rate,p.stats[counts[trait.kind]]*90/p.stats.minutes);
      assert.equal(trait.referenceSource,'historical');
    }
  }
  const named=['Alessandro Bastoni','Marcus Thuram','Morten Frendrup'].map(name=>{
    const [p,traits]=all.find(([p])=>p.en===name);
    assert.ok(traits.length>0);
    return {name,id:p.id,club:p.club,role:p.role,stats:p.stats,traits,positionEvidence:p.positionEvidence.map(x=>x.en)};
  });
  const directionCounts={};
  for(const [,traits] of eligible)for(const t of traits){
    const counts=directionCounts[t.kind]??={high:0,typical:0,low:0};
    counts[t.direction]++;
  }
  return {roster:roster.length,matched:Object.keys(input.players).length,minutesAtLeast450:roster.filter(p=>p.stats.minutes>=450).length,
    playersWithRates:eligible.length,playersWithHighOrLow:eligible.filter(([,ts])=>ts.some(t=>t.direction!=='typical')).length,
    directionCounts,named};
}
const scenarios=[
  {kind:'longDistribution',field:'longPasses',role:'GK',slot:0,low:12,high:440},
  {kind:'dribbleFrequency',field:'dribbleAttempts',role:'FW',slot:10,low:3,high:164},
  {kind:'crossing',field:'crosses',role:'FW',slot:10,low:3,high:164},
];
function probes(){
  const ids=['INT','GEN'],squads=ids.map(teams),shape='4-3-3';
  const startIDs=Engine.lineup(squads[0],shape);
  const seeds=Array.from({length:64},(_,i)=>0x7a1000+i);
  const results=[];
  for(const spec of scenarios){
    const id=startIDs[spec.slot],base=squads[0].find(p=>p.id===id);
    assert.equal(base.role,spec.role);
    const variants={};
    let fixedSkills;
    for(const level of ['low','high']){
      const observed={minutes:2700,passes:1000,completed:800,[spec.field]:spec[level]};
      const target={...base,stats:observed,recent:{}};
      if(level==='low')fixedSkills=Engine.ability(target);
      else assert.deepEqual(Engine.ability(target),fixedSkills);
      const home=squads[0].map(p=>p.id===id?target:p);
      const trait=Engine.playerProfile(target).traits.find(t=>t.kind===spec.kind);
      assert.equal(trait.direction,level);
      const totals={attempts:0,minutes:0,passes:0,games:seeds.length},perSeed=[];
      for(const seed of seeds){
        const game=Engine.make({clubs:ids.map(clubs),players:[home,squads[1]],
          f:{id:'paired-traits',home:ids[0],away:ids[1],kickoff,status:'scheduled'},
          drafts:[{shape,ids:startIDs}],now,seed,controlled:0,verified:true});
        const p=game.teams[0].squad[id];
        assert.ok(game.teams[0].ids.includes(id));
        Engine.advance(game,now+10800);
        assert.equal(game.phase,'final');
        totals.attempts+=p.stats[spec.field];totals.minutes+=p.played/60;totals.passes+=p.stats.passes;
        perSeed.push(p.stats[spec.field]);
      }
      variants[level]={inputObserved:observed,trait,...totals,per90:rounded(90*totals.attempts/totals.minutes),
        per100Passes:rounded(100*totals.attempts/totals.passes),perSeed};
    }
    const diffs=seeds.map((_,i)=>variants.high.perSeed[i]-variants.low.perSeed[i]);
    const mean=diffs.reduce((a,b)=>a+b,0)/diffs.length;
    const se=Math.sqrt(diffs.reduce((sum,n)=>sum+(n-mean)**2,0)/((diffs.length-1)*diffs.length));
    results.push({kind:spec.kind,role:spec.role,slot:spec.slot,controlledPlayer:id,pairedSeeds:seeds,variants,
      pairedMeanCountDifference:rounded(mean),paired95:[rounded(mean-1.998*se),rounded(mean+1.998*se)],
      direction:{more:diffs.filter(n=>n>0).length,equal:diffs.filter(n=>n===0).length,fewer:diffs.filter(n=>n<0).length}});
  }
  return results;
}
function savedProbes() {
  const signature=hash([hash(files['engine.js']),hash(files['model.json']),inputHash,
    JSON.stringify(scenarios),probes.toString()].join(':'));
  const path='.cache/traits-controls.json';
  if(fs.existsSync(new URL(path,root))){
    const existing=json(path);
    if(existing.signature===signature)return existing.results;
  }
  const results=probes();
  write(path,{signature,results});
  return results;
}
function evidence(seeds){
  start('after');
  const first=compare([901,902]),all=compare(seeds);
  const secondSeeds=[911,912,913,914],finalSeeds=[921,922,923,924];
  const replication=secondSeeds.every(s=>seeds.includes(s))?compare(secondSeeds):null;
  const confirmation=finalSeeds.every(s=>seeds.includes(s))?compare(finalSeeds):null;
  if(first.exceeds.length)assert.ok(replication,'Replication is required');
  if(replication?.exceeds.length)assert.ok(confirmation,'Independent confirmation is required');
  const real=json('docs/serie-a-calibration-reference.json').totals.calibration;
  const realRow={...real,fixtures:real.matches,seedSet:'real',
    drawScoreCounts:['0-0','1-1','2-2','3+-3+'].map(k=>real.drawScoreCounts[k])};
  const realRates=rates([realRow],real.shots.home+real.shots.away);
  const result={provenance:{...input.provenance,cutoff:new Date(kickoff*1000).toISOString(),inputHash,
      positions:positions.source,positionsRetrievedUTC:positions.retrievedUTC,
      positionsAttached:roster.filter(p=>p.positionEvidence.length).length,
      sourceHashes:{...input.provenance.sourceHashes,positionBundle:hash(read('Touchline/Resources/player-positions.json')),
        season:hash(read('Touchline/Resources/season.json')),snapshot:hash(read('.cache/fitness-input.json'))}},
    publicProfiles:reports(),pairedBehaviour:savedProbes(),initialSeasons:first,replication,
    initialSix:replication?compare([901,902,...secondSeeds]):null,confirmation,allSeasons:all,
    realReference:{matches:real.matches,scope:'2021/22 to 2024/25 regular seasons',rates:realRates,
      file:'docs/serie-a-calibration-reference.json'}};
  write('docs/player-traits-validation.json',result);
  console.log(JSON.stringify({coverage:result.publicProfiles.playersWithRates,
    probes:result.pairedBehaviour.map(r=>[r.kind,r.variants.low.per90,r.variants.high.per90,r.direction]),
    rates:all.after.rates,delta:all.delta}));
}
const [cmd,a,b]=process.argv.slice(2);
if(cmd==='season')season(a,Number(b));
else if(cmd==='check')console.log(JSON.stringify(compare([901,902]).exceeds));
else if(cmd==='probe'){start('after');console.log(JSON.stringify({coverage:reports(),probes:savedProbes().map(r=>[r.kind,r.variants.low.per90,r.variants.high.per90,r.direction])}));}
else if(cmd==='evidence')evidence((a??'901,902').split(',').map(Number));
else throw Error('Expected season before|after SEED, check, probe or evidence [SEEDS]');
