// Shared by Tools/replay-card.mjs (the report) and Tools/card-core.mjs (the training
// card): replays real Serie A 2017/18 matches (Tools/replay-set.json) with the players,
// shapes, substitutes and team styles of the real match, and sums simulated and real
// team statistics by club so runs split across workers can be added up.
import fs from 'node:fs';

// REPLAY_SET=path replays another league's 2017/18 set (validation only, Tools/build-replay-set.py WY OUT League).
export const R=JSON.parse(fs.readFileSync(process.env.REPLAY_SET||new URL('./replay-set.json',import.meta.url)));
export const keys=['goals','shots','onTarget','passes','completed','crosses','corners','fouls','offsides','yellow','possession'];
// Extra simulated keys (no real counterpart in the replay set): territory.
const simOnly=['finalThirdPasses'];
const kits=['C8102E','1D428A','F2C94C','2E7D32','6A1B9A','EF6C00','00838F','AD1457','37474F','8D6E63','0D47A1','B71C1C','FFFFFF','111111','558B2F','4527A0','F9A825','00695C','5D4037','283593'];
const clubs=new Map(R.clubs.map((id,i)=>[id,{id,en:id,official:id,homeKit:kits[i%kits.length],awayKit:'EFF2E8',aliases:[]}]));
const byID=new Map(R.players.map(p=>[p.id,{...p,en:p.id,statsCovered:true,availability:'available'}]));
const squads=new Map(R.clubs.map(id=>[id,[]]));
for(const p of byID.values())squads.get(p.club).push(p);
// A side's squad on the day: the club's players plus anyone who played for it that day
// (players who moved in January are listed under one club), numbered for the match.
function squadFor(side,other){
  const taken=new Set([...other.ids,...other.bench]),ids=[...side.ids,...side.bench];
  const list=[...ids.map(id=>byID.get(id)),...squads.get(side.club).filter(p=>!ids.includes(p.id)&&!taken.has(p.id))];
  return list.slice(0,60).map((p,i)=>({...p,number:i+1}));
}
function teamStats(g,side){
  const t=g.teams[side],o={goals:g.score[side],shots:0,onTarget:0,passes:0,completed:0,crosses:0,fouls:0,offsides:0,yellow:0,corners:0,finalThirdPasses:0};
  for(const p of Object.values(t.squad)){const s=p.stats;for(const k of ['shots','onTarget','passes','completed','crosses','fouls','offsides','yellow',...simOnly])o[k]+=s[k]||0}
  o.corners=g.events.filter(e=>e.kind==='corner'&&e.side===side).length;
  return o;
}
// Plays real match i (index into R.matches) once; Engine must be configured. neutral drops the styles.
export function replay(i,seed,{neutral=false,rho=-.12}={}){
  const m=R.matches[i],f={id:'r'+m.id,home:m.home.club,away:m.away.club,round:m.round,day:m.day,kickoff:100000,status:'scheduled'};
  const strength={goals:m.expected,...Ratings.outcome(m.expected[0],m.expected[1],rho)};
  const g=Engine.make({f,clubs:[clubs.get(f.home),clubs.get(f.away)],players:[squadFor(m.home,m.away),squadFor(m.away,m.home)],
    drafts:[m.home,m.away].map(s=>({shape:s.shape,ids:s.ids,bench:s.bench,instructions:neutral?undefined:s.instructions})),
    now:99900,verified:true,seed:Math.imul(m.id%100000+1,0x9e3779b1)^Math.imul(seed+1,0x85ebca6b),strength});
  Engine.advance(g,110000);
  const st=[0,1].map(k=>teamStats(g,k)),pass=st[0].passes+st[1].passes;
  st.forEach((s,k)=>{s.possession=s.passes/Math.max(1,pass);s.tilt=s.finalThirdPasses/Math.max(1,s.finalThirdPasses+st[1-k].finalThirdPasses)});
  // Goals by player, per club (for the season's scorer spread with the real lineups and rotation).
  const scorers=g.teams.map(t=>Object.fromEntries(Object.entries(t.squad).filter(([,p])=>p.stats.goals).map(([id,p])=>[p.id??id,p.stats.goals])));
  return {m,st,probs:strength.probs,scorers};
}
// Sums by club: {club: {n, sim:{k}, real:{k}}}.
export function addByClub(acc,m,st){
  [m.home,m.away].forEach((s,k)=>{const e=acc[s.club]??={n:0,sim:{},real:{}};e.n++;
    for(const key of keys){e.sim[key]=(e.sim[key]||0)+st[k][key];e.real[key]=(e.real[key]||0)+(s.real[key]??0)}});
  return acc;
}
export const corr=(x,y)=>{const n=x.length,mx=x.reduce((a,b)=>a+b,0)/n,my=y.reduce((a,b)=>a+b,0)/n;
  let sxy=0,sxx=0,syy=0;for(let i=0;i<n;i++){sxy+=(x[i]-mx)*(y[i]-my);sxx+=(x[i]-mx)**2;syy+=(y[i]-my)**2}return sxx&&syy?sxy/Math.sqrt(sxx*syy):0};
// Club-season correlation of simulated with real per-match means, per statistic.
export function clubCorrelations(byClub){
  const v=Object.values(byClub).filter(e=>e.n>0);
  return Object.fromEntries(keys.map(k=>[k,v.length>2?corr(v.map(e=>e.sim[k]/e.n),v.map(e=>e.real[k]/e.n)):NaN]));
}

// Forecast edge of each side (log of own over opposing expected goals) and its statistics,
// summed for the slope of each statistic on the edge (how much control the stronger side has).
export const edgeKeys=['possession','tilt','shots','crosses','corners','fouls'];
export function addEdge(acc,m,st){
  const [eh,ea]=m.expected;
  st.forEach((s,k)=>{const x=k?Math.log(ea/eh):Math.log(eh/ea);acc.n=(acc.n||0)+1;acc.x=(acc.x||0)+x;acc.xx=(acc.xx||0)+x*x;
    for(const key of edgeKeys){acc['y'+key]=(acc['y'+key]||0)+s[key];acc['xy'+key]=(acc['xy'+key]||0)+x*s[key]}});
  return acc;
}
export const edgeSlopes=a=>Object.fromEntries(edgeKeys.map(k=>[k,a.n>2?(a['xy'+k]-a.x*a['y'+k]/a.n)/(a.xx-a.x*a.x/a.n):NaN]));
// Real slopes, Wyscout Serie A 2017/18 on the same 380 matches and edges (bootstrap se in brackets):
// possession .0946 (.005), final-third share between the sides .1398 (.007), shots 3.33 (.21),
// crosses 3.41 (.35), corners 1.27 (.12), fouls -.33 (.15).
export const realEdge={possession:.0946,tilt:.1398,shots:3.33,crosses:3.41,corners:1.27,fouls:-.33};
