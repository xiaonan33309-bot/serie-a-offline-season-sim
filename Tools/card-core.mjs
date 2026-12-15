// Shared by Tools/calibration-card.mjs (the report) and Tools/card-train.mjs (the
// trainer): plays fixtures with a model and compares the result with real Serie A.
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
import {replay,addByClub,clubCorrelations,addEdge,edgeSlopes,realEdge} from './replay-core.mjs';
import {matches as seasonMatches,matchInput as seasonInput,res as seasonRes,poisson1X2} from './season-replay-core.mjs';
// This season's played fixtures replayed with their real elevens (Tools/season-replay-core.mjs):
// with CARD_SEASON=S, slot n < number of matches also replays match n, S times.
// Rounds up to CARD_SEASON_SPLIT train; later rounds are held out for validation and acceptance.
const seasonRuns=+(process.env.CARD_SEASON||0),seasonSplit=+(process.env.CARD_SEASON_SPLIT||10);
const seasonCache=new Map();
export const seasonTarget={ll:+(process.env.CARD_SEASON_TARGET||.8),tol:+(process.env.CARD_SEASON_TOL||.02)};
// Real matches replayed with their own players and styles (Tools/replay-core.mjs): every
// second slot also replays one of the 380 Serie A 2017/18 matches. CARD_REPLAY=0 turns it off.
const withReplay=process.env.CARD_REPLAY!=='0';
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
export const baseModel=read('model.json');
const history=read('ratings-history.json'),league=read('season.json');
const T=JSON.parse(fs.readFileSync(new URL('./selfplay-targets.json',import.meta.url)));
const SPT=JSON.parse(fs.readFileSync(new URL('./set-piece-targets.json',import.meta.url))).fiveLeagues;
const DT=JSON.parse(fs.readFileSync(new URL('./defence-targets.json',import.meta.url))).serieA;
// Real share of ball wins by a role in a range of zones (0-1: own 40 m, 3-4: beyond 60 m).
const realWin=(role,zs)=>zs.reduce((t,z)=>t+DT[role][z]*DT.zoneShare[z],0)/zs.reduce((t,z)=>t+DT.zoneShare[z],0);
const fd=T.footballData,wy=T.wyscout;
const forecasts=Ratings.season({params:baseModel.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const club=new Map(league.clubs.map(c=>[c.id,c]));
// Players carry the published ratings, as in the app (LeagueStore attaches them by player id).
// CARD_RATINGS=0 plays without them (every player at the default ability).
const playerRatings=process.env.CARD_RATINGS==='0'?{}:read('player-ratings.json').players;
const roster=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',...(playerRatings[p.id]?{ratings:playerRatings[p.id]}:{})}))]));
export const fixtureCount=league.fixtures.length;
// One current-season fixture as card play() sets it up (for tools that vary the input).
export function fixtureInput(n,SEED){
  const f=league.fixtures[n%league.fixtures.length];
  return {f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],players:[roster.get(f.home),roster.get(f.away)],
    now:99900,verified:true,seed:Math.imul(n+1,0x9e3779b1)^Math.imul(SEED+1,0x85ebca6b),strength:forecasts[f.id]};
}
// Held out: the fixtures of this season already played for real, compared on the same fixtures.
const played=league.fixtures.filter(f=>f.status==='final'&&Array.isArray(f.score));
const heldout={n:played.length,goals:played.reduce((t,f)=>t+f.score[0]+f.score[1],0)/played.length,
  home:played.filter(f=>f.score[0]>f.score[1]).length/played.length,draw:played.filter(f=>f.score[0]===f.score[1]).length/played.length};
// Season and player level (real): spread of final points in Serie A 2017/18-2025/26 (football-data,
// sd 18.5, 17.6-20.2 by season); the top scorer's share of his team's goals (.271) and scorers per
// team (13.4) in Wyscout Serie A 2017/18.
const seasonReal={pointsSD:18.46,topScorerShare:.271,scorersPerTeam:13.4};

// Plays match slots (numbers; slot n is fixture n mod season length) and returns raw sums,
// so runs split across workers can be added up with merge() before summarise().
export function play(model,slots,SEED,{seasonRuns:runs=seasonRuns}={}){
  Engine.configure(model);
  const sum=Object.fromEntries(counts.map(k=>[k,0])),goalsBy=Object.fromEntries(roles.map(r=>[r,0])),crossBy=Object.fromEntries(roles.map(r=>[r,0]));
  const c={teams:0,matches:0,carries:0,corners:0,red:0,penShots:0,penGoals:0,fkGoals:0,openShots:0,boxShots:0,goals:0,late:0,expected:0,nil:0,p00:0,twoTwo:0,home:0,draw:0,away:0,pHome:0,pDraw:0,pAway:0};
  const sl={n:0,x:0,y:0,xx:0,xy:0};
  const wins={deep:{DF:0,MF:0,FW:0,GK:0},high:{DF:0,MF:0,FW:0,GK:0}},clear={DF:0,all:0},cs={corners:0,shots:0,headers:0,goals:0};
  // Per season (slot / season length): points by club and goals by player, summed over workers.
  const season={points:{},scorers:{},games:{}},ho={n:0,goals:0,home:0,draw:0},rp={},re={},rs={},ss={};
  for(const n of slots){
    if(runs&&n<seasonMatches.length){
      const m=seasonMatches[n];
      if(!seasonCache.has(m.id))seasonCache.set(m.id,seasonInput(m,baseModel.ratingModel.params));
      const {f,clubs:cl,players,drafts,strength}=seasonCache.get(m.id),S=ss[m.id]={n:0,h:0,a:0,ph:0,pa:0};
      for(let k=0;k<runs;k++){
        const g=Engine.make({f,clubs:cl,players,drafts,now:99900,verified:true,seed:Math.imul(n+1,0x9e3779b1)^Math.imul(SEED*64+k+1,0x85ebca6b),strength});
        Engine.advance(g,110000);
        S.n++;S.h+=g.score[0];S.a+=g.score[1];S.ph+=g.strengthPlan?.goals?.[0]??0;S.pa+=g.strengthPlan?.goals?.[1]??0;
      }
    }
    if(withReplay&&n%2===0){const {m,st,scorers}=replay(Math.floor(n/2)%380,SEED);addByClub(rp,m,st);addEdge(re,m,st);
      [m.home,m.away].forEach((x,k)=>{const S=rs[x.club]??={};for(const [id,v] of Object.entries(scorers[k]))S[id]=(S[id]||0)+v})}
    const f=league.fixtures[n%league.fixtures.length],fc=forecasts[f.id];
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
    // What follows a corner: a shot by the attacking side within 10 s, and with what.
    for(let k=0;k<g.events.length;k++){const e=g.events[k];if(e.kind!=='corner')continue;cs.corners++;
      for(let j=k+1;j<g.events.length&&g.events[j].time-e.time<=10;j++){const x=g.events[j];
        if(x.shotZone&&x.side===e.side){cs.shots++;if(x.shotBody==='head')cs.headers++;if(x.kind==='goal')cs.goals++;break}}}
    // Who wins the ball back, and where (defending side's own metres from goal).
    const roleOf=id=>g.teams[0].squad[id]?.role??g.teams[1].squad[id]?.role;
    for(const e of g.events)if(e.ownX!=null&&(e.kind==='tackle'||e.kind==='intercept')&&e.move!=='recovery'){
      const band=e.ownX<40?'deep':e.ownX>=60?'high':null,r=roleOf(e.a);if(band&&r in wins[band])wins[band][r]++}
    for(const t of g.teams){c.teams++;for(const p of Object.values(t.squad)){
      for(const k of counts)sum[k]+=p.stats[k]||0;clear.all+=p.stats.clearances||0;if(p.role==='DF')clear.DF+=p.stats.clearances||0;goalsBy[roles.includes(p.role)?p.role:'MF']+=p.stats.goals||0;crossBy[roles.includes(p.role)?p.role:'MF']+=p.stats.crosses||0}}
    const [h,a]=g.score;c.goals+=h+a;c.expected+=fc.goals[0]+fc.goals[1];c.homeGoals=(c.homeGoals||0)+h;c.homeExpected=(c.homeExpected||0)+fc.goals[0];
    // Seasons are slot blocks 0-379, 380-759, ...: only complete blocks count for the points spread.
    const sn='s'+Math.floor(n/league.fixtures.length),P=season.points[sn]??={};season.games[sn]=(season.games[sn]||0)+1;
    P[f.home]=(P[f.home]||0)+(h>a?3:h===a?1:0);P[f.away]=(P[f.away]||0)+(a>h?3:h===a?1:0);
    for(const t of g.teams){const S=season.scorers[sn+':'+t.club]??={};for(const [id,p] of Object.entries(t.squad))if(p.stats.goals)S[id]=(S[id]||0)+p.stats.goals}
    if(f.status==='final'&&Array.isArray(f.score)){ho.n++;ho.goals+=h+a;if(h>a)ho.home++;else if(h===a)ho.draw++}
    if(h+a===0)c.nil++;c.p00+=Math.exp(-(fc.goals[0]+fc.goals[1]));if(h===2&&a===2)c.twoTwo++;
    if(h>a)c.home++;else if(h===a)c.draw++;else c.away++;
    c.pHome+=fc.probs[0];c.pDraw+=fc.probs[1];c.pAway+=fc.probs[2];
    const x=fc.goals[0]-fc.goals[1],y=h-a;sl.n++;sl.x+=x;sl.y+=y;sl.xx+=x*x;sl.xy+=x*y;
  }
  return {sum,goalsBy,crossBy,c,sl,wins,clear,cs,season,ho,rp,re,rs,ss};
}
export function merge(parts){
  const add=(a,b)=>{for(const k in b)a[k]=typeof b[k]==='number'?(a[k]||0)+b[k]:add(a[k]||{},b[k]);return a};
  return parts.reduce((a,p)=>add(a,structuredClone(p)),{});
}
const roles=['GK','DF','MF','FW'],counts=['passes','completed','crosses','longPasses','shots','onTarget','goals','fouls','offsides','headedShots','yellow','tackles','interceptions','recoveries'];
export function summarise({sum,goalsBy,crossBy={},c,sl,wins,clear,cs,season={points:{},scorers:{},games:{}},ho={n:0},rp={},re={},rs={},ss={}}){
  const rc=clubCorrelations(rp),replayed=Object.keys(rp).length>2,es=edgeSlopes(re);
  // Only complete seasons count for the points spread.
  const tables=Object.entries(season.points).filter(([k])=>season.games?.[k]===league.fixtures.length).map(([,P])=>Object.values(P));
  const sd=v=>{const m=v.reduce((a,b)=>a+b,0)/v.length;return Math.sqrt(v.reduce((a,b)=>a+(b-m)**2,0)/v.length)};
  // Scorer spread: from the replayed real season when there is one (real lineups, so real rotation;
  // the card's own fixtures always start the best eleven), otherwise from the card's seasons.
  const replayScorers=Object.values(rs).map(S=>Object.values(S)).filter(v=>v.length);
  const teams=replayScorers.length>=20?replayScorers:Object.values(season.scorers).map(S=>Object.values(S)).filter(v=>v.length);
  const share=(b,r)=>wins[b][r]/Math.max(1,Object.values(wins[b]).reduce((x,y)=>x+y,0));
  const per=k=>sum[k]/c.teams,goalsN=Object.values(goalsBy).reduce((s,v)=>s+v,0)||1;
  const slope=(sl.xy-sl.x*sl.y/sl.n)/(sl.xx-sl.x*sl.x/sl.n);
  // This season, real elevens: 1X2 log loss from each match's mean simulated goals, train and held-out rounds.
  const seasonPart=test=>{const ms=seasonMatches.filter(m=>ss[m.id]?.n&&(m.round>seasonSplit)===test);
    if(!ms.length)return {ll:NaN,goals:NaN};
    // Each side's mean simulated goals, shrunk towards its own plan (expected goals after line-up and
    // availability effects) times the season-wide sim/plan ratio: k = 3 pseudo-runs of the plan.
    const all=Object.values(ss),rh=all.reduce((t,S)=>t+S.h,0)/all.reduce((t,S)=>t+S.ph,0),ra=all.reduce((t,S)=>t+S.a,0)/all.reduce((t,S)=>t+S.pa,0),K=3;
    const ll=ms.reduce((t,m)=>{const S=ss[m.id];return t-Math.log(poisson1X2((S.h+K*rh*S.ph/S.n)/(S.n+K),(S.a+K*ra*S.pa/S.n)/(S.n+K))[seasonRes(m.score)])},0)/ms.length;
    const goals=ms.reduce((t,m)=>t+(ss[m.id].h+ss[m.id].a)/ss[m.id].n,0)/ms.reduce((t,m)=>t+m.score[0]+m.score[1],0);
    return {ll,goals}};
  const sTrain=seasonPart(false),sTest=seasonPart(true);
  const sim={
    seasonLL:sTrain.ll,seasonGoals:sTrain.goals,seasonLLTest:sTest.ll,seasonGoalsTest:sTest.goals,
    passes:per('passes'),passAccuracy:sum.completed/sum.passes,crosses:per('crosses'),longPasses:per('longPasses'),carries:c.carries/c.teams,
    shots:per('shots'),onTargetShare:sum.onTarget/sum.shots,boxShotShare:c.boxShots/Math.max(1,c.openShots),headedShots:per('headedShots'),
    tackles:per('tackles'),interceptions:per('interceptions'),recoveries:per('recoveries'),
    fouls:per('fouls'),yellow:per('yellow'),redPerMatch:c.red/c.matches,corners:c.corners/c.teams,penalties:c.penShots/c.teams,offsides:per('offsides'),
    ...Object.fromEntries(['DF','MF','FW'].map(r=>['crossShare'+r,(crossBy[r]||0)/Math.max(1,Object.values(crossBy).reduce((a,b)=>a+b,0))])),
    goalShareDF:goalsBy.DF/goalsN,goalShareMF:goalsBy.MF/goalsN,goalShareFW:goalsBy.FW/goalsN,
    penaltyConversion:c.penGoals/Math.max(1,c.penShots),freeKickGoalsPerMatch:c.fkGoals/c.matches,lateGoalShare:c.late/Math.max(1,c.goals),
    goalsVsForecast:c.goals/c.expected,forecastSlope:slope,homeVsForecast:(c.home-c.pHome)/c.matches,drawVsForecast:(c.draw-c.pDraw)/c.matches,awayVsForecast:(c.away-c.pAway)/c.matches,
    nilNil:c.p00?c.nil/c.p00:c.nil/c.matches,twoTwo:c.twoTwo/c.matches,
    winDFdeep:share('deep','DF'),winMFdeep:share('deep','MF'),winFWhigh:share('high','FW'),winMFhigh:share('high','MF'),clearDF:clear.DF/Math.max(1,clear.all),
    pointsSD:tables.length?tables.reduce((t,v)=>t+sd(v),0)/tables.length:NaN,
    topScorerShare:teams.reduce((t,v)=>t+Math.max(...v)/v.reduce((a,b)=>a+b,0),0)/Math.max(1,teams.length),
    scorersPerTeam:teams.reduce((t,v)=>t+v.length,0)/Math.max(1,teams.length),
    heldoutGoals:ho.n?ho.goals/ho.n:NaN,heldoutHome:ho.n?ho.home/ho.n:NaN,heldoutDraw:ho.n?ho.draw/ho.n:NaN,
    ...Object.fromEntries(Object.entries(rc).map(([k,v])=>['replayR_'+k,v])),
    ...Object.fromEntries(Object.entries(es).map(([k,v])=>['edge_'+k,v])),
    cornerShot:cs.shots/Math.max(1,cs.corners),cornerHeader:cs.headers/Math.max(1,cs.shots),cornerGoal:cs.goals/Math.max(1,cs.corners),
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
    // Wyscout Serie A 2017/18: who delivers the crosses (fullbacks and midfielders three in four).
    ['crossShareDF','Crosses by defenders',.339,'abs',.05,'wyscout'],['crossShareMF','Crosses by midfielders',.408,'abs',.05,'wyscout'],['crossShareFW','Crosses by forwards',.253,'abs',.05,'wyscout'],
    ['goalShareDF','Goals scored by defenders',wy.positionShare.goals.DF,'abs',.03,'wyscout'],
    ['goalShareMF','Goals scored by midfielders',wy.positionShare.goals.MF,'abs',.03,'wyscout'],
    ['goalShareFW','Goals scored by forwards',wy.positionShare.goals.FW,'abs',.03,'wyscout'],
    ['penaltyConversion','Penalties scored',.77,'abs',.04,'estimate'],
    ['freeKickGoalsPerMatch','Direct free-kick goals per match',SPT.freeKick.goalsPerMatch,'abs',.025,'wyscout'],
    ['cornerShot','Corners followed by a shot within 10 s',SPT.corner.shotPerCorner,'abs',.04,'wyscout'],
    ['cornerHeader','Headers among those shots',SPT.corner.headerShare,'abs',.08,'wyscout'],
    ['cornerGoal','Goals per corner',SPT.corner.goalPerCorner,'abs',.01,'wyscout'],
    ['lateGoalShare','Goals after the 75th minute',.20,'abs',.03,'estimate'],
    // 0-0 draws against the rate the forecast implies (sum of exp(-expected goals)): real Serie A
    // 2018-26 has 210 against 207.9 implied (1.01, bootstrap se .07), so the row does not depend
    // on this season's goal level (the historical .070 share came with 2.72 goals a match).
    ['nilNil','0-0 draws / forecast Poisson rate',1.01,'abs',.2,'football-data'],
    ['winDFdeep','Ball wins in own 40 m by defenders',realWin('DF',[0,1]),'abs',.06,'wyscout'],
    ['winMFdeep','Ball wins in own 40 m by midfielders',realWin('MF',[0,1]),'abs',.06,'wyscout'],
    ['winMFhigh','Ball wins beyond 60 m by midfielders',realWin('MF',[3,4]),'abs',.06,'wyscout'],
    ['winFWhigh','Ball wins beyond 60 m by forwards',realWin('FW',[3,4]),'abs',.06,'wyscout'],
    // Wyscout Serie A 2017/18: 68.5% of clearances (event 7, sub-event 71) are by defenders.
    ['clearDF','Clearances by defenders',.685,'abs',.08,'wyscout'],
    // Season and player level: needs whole seasons (760 slots = two).
    ['pointsSD','Spread of final points (sd)',seasonReal.pointsSD,'rel',.10,'football-data'],
    ['topScorerShare','Top scorer share of team goals',seasonReal.topScorerShare,'abs',.04,'wyscout'],
    ['scorersPerTeam','Different scorers per team and season',seasonReal.scorersPerTeam,'rel',.12,'wyscout'],
    // Held out: this season's fixtures already played, against their real results (report only).
    ['heldoutGoals',`Goals per match, ${heldout.n} played fixtures`,heldout.goals,'rel',.10,'heldout'],
    ['heldoutHome',`Home wins, ${heldout.n} played fixtures`,heldout.home,'abs',.08,'heldout'],
    ['heldoutDraw',`Draws, ${heldout.n} played fixtures`,heldout.draw,'abs',.08,'heldout'],
    // Real matches replayed with their own players and styles: how well each club's
    // simulated season matches its real one (correlation across the 20 clubs, 1 = perfect).
    ...(replayed?[['goals','Goals'],['shots','Shots'],['passes','Passes'],['possession','Possession'],['crosses','Crosses'],['corners','Corners'],['fouls','Fouls']]
      .map(([k,l])=>['replayR_'+k,`Replay 2017/18: ${l} by club (r)`,1,'abs',.35,'replay']):[]),
    // The stronger side controls the game: change per unit of forecast edge (log expected-goals
    // ratio) in the replayed matches, against the same slope in the real ones (about 3 se).
    ...(replayed?[['possession','Possession',.015],['tilt','Share of final-third passes',.02],['shots','Shots',.7],['crosses','Crosses',1.1],['corners','Corners',.4],['fouls','Fouls',.5]]
      .map(([k,l,tol])=>['edge_'+k,`Replay 2017/18: ${l} per unit of forecast edge`,realEdge[k],'abs',tol,'replay']):[]),
    // This season replayed with the real elevens (CARD_SEASON runs per match): 1X2 log loss of the
    // Poisson probabilities from the mean simulated goals (lower is better; the target is a level
    // no model reaches, so the row keeps pulling) and goals against the real ones.
    ...(Object.keys(ss).length?[['seasonLL',`This season, real elevens: 1X2 log loss (rounds 1-${seasonSplit})`,seasonTarget.ll,'abs',seasonTarget.tol,'season'],
      ['seasonGoals',`This season, real elevens: goals / real (rounds 1-${seasonSplit})`,1,'abs',.06,'season'],
      ['seasonLLTest',`This season, real elevens: 1X2 log loss (rounds ${seasonSplit+1}+, held out)`,seasonTarget.ll,'abs',seasonTarget.tol,'season'],
      ['seasonGoalsTest',`This season, real elevens: goals / real (rounds ${seasonSplit+1}+, held out)`,1,'abs',.10,'season']]:[]),
    ['goalsVsForecast','Goals / forecast goals',1,'abs',.03,'forecast'],
    ['forecastSlope','Goal difference vs forecast (slope)',1,'range',[.93,1.05],'forecast'],
    // 1X2 rates: about two standard errors at 760 matches (sd of a 43% rate is 1.8 points).
    ['homeVsForecast','Home wins minus forecast',0,'abs',.035,'forecast'],
    ['drawVsForecast','Draws minus forecast',0,'abs',.035,'forecast'],
    ['awayVsForecast','Away wins minus forecast',0,'abs',.035,'forecast'],
  ];
    return {sim,rows};
  }
// Each row against its tolerance; dev is the miss in tolerances (|dev| <= 1 passes).
export function score(sim,rows){
  return rows.map(([key,label,real,how,tol,source])=>{
    const v=sim[key];
    const dev=how==='rel'?(v/real-1)/tol:how==='abs'?(v-real)/tol:v<tol[0]?(v-tol[0])/((tol[1]-tol[0])/2):v>tol[1]?(v-tol[1])/((tol[1]-tol[0])/2):0;
    const pass=how==='range'?v>=tol[0]&&v<=tol[1]:Math.abs(dev)<=1;
    return {key,label,real,sim:v,how,tol,source,pass,dev};
  });
}
