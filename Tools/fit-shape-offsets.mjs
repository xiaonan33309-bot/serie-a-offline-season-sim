// Goal offsets of each board (model.shapeModel.goals).
// The forecast does not know the board a side plays, and real sides score and concede about the
// same whatever it is: Serie A 2017/18 replayed (Tools/replay-set.json), goals over forecast by
// shape are 4-3-3 1.01/1.05 (own/conceded), 4-4-2 1.03/1.04, 4-2-3-1 .96/.89, 3-5-2 .96/.93,
// 5-3-2 1.02/.89, 3-4-3 .93/.91 (n 37-249 sides, standard error about .09): no shape is clearly
// apart, so the target is neutral. The engine was not: this tool plays current-season fixtures
// with one side on a board and the other on 4-3-3 (sides alternate home and away) and measures
// the board's log effect on its own goals and on the opponent's, against 4-3-3 v 4-3-3 on the
// same fixtures and seeds. The engine divides those effects back out of the plan.
// usage: node Tools/fit-shape-offsets.mjs [MODEL] [--matches=760] [--refine] [--write]
//   --refine measures with the model's current offsets on and adds what is left over.
import fs from 'node:fs';
import {fork} from 'node:child_process';
const arg=k=>process.argv.find(a=>a.startsWith(`--${k}=`))?.split('=')[1];
const modelPath=process.argv.slice(2).find(a=>!a.startsWith('--'))||'Touchline/Resources/model.json';
const refine=process.argv.includes('--refine');
if(process.env.SHAPE_WORKER){
  const {fixtureInput}=await import('./card-core.mjs');
  const model=JSON.parse(fs.readFileSync(modelPath));
  if(!refine)delete model.shapeModel;
  Engine.configure(model);
  const shapes=JSON.parse(process.env.SHAPE_LIST),N=+process.env.SHAPE_N,out={};
  for(const S of shapes){
    const t={own:0,opp:0,planOwn:0,planOpp:0};
    for(let n=0;n<N;n++){
      const input=fixtureInput(n,17),side=n%2;
      const drafts=side?[{shape:'4-3-3'},{shape:S}]:[{shape:S},{shape:'4-3-3'}];
      const g=Engine.make({...input,drafts});Engine.advance(g,110000);
      t.own+=g.score[side];t.opp+=g.score[1-side];t.planOwn+=input.strength.goals[side];t.planOpp+=input.strength.goals[1-side];
    }
    out[S]=t;
  }
  process.send(out);process.exit(0);
}
const engineSource=fs.readFileSync(new URL('../Touchline/Resources/engine.js',import.meta.url),'utf8');
const shapes=[...engineSource.match(/const formations=\{([\s\S]*?)\n\};/)[1].matchAll(/^ '([0-9-]+)':/gm)].map(m=>m[1]);
const N=+(arg('matches')||760),workers=Math.min(4,shapes.length);
const lists=Array.from({length:workers},(_,k)=>shapes.filter((_,i)=>i%workers===k));
const parts=await Promise.all(lists.map(list=>new Promise((ok,bad)=>{
  const w=fork(new URL(import.meta.url).pathname,process.argv.slice(2),{env:{...process.env,SHAPE_WORKER:'1',SHAPE_LIST:JSON.stringify(list),SHAPE_N:String(N)}});
  w.on('message',ok);w.on('exit',c=>c&&bad(Error('worker '+c)));})));
const r=Object.assign({},...parts),base=r['4-3-3'];
const model=JSON.parse(fs.readFileSync(modelPath)),old=refine?model.shapeModel?.goals??{}:{};
const goals={};
console.log(`${N} matches per board; 4-3-3 v 4-3-3 scores x${(base.own/base.planOwn).toFixed(3)} of its forecast`);
console.log('board     own x   conceded x   offsets (own, opponent)');
for(const S of shapes){
  const own=Math.log((r[S].own/r[S].planOwn)/(base.own/base.planOwn)),opp=Math.log((r[S].opp/r[S].planOpp)/(base.opp/base.planOpp));
  const o={own:+((old[S]?.own??0)+own).toFixed(3),opponent:+((old[S]?.opponent??0)+opp).toFixed(3)};
  if(S==='4-3-3')o.own=o.opponent=0;
  goals[S]=o;
  console.log(S.padEnd(9),Math.exp(own).toFixed(3).padStart(6),Math.exp(opp).toFixed(3).padStart(10),'  ',o.own,o.opponent);
}
if(process.argv.includes('--write')){
  model.shapeModel={version:1,note:'Goal offsets of each board against 4-3-3 (Tools/fit-shape-offsets.mjs): log effect on the side\'s own goals and on its opponent\'s, divided back out of the plan so that the board changes how a side plays but not, on average, its result.',goals};
  fs.writeFileSync(modelPath,JSON.stringify(model));
  console.log('wrote',modelPath);
}
