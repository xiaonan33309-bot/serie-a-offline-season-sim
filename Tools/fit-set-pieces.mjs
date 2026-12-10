// Fit model.setPieces from Tools/set-piece-targets.json (Tools/build-set-piece-targets.py).
// Free kicks take the data directly (share struck at goal by distance band, goal model on
// distance). Corners are fitted on simulated matches: who attacks the delivery (role
// weights), how often the first contact is an attempt, and how often it is a header, so
// that shots within 10 s of a corner, their header share and the shooters' roles match
// the five leagues.
//
//   node Tools/fit-set-pieces.mjs [--rounds=6] [--matches=380] [--write]
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const arg=(k,d)=>{const a=process.argv.find(s=>s.startsWith(`--${k}=`));return a?a.slice(k.length+3):d};
const ROUNDS=+arg('rounds',6),MATCHES=+arg('matches',380);
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
const modelURL=new URL('../Touchline/Resources/model.json',import.meta.url);
const model=read('model.json'),history=read('ratings-history.json'),league=read('season.json');
const T=JSON.parse(fs.readFileSync(new URL('./set-piece-targets.json',import.meta.url))).fiveLeagues;
const forecasts=Ratings.season({params:model.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const club=new Map(league.clubs.map(c=>[c.id,c]));
// Players carry the published ratings, as in the app.
const playerRatings=JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/player-ratings.json',import.meta.url))).players;
const roster=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',...(playerRatings[p.id]?{ratings:playerRatings[p.id]}:{})}))]));
const roles=['DF','MF','FW'];

export function measure(m,seed){
  Engine.configure(m);
  let corners=0,shots=0,headers=0,goals=0,fkShots=0,fkGoals=0;const by={DF:0,MF:0,FW:0};
  for(let i=0;i<MATCHES;i++){
    const f=league.fixtures[i%league.fixtures.length];
    const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],players:[roster.get(f.home),roster.get(f.away)],
      now:99900,verified:true,seed:Math.imul(i+1,0x9e3779b1)^Math.imul(seed,0x85ebca6b),strength:forecasts[f.id]});
    Engine.advance(g,110000);
    const role=id=>g.teams[0].squad[id]?.role??g.teams[1].squad[id]?.role,ev=g.events;
    for(let k=0;k<ev.length;k++){
      const e=ev[k];
      if(e.shotOrigin==='freeKick'){fkShots++;if(e.kind==='goal')fkGoals++}
      if(e.kind!=='corner')continue;corners++;
      for(let j=k+1;j<ev.length&&ev[j].time-e.time<=10;j++){const x=ev[j];
        if(x.shotZone&&x.side===e.side){shots++;if(x.shotBody==='head')headers++;if(x.kind==='goal')goals++;const r=role(x.a);if(r in by)by[r]++;break}}
    }
  }
  return {perTeam:corners/(2*MATCHES),shotPerCorner:shots/corners,headerShare:headers/Math.max(1,shots),goalPerCorner:goals/corners,
    shotRoles:Object.fromEntries(roles.map(r=>[r,by[r]/Math.max(1,shots)])),fkGoalsPerMatch:fkGoals/MATCHES,fkShotsPerTeam:fkShots/(2*MATCHES)};
}

const SP={version:1,source:'Wyscout public match events 2017/18, top five leagues (Pappalardo et al. 2019, CC BY 4.0); Tools/set-piece-targets.json',
  corner:{roles:{DF:1,MF:.6,FW:1},firstShot:.3,header:.6,finish:T.corner.finish},
  freeKick:{bands:T.freeKick.bands,direct:T.freeKick.direct,xg:T.freeKick.xg}};
const r3=v=>+v.toPrecision(4);
let sim;
for(let round=0;round<ROUNDS;round++){
  sim=measure({...model,setPieces:SP},round+1);
  console.error(`round ${round}`,JSON.stringify(sim));
  for(const r of roles)SP.corner.roles[r]=r3(SP.corner.roles[r]*Math.min(2,Math.max(.5,(T.corner.shotRoles[r]+.01)/(sim.shotRoles[r]+.01))));
  const top=Math.max(...roles.map(r=>SP.corner.roles[r]));for(const r of roles)SP.corner.roles[r]=r3(SP.corner.roles[r]/top);
  SP.corner.firstShot=r3(Math.min(.95,Math.max(.02,SP.corner.firstShot+(T.corner.shotPerCorner-sim.shotPerCorner)*1.5)));
  SP.corner.header=r3(Math.min(.95,Math.max(.05,SP.corner.header+(T.corner.headerShare-sim.headerShare)*1.2)));
}
const check=measure({...model,setPieces:SP},99);
SP.fit={matches:MATCHES,rounds:ROUNDS,target:{corner:T.corner,freeKickGoalsPerMatch:T.freeKick.goalsPerMatch},simulated:JSON.parse(JSON.stringify(check,(k,v)=>typeof v==='number'?+v.toPrecision(4):v))};
console.log(JSON.stringify(SP));
if(process.argv.includes('--write')){const m=read('model.json');m.setPieces=SP;fs.writeFileSync(modelURL,JSON.stringify(m)+'\n');console.error('wrote model.setPieces')}
