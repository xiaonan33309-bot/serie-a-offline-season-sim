// node Tools/eval-candidate.mjs MODEL.json [seeds=11,12,13] -> calibration-card passes and loss per seed
import fs from 'fs'; import {play,summarise,score} from './card-core.mjs'; import {loss} from './card-train.mjs';
const model=JSON.parse(fs.readFileSync(process.argv[2]));const seeds=(process.argv[3]||'11,12,13').split(',').map(Number);
const out=[];for(const s of seeds){const card=score(...Object.values(summarise(play(model,Array.from({length:760},(_,i)=>i),s))));
  out.push({seed:s,pass:card.filter(r=>r.pass).length,rows:card.length,loss:+loss(card).toFixed(2),failing:card.filter(r=>!r.pass).map(r=>r.key)})}
console.log(JSON.stringify({model:process.argv[2],out,meanLoss:+(out.reduce((a,o)=>a+o.loss,0)/out.length).toFixed(2),meanPass:+(out.reduce((a,o)=>a+o.pass,0)/out.length).toFixed(2)}));
