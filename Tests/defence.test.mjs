import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const league=read('season'),model=read('model');
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available'}));
function wins(m,n=24){
  Engine.configure(m);const by={deep:{DF:0,MF:0,FW:0},high:{DF:0,MF:0,FW:0}};let first=null;
  for(let i=0;i<n;i++){
    const f=league.fixtures[i*7%league.fixtures.length];
    const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id)),players:[squad(f.home),squad(f.away)],
      now:99900,verified:true,seed:9000+i,strength:{goals:[1.4,1.2],probs:[.42,.27,.31],asOf:'2026-11-30'}});
    Engine.advance(g,110000);first??=g;
    const role=id=>g.teams[0].squad[id]?.role??g.teams[1].squad[id]?.role;
    for(const e of g.events)if(e.ownX!=null&&(e.kind==='tackle'||e.kind==='intercept')&&e.move!=='recovery'){
      const band=e.ownX<40?'deep':e.ownX>=60?'high':null,r=role(e.a);if(band&&r in by[band])by[band][r]++}
  }
  return {by,first};
}
const share=(b,r)=>b[r]/(b.DF+b.MF+b.FW);

test('the learned defensive block is frozen into the match and moves who wins the ball back towards real Serie A',()=>{
  const {by,first}=wins(model);
  assert.equal(first.defenceVersion,1);
  assert.deepEqual(first.defence.block,model.defenceModel.block);
  // Real Serie A 2017/18 (Tools/defence-targets.json): midfielders win about 30% of balls in
  // their own 40 m and over half beyond 60 m; forwards about 23% beyond 60 m.
  assert.ok(share(by.deep,'MF')>.15,JSON.stringify(by));
  assert.ok(share(by.high,'MF')>share(by.high,'FW'),JSON.stringify(by));
});

test('without a defence model the old shape plays unchanged and records no ball-win locations',()=>{
  const {defenceModel,...without}=model;
  Engine.configure(without);
  const f=league.fixtures[0];
  const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id)),players:[squad(f.home),squad(f.away)],
    now:99900,verified:true,seed:77,strength:{goals:[1.4,1.2],probs:[.42,.27,.31],asOf:'2026-11-30'}});
  Engine.advance(g,110000);
  assert.equal(g.defenceVersion,undefined);
  assert.ok(g.events.every(e=>e.ownX===undefined));
});

test('a suspended match keeps its defensive block after the model changes',()=>{
  Engine.configure(model);
  const f=league.fixtures[3];
  const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id)),players:[squad(f.home),squad(f.away)],
    now:99900,verified:true,seed:5,strength:{goals:[1.4,1.2],probs:[.42,.27,.31],asOf:'2026-11-30'}});
  Engine.advance(g,100000+1800);
  const saved=JSON.parse(JSON.stringify(g));
  Engine.advance(g,110000);
  Engine.configure({...model,defenceModel:{...model.defenceModel,block:{...model.defenceModel.block,follow:{DF:.1,MF:.1,FW:.1}}}});
  Engine.advance(saved,110000);
  assert.deepEqual(saved.score,g.score);
  assert.equal(saved.events.length,g.events.length);
});
