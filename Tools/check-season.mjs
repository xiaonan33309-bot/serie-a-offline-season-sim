import fs from 'node:fs';
import '../Touchline/Resources/engine.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const seed=read('season'),model=read('model');Engine.configure(model);
const arg=process.argv[2]??'--seed-set=0';
if(!/^--seed-set=\d{1,6}$/.test(arg)||process.argv.length>3)throw Error('Use --seed-set=0 through --seed-set=999999');
const seedSet=Number(arg.split('=')[1]);
const total={home:0,away:0,ownGoals:0,shots:0,onTarget:0,passes:0,offsides:0,draw:0,noGoal:0,fouls:0,yellows:0,reds:0,substitutions:0,penalties:0,firstHalfBoardMinutes:0,secondHalfBoardMinutes:0};
for(const [i,fixture] of seed.fixtures.entries()){
  // Diagnostic only. Current real injuries and form require the user's licensed feed.
  const clubs=[fixture.home,fixture.away].map(id=>seed.clubs.find(c=>c.id===id));
  const players=clubs.map(c=>seed.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
  const matchSeed=Math.imul(i+1,0x9e3779b1)^Math.imul(seedSet,0x85ebca6b);
  const game=Engine.make({f:{...fixture,kickoff:100000,status:'scheduled'},clubs,players,verified:true,now:99900,seed:matchSeed});
  Engine.advance(game,110000);if(game.phase!=='final')throw Error(fixture.id);
  total.home+=game.score[0];total.away+=game.score[1];total.draw+=+(game.score[0]===game.score[1]);total.noGoal+=+(game.score[0]+game.score[1]===0);
  const boards=game.events.filter(e=>e.kind==='addedTime');
  if(boards.length!==2||boards[0].half!==1||boards[1].half!==2)throw Error('Missing added-time board: '+fixture.id);
  total.firstHalfBoardMinutes+=boards[0].minimum;total.secondHalfBoardMinutes+=boards[1].minimum;
  total.penalties+=game.events.filter(e=>e.kind==='penaltyAwarded').length;
  total.substitutions+=game.teams[0].subs+game.teams[1].subs;
  const report=Engine.report(game);
  const offsides=report.reduce((sum,p)=>sum+(p.stats.offsides||0),0);
  if(offsides!==game.events.filter(e=>e.kind==='offside').length)throw Error('Offside log mismatch: '+fixture.id);
  total.offsides+=offsides;
  for(const p of report){
    total.shots+=p.stats.shots;total.onTarget+=p.stats.onTarget;total.passes+=p.stats.passes;total.ownGoals+=p.stats.ownGoals;
    total.yellows+=p.stats.yellow;total.reds+=p.stats.red;total.fouls+=p.stats.fouls;
  }
}
const priorSeason=new URL('../.cache/training/it-2025-26.json',import.meta.url);
let historical=null;
if(fs.existsSync(priorSeason)){
  const fixtures=JSON.parse(fs.readFileSync(priorSeason)).matches;
  const scores=fixtures.map(f=>Array.isArray(f.score)?f.score:f.score?.ft);
  if(scores.length!==380||scores.some(s=>s?.length!==2||!s.every(Number.isInteger)))throw Error('Incomplete 2025/26 reference season');
  historical={season:'2025/26',fixtures:scores.length,goals:scores.reduce((sum,[h,a])=>sum+h+a,0),draws:scores.filter(([h,a])=>h===a).length};
}
const finishing={shotsOnTargetRate:total.onTarget/total.shots,goalsPerShotOnTarget:(total.home+total.away-total.ownGoals)/total.onTarget};
console.log(JSON.stringify({fixtures:seed.fixtures.length,seedSet,finishing,perFixture:Object.fromEntries(Object.entries(total).map(([k,v])=>[k,+(v/seed.fixtures.length).toFixed(3)])),totals:total,historical,shotValidation:model.actionValidation,teamValidation:model.teamValidation},null,2));

