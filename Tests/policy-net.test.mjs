import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/engine.js';

// Decision version 5: a learned policy network (Tools/train-policy-net.py) replaces the
// linear action and destination models. These tests use a small random network of the
// exported shape, so they check the plumbing, not the football.
const file=p=>readFileSync(new URL(p,import.meta.url));
const model=JSON.parse(file('../Touchline/Resources/model.json'));
const league=JSON.parse(file('../Touchline/Resources/season.json'));
const clubOf=id=>league.clubs.find(c=>c.id===id);
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available'}));
let seed=7;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648-.5};
const mat=(r,c,k=.3)=>Array.from({length:r},()=>Array.from({length:c},()=>rnd()*k));
const vec=(n,k=.1)=>Array.from({length:n},()=>rnd()*k);
const net={format:1,trunk:[{w:mat(37,16),b:vec(16)},{w:mat(16,16),b:vec(16)}],action:{w:mat(16,3),b:[3,0,-1.5]},value:{w:mat(16,2),b:[-4,-6]},
  dest:{A:mat(16,8),B:mat(12,8),b:vec(8),v:vec(8,1),lin:[.9,.2,-.1,-.3,-.05,0,.5,.3,0,-.2,-.4,0]}};
function start(m,i){
  Engine.configure(m);
  const f={...league.fixtures[i],status:'scheduled',kickoff:1800000000};
  return Engine.make({f,clubs:[clubOf(f.home),clubOf(f.away)],players:[squad(f.home),squad(f.away)],seed:777+i,now:f.kickoff-100,verified:true});
}

test('a model with a policy network plays decision version 5 and freezes the network in the match',()=>{
  const m={...model,processModel:{...model.processModel,net}};
  try{
    const s=start(m,0);
    assert.equal(s.decisionVersion,5);assert.deepEqual(s.process.net,net);
    Engine.advance(s,s.start+10800);
    assert.equal(s.phase,'final');
    const passes=s.teams.flatMap(t=>Object.values(t.squad)).reduce((n,p)=>n+p.stats.passes,0);
    assert.ok(passes>200,`passes ${passes}`);
  }finally{Engine.configure(model)}
});

test('decision version 5 resumes exactly from a checkpoint',()=>{
  const m={...model,processModel:{...model.processModel,net}};
  try{
    const a=start(m,3);Engine.advance(a,a.start+1500);
    const b=JSON.parse(JSON.stringify(a));
    Engine.advance(a,a.start+10800);Engine.configure(model);Engine.advance(b,b.start+10800);
    assert.deepEqual(a.events,b.events);assert.deepEqual(a.score,b.score);
  }finally{Engine.configure(model)}
});

test('without a network the engine stays on decision version 4',()=>{
  const {net:_,...pm}=model.processModel;
  try{const s=start({...model,processModel:pm},0);assert.equal(s.decisionVersion,4);assert.equal(s.process.net,undefined)}
  finally{Engine.configure(model)}
});

test('a network with event history reads the last four actions of the half and resumes exactly',()=>{
  const features=Array.from({length:65},(_,i)=>`f${i}`);
  const hnet={...net,features,trunk:[{w:mat(65,16),b:vec(16)},net.trunk[1]]};
  const m={...model,processModel:{...model.processModel,net:hnet}};
  try{
    const a=start(m,5);
    assert.ok(a.netHistory,'history kept for a 65-input network');
    Engine.advance(a,a.start+1500);
    assert.equal(a.netHistory.items.length,4);
    for(const h of a.netHistory.items)assert.ok(['pass','carry','shot'].includes(h.kind)&&h.t<=a.play);
    const b=JSON.parse(JSON.stringify(a));
    Engine.advance(a,a.start+10800);Engine.advance(b,b.start+10800);
    assert.deepEqual(b.score,a.score);assert.equal(b.events.length,a.events.length);
    assert.equal(a.netHistory.half,2);
    // A 37-input network keeps no history.
    assert.equal(start({...model,processModel:{...model.processModel,net}},5).netHistory,undefined);
    // Downloaded nets: 37 + 7k inputs (k = 1..4) only.
    const base={...model,processModel:{...model.processModel,selfPlay:{version:1}}};
    const pol=n=>({format:1,version:2,requires:6,engine:{shotScale:.7},net:n});
    assert.ok(Engine.withPolicy(base,pol(hnet)));
    assert.equal(Engine.withPolicy(base,pol({...hnet,features:features.slice(0,60),trunk:[{w:mat(60,16),b:vec(16)},net.trunk[1]]})),null);
  }finally{Engine.configure(model)}
});
