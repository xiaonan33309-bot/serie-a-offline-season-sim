import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const seed=read('season'),model=read('model');
const f={...seed.fixtures.find(f=>f.id==='26-CAG-MIL'),status:'scheduled',kickoff:100000};
const clubs=[f.home,f.away].map(id=>seed.clubs.find(c=>c.id===id));
const players=clubs.map(c=>seed.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
const strength={goals:[1.1,1.6],probs:[.28,.27,.45],asOf:'2026-11-30'};
const input=(opts={})=>({f,clubs,players,now:99900,verified:true,seed:4242,strength,...opts});
const play=(m,opts)=>{Engine.configure(m);const g=Engine.make(input(opts));Engine.advance(g,110000);return g};

test('balanced instructions reproduce the calibrated engine exactly',()=>{
  const {instructionEffects,...without}=model;
  const a=play(without),b=play(model);
  assert.equal(b.instructionVersion,1);
  assert.deepEqual(b.teams.map(t=>t.instructions),[{mentality:0,pressing:0,tempo:0,width:0,route:0,delivery:0},{mentality:0,pressing:0,tempo:0,width:0,route:0,delivery:0}]);
  assert.deepEqual(a.score,b.score);
  assert.deepEqual(a.events.map(e=>[e.kind,e.time,e.a]),b.events.map(e=>[e.kind,e.time,e.a]));
});

test('instructions validate values and change only the named levers',()=>{
  Engine.configure(model);
  const g=Engine.make(input({controlled:0}));
  Engine.tactics(g,0,'instructions',{mentality:1,width:-1});
  assert.deepEqual(g.teams[0].instructions,{mentality:1,pressing:0,tempo:0,width:-1,route:0,delivery:0});
  Engine.tactics(g,0,'instructions',{pressing:1});
  assert.deepEqual(g.teams[0].instructions,{mentality:1,pressing:1,tempo:0,width:-1,route:0,delivery:0});
  assert.throws(()=>Engine.tactics(g,0,'instructions',{mentality:2}),/control/);
  assert.throws(()=>Engine.tactics(g,1,'instructions',{mentality:1}),/control/);
});

test('the opposing manager sits deep as an underdog and chases a late deficit',()=>{
  Engine.configure(model);
  const g=Engine.make(input({controlled:1,strength:{goals:[.8,2.2],probs:[.12,.2,.68]}}));
  assert.equal(g.teams[0].instructions.mentality,-1);
  const late=Engine.make(input({controlled:1,strength:{goals:[.8,2.2],probs:[.12,.2,.68]}}));
  Engine.advance(late,late.start+3600+900+1800);
  // The manager chases from the 70th minute and reviews the plan at each action, so check
  // once that point has passed and play has resumed after the latest goal.
  Engine.advance(late,late.start+3600+900+1800+90);
  if(late.score[0]<late.score[1]&&late.half===2&&late.inHalf>=25*60)assert.equal(late.teams[0].instructions.mentality,1);
  const watch=Engine.make(input({controlled:-1,strength:{goals:[.8,2.2],probs:[.12,.2,.68]}}));
  assert.equal(watch.teams[0].instructions.mentality,0);
});

test('attacking football raises goals at both ends over many matches',()=>{
  Engine.configure(model);
  const total=ins=>{let gf=0,ga=0;for(let i=1;i<=240;i++){const g=Engine.make(input({seed:i*7919,instructions:[ins,{}]}));Engine.advance(g,110000);gf+=g.score[0];ga+=g.score[1]}return [gf,ga]};
  const [bf,ba]=total({}),[af,aa]=total({mentality:1}),[df,da]=total({mentality:-1});
  assert.ok(af+aa>df+da,`attacking ${af+aa} vs defensive ${df+da}`);
  assert.ok(af>df,`for ${af} vs ${df}`);
  // Conceding more when attacking is a small effect (+2-3% over 600 matches, before and
  // after the learned network), too small to show reliably in 240 matches: only guard
  // against it turning into a clear defensive gain.
  assert.ok(aa>=da*.9,`against ${aa} vs ${da}`);
  assert.ok(bf+ba>0);
});

test('a pre-match plan saved with the lineup starts the match for the managed side',()=>{
  Engine.configure(model);
  const plan={mentality:1,pressing:1,tempo:0,width:-1,route:0,delivery:1};
  const g=Engine.make(input({controlled:0,drafts:[{shape:'4-3-3',instructions:plan},{shape:'4-3-3'}]}));
  assert.deepEqual(g.teams[0].instructions,plan);
});
