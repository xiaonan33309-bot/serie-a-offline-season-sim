// Calibration card: one table that says whether the engine plays like real Serie A.
//
// Phase 1 of the self-trained match engine plan. Every candidate policy (the
// current CMA-ES policy, and later the learned network) is run on the same bundled
// fixtures and seeds, and each statistic is compared with a real reference and a
// tolerance. A candidate is published only when every row passes and it is not
// worse than the baseline on the forecast check.
//
//   node Tools/calibration-card.mjs [--matches=760] [--seed=7] [--out=FILE] [--baseline=FILE] [--net=FILE]
//
// --net plays decision version 5 with a learned policy exported by Tools/train-policy-net.py.
//
// References: football-data via datahub (PDDL, 2017/18-2025/26) and Wyscout Serie A
// 2017/18 (CC BY 4.0) from Tools/selfplay-targets.json, the pre-match forecasts of
// the dynamic ratings, and a few rates marked `estimate` that have no free
// per-match source yet (Opta-style tackles and interceptions, penalty conversion,
// direct free-kick goals, late goals); treat those rows as guides.
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';

const arg=(k,d)=>{const a=process.argv.find(s=>s.startsWith(`--${k}=`));return a?a.slice(k.length+3):d};
const MATCHES=+arg('matches',760),SEED=+arg('seed',7),OUT=arg('out',null),BASE=arg('baseline',null),NET=arg('net',null);
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
const model=read('model.json');if(NET)model.processModel.net=JSON.parse(fs.readFileSync(NET));
const history=read('ratings-history.json'),league=read('season.json');
const T=JSON.parse(fs.readFileSync(new URL('./selfplay-targets.json',import.meta.url)));
const fd=T.footballData,wy=T.wyscout;
const forecasts=Ratings.season({params:model.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const club=new Map(league.clubs.map(c=>[c.id,c]));
const roster=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'}))]));
Engine.configure(model);

const roles=['GK','DF','MF','FW'],counts=['passes','completed','crosses','longPasses','shots','onTarget','goals','fouls','offsides','headedShots','yellow','tackles','interceptions','recoveries'];
const sum=Object.fromEntries(counts.map(k=>[k,0])),goalsBy=Object.fromEntries(roles.map(r=>[r,0]));
const c={teams:0,matches:0,carries:0,corners:0,red:0,penShots:0,penGoals:0,fkGoals:0,openShots:0,boxShots:0,goals:0,late:0,expected:0,nil:0,twoTwo:0,home:0,draw:0,away:0,pHome:0,pDraw:0,pAway:0};
const sl={n:0,x:0,y:0,xx:0,xy:0};
const fixtures=Array.from({length:MATCHES},(_,i)=>i%league.fixtures.length);
const t0=Date.now();
for(const [n,i] of fixtures.entries()){
  const f=league.fixtures[i],fc=forecasts[f.id];
  const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],players:[roster.get(f.home),roster.get(f.away)],
    now:99900,verified:true,seed:Math.imul(n+1,0x9e3779b1)^Math.imul(SEED+1,0x85ebca6b),strength:fc});
  Engine.advance(g,110000);
  c.matches++;
  for(const e of g.events){
    if(e.kind==='corner')c.corners++;if(e.kind==='carry'||e.kind==='tackle')c.carries++;if(e.kind==='red')c.red++;
    if(e.shotOrigin==='penalty'){c.penShots++;if(e.kind==='goal')c.penGoals++}
    if(e.shotOrigin==='freeKick'&&e.kind==='goal')c.fkGoals++;
    if(e.shotZone&&e.shotOrigin!=='penalty'&&e.shotOrigin!=='freeKick'){c.openShots++;if(e.shotZone==='box')c.boxShots++}
    if((e.kind==='goal'||e.kind==='ownGoal')&&e.minute>75)c.late++;
  }
  for(const t of g.teams){c.teams++;for(const p of Object.values(t.squad)){
    for(const k of counts)sum[k]+=p.stats[k]||0;goalsBy[roles.includes(p.role)?p.role:'MF']+=p.stats.goals||0}}
  const [h,a]=g.score;c.goals+=h+a;c.expected+=fc.goals[0]+fc.goals[1];
  if(h+a===0)c.nil++;if(h===2&&a===2)c.twoTwo++;
  if(h>a)c.home++;else if(h===a)c.draw++;else c.away++;
  c.pHome+=fc.probs[0];c.pDraw+=fc.probs[1];c.pAway+=fc.probs[2];
  const x=fc.goals[0]-fc.goals[1],y=h-a;sl.n++;sl.x+=x;sl.y+=y;sl.xx+=x*x;sl.xy+=x*y;
}
const per=k=>sum[k]/c.teams,goalsN=Object.values(goalsBy).reduce((s,v)=>s+v,0)||1;
const slope=(sl.xy-sl.x*sl.y/sl.n)/(sl.xx-sl.x*sl.x/sl.n);
const sim={
  passes:per('passes'),passAccuracy:sum.completed/sum.passes,crosses:per('crosses'),longPasses:per('longPasses'),carries:c.carries/c.teams,
  shots:per('shots'),onTargetShare:sum.onTarget/sum.shots,boxShotShare:c.boxShots/Math.max(1,c.openShots),headedShots:per('headedShots'),
  tackles:per('tackles'),interceptions:per('interceptions'),recoveries:per('recoveries'),
  fouls:per('fouls'),yellow:per('yellow'),redPerMatch:c.red/c.matches,corners:c.corners/c.teams,penalties:c.penShots/c.teams,offsides:per('offsides'),
  goalShareDF:goalsBy.DF/goalsN,goalShareMF:goalsBy.MF/goalsN,goalShareFW:goalsBy.FW/goalsN,
  penaltyConversion:c.penGoals/Math.max(1,c.penShots),freeKickGoalsPerMatch:c.fkGoals/c.matches,lateGoalShare:c.late/Math.max(1,c.goals),
  goalsVsForecast:c.goals/c.expected,forecastSlope:slope,homeVsForecast:(c.home-c.pHome)/c.matches,drawVsForecast:(c.draw-c.pDraw)/c.matches,awayVsForecast:(c.away-c.pAway)/c.matches,
  nilNil:c.nil/c.matches,twoTwo:c.twoTwo/c.matches,
};
// [key, label, real, how to compare, tolerance, source]. rel: |sim/real-1| <= tol; abs: |sim-real| <= tol; range: tol=[lo,hi].
const rows=[
  ['passes','Passes per team',wy.perTeam.passes,'rel',.05,'wyscout'],
  ['passAccuracy','Pass completion',wy.passAccuracy,'abs',.01,'wyscout'],
  ['crosses','Crosses per team',wy.perTeam.crosses,'rel',.10,'wyscout'],
  ['longPasses','Long passes (>= 30 m) per team',wy.perTeam.longPasses,'rel',.10,'wyscout'],
  ['carries','Carries and take-ons per team',wy.perTeam.carries,'rel',.10,'wyscout'],
  ['shots','Shots per team',fd.perTeam.shots,'rel',.05,'football-data'],
  ['onTargetShare','Shots on target',fd.onTargetShare,'abs',.02,'football-data'],
  ['boxShotShare','Open-play shots from the box',wy.boxShotShare,'abs',.02,'wyscout'],
  ['headedShots','Headed shots per team',wy.perTeam.headedShots,'rel',.15,'wyscout'],
  ['tackles','Tackles per team',15,'rel',.15,'estimate'],
  ['interceptions','Interceptions per team',10,'rel',.25,'estimate'],
  ['fouls','Fouls per team',fd.perTeam.fouls,'rel',.10,'football-data'],
  ['yellow','Yellow cards per team',fd.perTeam.yellow,'rel',.10,'football-data'],
  ['redPerMatch','Red cards per match',2*fd.perTeam.red,'abs',.05,'football-data'],
  ['corners','Corners per team',fd.perTeam.corners,'rel',.10,'football-data'],
  ['penalties','Penalties per team',wy.perTeam.penalties,'rel',.25,'wyscout'],
  ['offsides','Offsides per team',wy.perTeam.offsides,'rel',.15,'wyscout'],
  ['goalShareDF','Goals scored by defenders',wy.positionShare.goals.DF,'abs',.03,'wyscout'],
  ['goalShareMF','Goals scored by midfielders',wy.positionShare.goals.MF,'abs',.03,'wyscout'],
  ['goalShareFW','Goals scored by forwards',wy.positionShare.goals.FW,'abs',.03,'wyscout'],
  ['penaltyConversion','Penalties scored',.77,'abs',.04,'estimate'],
  ['freeKickGoalsPerMatch','Direct free-kick goals per match',.04,'abs',.015,'estimate'],
  ['lateGoalShare','Goals after the 75th minute',.20,'abs',.03,'estimate'],
  ['nilNil','0-0 draws',fd.totalGoals[0],'abs',.015,'football-data'],
  ['goalsVsForecast','Goals / forecast goals',1,'abs',.03,'forecast'],
  ['forecastSlope','Goal difference vs forecast (slope)',1,'range',[.93,1.05],'forecast'],
  // 1X2 rates: about two standard errors at 760 matches (sd of a 43% rate is 1.8 points).
  ['homeVsForecast','Home wins minus forecast',0,'abs',.035,'forecast'],
  ['drawVsForecast','Draws minus forecast',0,'abs',.035,'forecast'],
  ['awayVsForecast','Away wins minus forecast',0,'abs',.035,'forecast'],
];
const baseline=BASE?JSON.parse(fs.readFileSync(BASE)).sim:null;
const card=rows.map(([key,label,real,how,tol,source])=>{
  const v=sim[key];const pass=how==='rel'?Math.abs(v/real-1)<=tol:how==='abs'?Math.abs(v-real)<=tol:v>=tol[0]&&v<=tol[1];
  return {key,label,real,sim:v,how,tol,source,pass,...(baseline?{baseline:baseline[key]}:{})};
});
const f=v=>Math.abs(v)>=10?v.toFixed(1):v.toFixed(3);
console.log(`| Statistic | Real | Simulated |${baseline?' Baseline |':''} Tolerance | Source | Pass |`);
console.log(`| --- | --- | --- |${baseline?' --- |':''} --- | --- | --- |`);
for(const r of card)console.log(`| ${r.label} | ${f(r.real)} | ${f(r.sim)} |${baseline?` ${r.baseline==null?'-':f(r.baseline)} |`:''} ${r.how==='range'?r.tol.join('–'):(r.how==='rel'?'±'+r.tol*100+'%':'±'+r.tol)} | ${r.source} | ${r.pass?'yes':'NO'} |`);
const failed=card.filter(r=>!r.pass);
console.log(`\n${c.matches} matches, seed ${SEED}, ${((Date.now()-t0)/1000).toFixed(0)} s. ${card.length-failed.length}/${card.length} pass; recoveries per team ${sim.recoveries.toFixed(1)} (no reference). ${failed.length?'Failing: '+failed.map(r=>r.key).join(', '):'All green.'}`);
if(OUT)fs.writeFileSync(OUT,JSON.stringify({matches:c.matches,seed:SEED,policy:model.processModel?.selfPlay?.version??null,sim,card},null,1)+'\n');
process.exitCode=failed.some(r=>r.source!=='estimate')?1:0;
