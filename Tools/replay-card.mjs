// Replays real matches with the players who played them and compares the simulation
// with what really happened, match by match and team by team.
//
// Tools/replay-set.json (Tools/build-replay-set.py): Serie A 2017/18, 380 matches, each
// with the real starting elevens in their shape, the substitutes who came on, each
// side's style as team instructions, a strength forecast that leaves the match out,
// and the real team statistics. Players carry attributes from that same season.
//
//   node Tools/replay-card.mjs [MODEL.json] [--seeds=4] [--json=OUT]
//
// Reported: league means (sim vs real), the correlation between simulated and real
// statistics across matches and across the 20 clubs' seasons, and how well the
// simulated results predict the real ones (RPS) against the forecast alone.
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';

const read=f=>JSON.parse(fs.readFileSync(new URL(f,import.meta.url)));
const args=process.argv.slice(2),opt=k=>args.find(a=>a.startsWith(`--${k}=`))?.split('=')[1];
const modelFile=args.find(a=>!a.startsWith('--'));
const base=read('../Touchline/Resources/model.json');
const model=modelFile?JSON.parse(fs.readFileSync(modelFile)):base;
const R=read('./replay-set.json'),seeds=+(opt('seeds')??4);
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
const keys=['goals','shots','onTarget','passes','completed','crosses','corners','fouls','offsides','yellow','possession'];

// Team statistics of a simulated match, in the same terms as the real ones.
function teamStats(g,side){
  const t=g.teams[side],o={goals:g.score[side],shots:0,onTarget:0,passes:0,completed:0,crosses:0,fouls:0,offsides:0,yellow:0,corners:0};
  for(const p of Object.values(t.squad)){const s=p.stats;for(const k of ['shots','onTarget','passes','completed','crosses','fouls','offsides','yellow'])o[k]+=s[k]||0}
  o.corners=g.events.filter(e=>e.kind==='corner'&&e.side===side).length;
  return o;
}

Engine.configure(model);
const t0=Date.now(),rows=[];
for(const m of R.matches){
  const f={id:'r'+m.id,home:m.home.club,away:m.away.club,round:m.round,day:m.day,kickoff:100000,status:'scheduled'};
  const strength={goals:m.expected,...Ratings.outcome(m.expected[0],m.expected[1],base.ratingModel?.params?.rho??-.1)};
  const sims=[];
  for(let k=0;k<seeds;k++){
    const g=Engine.make({f,clubs:[clubs.get(f.home),clubs.get(f.away)],players:[squadFor(m.home,m.away),squadFor(m.away,m.home)],
      drafts:[m.home,m.away].map(s=>({shape:s.shape,ids:s.ids,bench:s.bench,instructions:args.includes('--neutral')?undefined:s.instructions})),
      now:99900,verified:true,seed:Math.imul(m.id%100000+1,0x9e3779b1)^Math.imul(k+1,0x85ebca6b),strength});
    Engine.advance(g,110000);
    const st=[0,1].map(i=>teamStats(g,i)),pass=st[0].passes+st[1].passes;
    st.forEach(s=>s.possession=s.passes/Math.max(1,pass));
    sims.push(st);
  }
  const mean=i=>Object.fromEntries(keys.map(k=>[k,sims.reduce((a,s)=>a+s[i][k],0)/seeds]));
  const outcome=sims.map(([h,a])=>h.goals>a.goals?0:h.goals===a.goals?1:2);
  rows.push({id:m.id,clubs:[m.home.club,m.away.club],real:[m.home.real,m.away.real],sim:[mean(0),mean(1)],expected:m.expected,
    simProbs:[0,1,2].map(o=>(outcome.filter(x=>x===o).length+.5)/(seeds+1.5)),forecast:strength.probs});
}

const corr=(x,y)=>{const n=x.length,mx=x.reduce((a,b)=>a+b,0)/n,my=y.reduce((a,b)=>a+b,0)/n;
  let sxy=0,sxx=0,syy=0;for(let i=0;i<n;i++){sxy+=(x[i]-mx)*(y[i]-my);sxx+=(x[i]-mx)**2;syy+=(y[i]-my)**2}return sxy/Math.sqrt(sxx*syy)};
const rps=(p,o)=>{const c=[p[0],p[0]+p[1]],r=[o===0?1:0,o<=1?1:0];return ((c[0]-r[0])**2+(c[1]-r[1])**2)/2};
const report={matches:rows.length,seeds,league:{},perMatch:{},perClub:{},results:{}};
const sides=rows.flatMap(r=>[0,1].map(i=>({club:r.clubs[i],real:r.real[i],sim:r.sim[i]})));
for(const k of keys){
  const real=sides.map(s=>s.real[k]),sim=sides.map(s=>s.sim[k]);
  report.league[k]={real:+(real.reduce((a,b)=>a+b,0)/real.length).toFixed(3),sim:+(sim.reduce((a,b)=>a+b,0)/sim.length).toFixed(3)};
  report.perMatch[k]=+corr(sim,real).toFixed(3);
  const by=new Map();for(const s of sides){const e=by.get(s.club)??{r:0,s:0,n:0};e.r+=s.real[k];e.s+=s.sim[k];e.n++;by.set(s.club,e)}
  const v=[...by.values()];report.perClub[k]=+corr(v.map(e=>e.s/e.n),v.map(e=>e.r/e.n)).toFixed(3);
}
// Points: real against simulated expectation per club.
const pts=new Map();
for(const r of rows){const [h,a]=[r.real[0].goals,r.real[1].goals],p=r.simProbs;
  for(const [i,club] of r.clubs.entries()){const e=pts.get(club)??{real:0,sim:0};e.real+=i===0?(h>a?3:h===a?1:0):(a>h?3:h===a?1:0);
    e.sim+=i===0?3*p[0]+p[1]:3*p[2]+p[1];pts.set(club,e)}}
const pv=[...pts.values()];
report.results={rpsSim:+(rows.reduce((t,r)=>t+rps(r.simProbs,Math.sign(r.real[1].goals-r.real[0].goals)+1),0)/rows.length).toFixed(4),
  rpsForecast:+(rows.reduce((t,r)=>t+rps(r.forecast,Math.sign(r.real[1].goals-r.real[0].goals)+1),0)/rows.length).toFixed(4),
  pointsCorr:+corr(pv.map(e=>e.sim),pv.map(e=>e.real)).toFixed(3),pointsMAE:+(pv.reduce((t,e)=>t+Math.abs(e.sim-e.real),0)/pv.length).toFixed(2)};

const f=v=>typeof v==='number'?(Math.abs(v)>=100?v.toFixed(0):Math.abs(v)>=10?v.toFixed(1):v.toFixed(3)):v;
console.log(`| Statistic | Real (per team) | Simulated | Match-by-match correlation | Club-season correlation |\n| --- | --- | --- | --- | --- |`);
for(const k of keys)console.log(`| ${k} | ${f(report.league[k].real)} | ${f(report.league[k].sim)} | ${f(report.perMatch[k])} | ${f(report.perClub[k])} |`);
console.log(`\nResults: RPS of the simulated 1X2 ${report.results.rpsSim} (forecast alone ${report.results.rpsForecast}); club points vs simulated expectation r=${report.results.pointsCorr}, mean miss ${report.results.pointsMAE} pts.`);
console.log(`${rows.length} matches x ${seeds} seeds, ${((Date.now()-t0)/1000).toFixed(0)} s.`);
if(opt('json'))fs.writeFileSync(opt('json'),JSON.stringify({...report,rows},null,0)+'\n');
