// Calibrate the engine-side scales of the learned match process (model.processModel.engine)
// so that the bundled season reproduces the held-out real Serie A per-team averages.
// Each scale moves the statistic it owns; a few rounds of coordinate search settle them.
//   node Tools/calibrate-process.mjs [--matches=190] [--rounds=3] [--write]
import fs from 'node:fs';
import {execFileSync} from 'node:child_process';
const modelURL=new URL('../Touchline/Resources/model.json',import.meta.url);
const model=JSON.parse(fs.readFileSync(modelURL));
const args=Object.fromEntries(process.argv.slice(2).filter(a=>a.startsWith('--')&&a.includes('=')).map(a=>a.slice(2).split('=')));
const matches=args.matches||'190',rounds=+(args.rounds||3),ref=model.processModel.reference;
const engine={...model.processModel.engine};
const run=e=>JSON.parse(execFileSync('node',[new URL('./compare-process.mjs',import.meta.url).pathname,`--matches=${matches}`,'--quiet=1',`--engine=${JSON.stringify(e)}`],{timeout:120000}).toString().trim().split('\n')[0]);
// Each knob, the statistic it is tuned against, and whether it is additive or multiplicative.
const knobs=[
  ['tempoOffset','passes','add',.4],['shotScale','shots','mul',.08],['carryScale','carries','mul',.1],
  ['lengthBias','longPasses','add',.15],['crossBias','crosses','add',.25],['offsideWeight','offsides','mul',.35],
  ['successShift','passAccuracy','add',.3]];
const loss=o=>knobs.reduce((t,[,k])=>t+Math.log(o[k]/ref[k])**2,0);
let best=run(engine),score=loss(best);
console.error('start',score.toFixed(4),JSON.stringify(best));
for(let r=0;r<rounds;r++)for(const [knob,stat,kind,step0] of knobs){
  let step=step0/(r+1);
  // Move in the direction that brings the statistic closer to the real value.
  for(let tries=0;tries<6;tries++){
    const sign=Math.sign(Math.log(ref[stat]/best[stat]))*(knob==='tempoOffset'?-1:1);
    if(!sign)break;
    const next={...engine,[knob]:kind==='mul'?engine[knob]*Math.exp(sign*step):engine[knob]+sign*step};
    const out=run(next),value=loss(out);
    if(value<score){Object.assign(engine,next);best=out;score=value;console.error(knob,engine[knob].toFixed(4),score.toFixed(4),JSON.stringify(out))}
    else step/=2;
  }
}
const round=v=>+v.toFixed(4);
for(const k of Object.keys(engine))engine[k]=round(engine[k]);
const result={engine,simulated:best,real:ref,loss:round(score)};
console.log(JSON.stringify(result));
if(process.argv.includes('--write')){
  model.processModel.engine=engine;model.processModel.calibration={matches:+matches,simulated:best,loss:round(score)};
  fs.writeFileSync(modelURL,JSON.stringify(model)+'\n');
}
