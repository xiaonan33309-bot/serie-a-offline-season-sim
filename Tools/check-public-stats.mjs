// Fetch this season's Understat player totals, match them to the bundled squads
// and check that the derived abilities keep the engine on its calibrated
// forecast. Prints a summary only; the downloaded data is not written to disk.
//   node Tools/check-public-stats.mjs [--season=2026] [--seeds=0]
import fs from 'node:fs';
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
const args=Object.fromEntries(process.argv.slice(2).filter(a=>a.startsWith('--')&&a.includes('=')).map(a=>a.slice(2).split('=')));
const season=Number(args.season||2026),seeds=(args.seeds||'0').split(',').map(Number);
const model=read('model.json'),history=read('ratings-history.json'),league=read('season.json');
let raw;
const ajax=await fetch(`https://understat.com/getLeagueData/Serie_A/${season}`,{headers:{'X-Requested-With':'XMLHttpRequest'}});
if(ajax.ok){try{raw=await ajax.json()}catch{}}
if(!raw?.players){const page=await fetch(`https://understat.com/league/Serie_A/${season}`);raw={html:await page.text()}}
const result=Feeds.publicPlayerStats(league.clubs,league.players,raw,season);
const rows=Array.isArray(raw.players)?raw.players:[];
console.log(`source rows ${result.rows}, matched ${result.matched} of ${league.players.length} registered players`);
const matchedMinutes=Object.values(result.players).reduce((a,p)=>a+p.minutes,0),allMinutes=rows.reduce((a,r)=>a+Number(r.time||0),0);
if(allMinutes)console.log(`share of league minutes matched ${(100*matchedMinutes/allMinutes).toFixed(1)}%`);
const unmatched=rows.filter(r=>Number(r.time)>=450&&!Object.values(result.players).some(p=>p.id===Number(r.id)));
console.log(`regulars (450+ min) not matched: ${unmatched.length}`,unmatched.slice(0,25).map(r=>`${r.player_name} (${r.team_title})`).join('; '));
const est=Object.entries(result.players).map(([id,ps])=>({role:league.players.find(p=>p.id===id).role,...Engine.publicEstimate(ps)}));
const q=(a,k)=>{const v=a.map(x=>x[k]).filter(Number.isFinite).sort((x,y)=>x-y);return v.length?[.1,.5,.9].map(p=>+v[Math.floor(p*(v.length-1))].toFixed(3)):null};
for(const role of ['GK','DF','MF','FW']){const r=est.filter(e=>e.role===role);console.log(role,r.length,'finish',q(r,'finishEstimate'),'pass',q(r,'passEstimate'),'rating',q(r,'rating'),'keeper',q(r,'keeperEstimate'))}
Engine.configure(model);
const forecasts=Ratings.season({params:model.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const club=new Map(league.clubs.map(c=>[c.id,c]));
const rosters=withStats=>new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',
  publicStats:withStats?result.players[p.id]:undefined}))]));
const run=r=>{let g=0,h=0,d=0,n=0,lineupShift=0;for(const s of seeds)league.fixtures.forEach((f,i)=>{
  const x=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],players:[r.get(f.home),r.get(f.away)],now:99900,verified:true,
    seed:Math.imul(i+1,0x9e3779b1)^Math.imul(s,0x85ebca6b),strength:forecasts[f.id]});
  if(x.strengthPlan?.lineup)lineupShift+=Math.abs(x.strengthPlan.goals[0]-forecasts[f.id].goals[0]);
  Engine.advance(x,110000);g+=x.score[0]+x.score[1];h+=x.score[0]>x.score[1];d+=x.score[0]===x.score[1];n++});
  return {goals:+(g/n).toFixed(3),home:+(h/n).toFixed(3),draw:+(d/n).toFixed(3),meanLineupShift:+(lineupShift/n).toFixed(3)}};
console.log('without public stats',JSON.stringify(run(rosters(false))));
console.log('with public stats   ',JSON.stringify(run(rosters(true))));
