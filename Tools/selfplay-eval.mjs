// Play bundled fixtures with a candidate set of engine decision parameters and
// summarise what happened, for Tools/self-train.mjs. Each fixture keeps its
// dynamic-rating forecast, so the trainer can also check that the engine still
// reproduces the pre-match expected goals.
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
const baseModel=read('model.json'),history=read('ratings-history.json'),league=read('season.json');
const forecasts=Ratings.season({params:baseModel.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const club=new Map(league.clubs.map(c=>[c.id,c]));
// Players carry the published ratings, as in the app.
const playerRatings=JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/player-ratings.json',import.meta.url))).players;
const roster=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',...(playerRatings[p.id]?{ratings:playerRatings[p.id]}:{})}))]));
export const slope=({n,x,y,xx,xy})=>(xy-x*y/n)/(xx-x*x/n);
export const strengthKeys=['shotResponse','finishResponse','finishScale'];
export const fixtureCount=league.fixtures.length;
const roles=['GK','DF','MF','FW'];
const counts=['passes','completed','crosses','longPasses','shots','onTarget','goals','fouls','offsides','headedShots','yellow','tackles','interceptions'];

// engine: values merged over model.processModel.engine. fixtures: indices. seed: integer.
export function evaluate(engine,fixtures,seed){
  const model=structuredClone(baseModel);
  // Strength-response parameters (how pre-match expected goals become chances) live
  // in model.strengthResponse; the rest are match-process parameters.
  const strength=Object.fromEntries(strengthKeys.filter(k=>k in engine).map(k=>[k,engine[k]]));
  // Keys starting with tt_ are play-type tactics (model.playTypes.tactics), e.g. tt_parry.
  Object.assign(model.processModel.engine,Object.fromEntries(Object.entries(engine).filter(([k])=>!strengthKeys.includes(k)&&!k.startsWith('tt_'))));
  if(model.playTypes)Object.assign(model.playTypes.tactics,Object.fromEntries(Object.entries(engine).filter(([k])=>k.startsWith('tt_')).map(([k,v])=>[k.slice(3),v])));
  Object.assign(model.strengthResponse,strength);
  Engine.configure(model);
  const sum=Object.fromEntries(counts.map(k=>[k,0]));
  const share={shots:{},goals:{},passes:{},regains:{}};for(const k in share)for(const r of roles)share[k][r]=0;
  let corners=0,freeKickShots=0,openShots=0,boxShots=0,teams=0,matches=0,carries=0,red=0,penalties=0,expected=0,goals=0;
  const total=new Array(7).fill(0),margin=new Array(4).fill(0),pairs=[];
  for(const i of fixtures){
    const f=league.fixtures[i],fc=forecasts[f.id];
    const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],players:[roster.get(f.home),roster.get(f.away)],
      now:99900,verified:true,seed:Math.imul(i+1,0x9e3779b1)^Math.imul(seed+1,0x85ebca6b),strength:fc});
    Engine.advance(g,110000);
    matches++;
    for(const e of g.events){if(e.kind==='corner')corners++;if(e.shotOrigin==='freeKick')freeKickShots++;if(e.shotZone&&e.shotOrigin!=='penalty'&&e.shotOrigin!=='freeKick'){openShots++;if(e.shotZone==='box')boxShots++}if(e.kind==='carry'||e.kind==='tackle')carries++;if(e.kind==='red')red++;if(e.kind==='penaltyAwarded')penalties++}
    for(const t of g.teams){teams++;for(const p of Object.values(t.squad)){
      const st=p.stats;for(const k of counts)sum[k]+=st[k]||0;
      const r=roles.includes(p.role)?p.role:'MF';
      share.shots[r]+=st.shots||0;share.goals[r]+=st.goals||0;share.passes[r]+=st.passes||0;
      share.regains[r]+=(st.interceptions||0)+(st.clearances||0)+(st.claims||0)+(st.tackles||0);
    }}
    const [h,a]=g.score;goals+=h+a;expected+=fc.goals[0]+fc.goals[1];
    total[Math.min(6,h+a)]++;margin[Math.min(3,Math.abs(h-a))]++;
    pairs.push([fc.goals[0]-fc.goals[1],h-a]);
  }
  const out={matches};
  for(const k of counts)out[k]=sum[k]/teams;
  out.carries=carries/teams;out.corners=corners/teams;out.freeKickShots=freeKickShots/teams;out.red=red/teams;out.penalties=penalties/teams;
  out.passAccuracy=sum.completed/sum.passes;out.boxShotShare=boxShots/Math.max(1,openShots);out.onTargetShare=sum.onTarget/sum.shots;
  out.goalsPerMatch=goals/matches;out.forecastGoalsPerMatch=expected/matches;
  out.totalGoals=total.map(v=>v/matches);out.margin=margin.map(v=>v/matches);
  out.positionShare={};
  for(const k in share){const n=roles.reduce((t,r)=>t+share[k][r],0)||1;out.positionShare[k]=Object.fromEntries(roles.map(r=>[r,share[k][r]/n]))}
  // Raw sums so evaluations split across workers can be pooled exactly.
  out.slopeSums={n:pairs.length,x:0,y:0,xx:0,xy:0};
  for(const [x,y] of pairs)Object.assign(out.slopeSums,{x:out.slopeSums.x+x,y:out.slopeSums.y+y,xx:out.slopeSums.xx+x*x,xy:out.slopeSums.xy+x*y});
  out.goalDifferenceSlope=slope(out.slopeSums);
  return out;
}
