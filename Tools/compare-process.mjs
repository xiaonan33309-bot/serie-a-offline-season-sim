// Play the bundled season with its rating forecasts and summarise per-team match
// statistics, for comparison with real event data (Tools/train-match-model.py
// writes the real reference into model.json under processModel.reference).
//   node Tools/compare-process.mjs [--seeds=0] [--model=path]
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
const args=Object.fromEntries(process.argv.slice(2).filter(a=>a.startsWith('--')&&a.includes('=')).map(a=>a.slice(2).split('=')));
const model=args.model?JSON.parse(fs.readFileSync(args.model)):read('model.json');
const history=read('ratings-history.json'),league=read('season.json');
if(model.processModel&&args.engine)Object.assign(model.processModel.engine,JSON.parse(args.engine));
const seeds=(args.seeds||'0').split(',').map(Number),limit=Number(args.matches||380);
Engine.configure(model);
const forecasts=Ratings.season({params:model.ratingModel.params,history,clubs:league.clubs,fixtures:league.fixtures}).forecasts;
const club=new Map(league.clubs.map(c=>[c.id,c]));
const roster=new Map(league.clubs.map(c=>[c.id,league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'}))]));
const keys=['passes','completed','crosses','longPasses','shots','onTarget','goals','fouls','offsides','dribbleAttempts','tackles','interceptions','headedShots'];
const sum=Object.fromEntries(keys.map(k=>[k,0]));let carries=0,teams=0,totalGoals=0,matches=0;const scores={};
for(const s of seeds)for(const [i,f] of league.fixtures.slice(0,limit).entries()){
  const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[club.get(f.home),club.get(f.away)],players:[roster.get(f.home),roster.get(f.away)],
    now:99900,verified:true,seed:Math.imul(i+1,0x9e3779b1)^Math.imul(s,0x85ebca6b),strength:forecasts[f.id]});
  Engine.advance(g,110000);
  carries+=g.events.filter(e=>e.kind==='carry'||e.kind==='tackle').length;
  for(const t of g.teams){teams++;for(const p of Object.values(t.squad))for(const k of keys)sum[k]+=p.stats[k]||0}
  totalGoals+=g.score[0]+g.score[1];matches++;const k=Math.min(g.score[0],5)+'-'+Math.min(g.score[1],5);scores[k]=(scores[k]||0)+1;
}
const out=Object.fromEntries(keys.map(k=>[k,+(sum[k]/teams).toFixed(2)]));
out.carries=+(carries/teams).toFixed(2);out.passAccuracy=+(sum.completed/sum.passes).toFixed(3);out.goalsPerMatch=+(totalGoals/matches).toFixed(3);
const ref=model.processModel?.reference;
console.log(JSON.stringify(out));if(ref&&!args.quiet)console.log('real',JSON.stringify(ref));
export default out;
