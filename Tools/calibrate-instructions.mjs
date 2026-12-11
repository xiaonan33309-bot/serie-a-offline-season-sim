// Check that team instructions behave like football trade-offs rather than a
// free win. Every bundled fixture is played with the home side using one
// instruction set and the away side balanced, on the same seeds; the output is
// the change in goals for, goals against and expected points against the
// balanced baseline, split by whether the home side was the favourite.
//   node Tools/calibrate-instructions.mjs [--seeds=0,1] [--sets=attacking,highPress] [--write]
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
const modelURL=new URL('../Touchline/Resources/model.json',import.meta.url);
const model=read('model.json'),history=read('ratings-history.json'),league=read('season.json');
const args=Object.fromEntries(process.argv.slice(2).filter(a=>a.startsWith('--')&&a.includes('=')).map(a=>a.slice(2).split('=')));
const seeds=(args.seeds||'0,1').split(',').map(Number);
const forecasts=Ratings.season({params:model.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const engine=globalThis.Engine;engine.configure(model);
const club=new Map(league.clubs.map(c=>[c.id,c]));
// Players carry the published ratings, as in the app.
const playerRatings=JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/player-ratings.json',import.meta.url))).players;
const roster=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',...(playerRatings[p.id]?{ratings:playerRatings[p.id]}:{})}))]));
const sets={balanced:{},attacking:{mentality:1},defensive:{mentality:-1},highPress:{pressing:1},lowBlock:{pressing:-1,mentality:-1},
  fastTempo:{tempo:1},patient:{tempo:-1},wide:{width:1},narrow:{width:-1},allOut:{mentality:1,pressing:1,tempo:1}};
const play=(f,i,seedSet,ins)=>{
  const fc=forecasts[f.id],seed=Math.imul(i+1,0x9e3779b1)^Math.imul(seedSet,0x85ebca6b);
  const g=engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],
    players:[roster.get(f.home),roster.get(f.away)],now:99900,verified:true,seed,strength:fc,instructions:[ins,{}]});
  engine.advance(g,110000);
  const fat=Object.values(g.teams[0].squad).filter(p=>p.fitness&&p.appeared).map(p=>engine.matchFitness(p));
  return {fav:fc.probs[0]>fc.probs[2],g:g.score,fit:fat.reduce((a,b)=>a+b,0)/fat.length,
    fouls:Object.values(g.teams[1].squad).reduce((a,p)=>a+p.stats.fouls,0)};
};
const pts=g=>g[0]>g[1]?3:g[0]===g[1]?1:0,mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
const only=args.sets?.split(',');
const out={};
for(const [name,ins] of Object.entries(sets).filter(([n])=>!only||n==='balanced'||only.includes(n))){
  const rows=[];for(const s of seeds)league.fixtures.forEach((f,i)=>rows.push(play(f,i,s,ins)));
  const sum=r=>({n:r.length,for:+mean(r.map(x=>x.g[0])).toFixed(3),against:+mean(r.map(x=>x.g[1])).toFixed(3),points:+mean(r.map(x=>pts(x.g))).toFixed(3)});
  out[name]={all:sum(rows),favourite:sum(rows.filter(r=>r.fav)),underdog:sum(rows.filter(r=>!r.fav)),endFitness:+mean(rows.map(r=>r.fit)).toFixed(1),opponentFouls:+mean(rows.map(r=>r.fouls)).toFixed(2)};
  console.log(name,JSON.stringify(out[name]));
}
if(process.argv.includes('--write')){model.instructionEffects={...model.instructionEffects,calibration:{seeds,results:out}};fs.writeFileSync(modelURL,JSON.stringify(model)+'\n')}
