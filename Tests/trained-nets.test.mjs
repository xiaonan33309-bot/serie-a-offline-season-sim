import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/Film/net.js';
import '../Touchline/Resources/engine.js';

// Trained nets that arrive with a policy (level 11): plumbing and refusal, not football.
const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
const model=JSON.parse(read('../Touchline/Resources/model.json')),league=JSON.parse(read('../Touchline/Resources/season.json'));
Engine.configure(model);
let seed=11;const rnd=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648-.5};
const packed=(rows,scale=1/8192)=>({shape:[rows.length,rows[0].length],scale,data:Buffer.from(Int16Array.from(rows.flat(),v=>Math.round(v/scale)).buffer).toString('base64')});
const mat=(r,c,k=.4)=>packed(Array.from({length:r},()=>Array.from({length:c},()=>rnd()*k)));
const sight={movement:['x','y','vx','vy','toBallX','toBallY','attack','slotX','slotY','GK','mate1X','man1D'],choice:['dX','dY','holder','mate','man','lane','room','goal','GK','pressing','minute','threat']};
function net(kind,id,k=.4){
  const n=sight[kind].length;
  return {format:1,id,sight:sight[kind],use:kind==='choice'?{pass:1,open:0,shot:.5,carry:.3}:{},inputs:{player:n,near:6},outputs:kind==='choice'?['pass','act']:['move'],
    weights:{e:mat(n,16,k),eb:mat(1,16,k),q:mat(16,16,k),k:mat(16,16,k),v:mat(16,16,k),o:mat(16,16,k),r:mat(6,2,k),g:packed([Array(16).fill(1)]),z:mat(1,16,k),m:mat(16,kind==='choice'?1:4,k),a:mat(16,2,k)},
    steps:[{op:'dense',in:'player',w:'e',b:'eb',act:'elu',out:'h'},{op:'dense',in:'near',w:'r',out:'near2'},{op:'attend',in:'h',wq:'q',wk:'k',wv:'v',wo:'o',heads:2,near:'near2',out:'t'},{op:'add',in:['h','t'],out:'s'},{op:'norm',in:'s',g:'g',b:'z',out:'u'},
      {op:'dense',in:'u',w:'m',out:kind==='choice'?'pass':'move'},...(kind==='choice'?[{op:'mean',in:'u',out:'all'},{op:'dense',in:'all',w:'a',out:'act'}]:[])]};
}
const base={...model,processModel:{...model.processModel,selfPlay:{...model.processModel.selfPlay,version:1}}};
const policy=(more={},version=2)=>({format:1,version,requires:11,engine:{...model.processModel.engine},...more});
const nets=(tag='a',k)=>({movement:net('movement','movement-'+tag,k),choice:net('choice','choice-'+tag,k)});
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available'}));
function start(){
  const f={...league.fixtures[2],status:'scheduled',kickoff:1800000000};
  return Engine.make({f,clubs:[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id)),players:[squad(f.home),squad(f.away)],seed:5,now:f.kickoff-100,verified:true});
}
const play=(s,until=10800)=>{Engine.advance(s,s.start+until);return s};
const configured=(m,f)=>{Engine.configure(m);try{return f()}finally{Engine.configure(model)}};

test('steps of a net compute what they say',()=>{
  const run=(steps,weights,inputs,out)=>Array.from(Net.compile({format:1,inputs:Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,v[0].length])),outputs:[out],weights,steps}).run(Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,{n:v.length,d:v[0].length,a:Float32Array.from(v.flat())}])))[out].a,v=>+v.toFixed(3));
  const x={x:[[1,2],[3,-4]]};
  assert.deepEqual(run([{op:'dense',in:'x',w:'w',b:'b',act:'relu',out:'y'}],{w:packed([[1,0],[.5,-1]]),b:packed([[.25,0]])},x,'y'),[2.25,0,1.25,4]);
  assert.deepEqual(run([{op:'most',in:'x',out:'y'}],{},x,'y'),[3,2]);assert.deepEqual(run([{op:'mean',in:'x',out:'y'}],{},x,'y'),[2,-1]);
  assert.deepEqual(run([{op:'part',in:'x',from:1,to:2,out:'p'},{op:'scale',in:'p',by:2,plus:1,out:'q'},{op:'join',in:['x','q'],out:'y'}],{},x,'y'),[1,2,5,3,-4,-7]);
  const s=run([{op:'softmax',in:'x',out:'y'}],{},x,'y');assert.ok(Math.abs(s[0]+s[1]-1)<.002&&s[1]>s[0]);
  const one=packed([[1,0],[0,1]]),nothing=packed([[0,0],[0,0]]);
  // Everybody looks at everybody alike: the mean of all.
  assert.deepEqual(run([{op:'attend',in:'x',wq:'z',wk:'z',wv:'i',wo:'i',heads:1,out:'y'}],{i:one,z:nothing},x,'y'),[2,-1,2,-1]);
  assert.deepEqual(run([{op:'experts',in:'x',gate:'g',w:['i','z'],out:'y'}],{i:one,z:nothing},{...x,g:[[.5,.5]]},'y'),[.5,1,1.5,-2]);
});
test('a file that is not a sound net is refused',()=>{
  const good=net('movement','t');assert.ok(Net.compile(good));
  for(const bad of [{...good,format:2},{...good,steps:[{op:'eval',in:'player',out:'move'}]},{...good,steps:[{op:'constructor',in:'player',out:'move'}]},{...good,weights:{...good.weights,e:{...good.weights.e,shape:[3,3]}}},
    {...good,weights:{...good.weights,e:{...good.weights.e,data:'*'}}},{...good,weights:{...good.weights,e:{...good.weights.e,scale:null}}}])assert.throws(()=>Net.compile(bad));
  assert.throws(()=>Net.compile(good,10));
  const n=nets('bad');assert.ok(Engine.withPolicy(base,policy({nets:n})));const refused=(kind,change)=>assert.equal(Engine.withPolicy(base,policy({nets:{[kind]:change({...n[kind],id:'x'+Math.abs(rnd())})}})),null);
  refused('movement',f=>({...f,sight:[...f.sight.slice(1),'secret']}));refused('movement',f=>({...f,sight:f.sight.slice(1)}));refused('choice',f=>({...f,use:{pass:99}}));
  refused('choice',f=>({...f,outputs:['pass']}));refused('movement',f=>({...f,inputs:{...f.inputs,near:5}}));
  // Numbers that run away.
  refused('movement',f=>({...f,steps:[...f.steps.slice(0,-1),{op:'dense',in:'u',w:'m',out:'m'},{op:'scale',in:'m',by:1e300,out:'n'},{op:'times',in:['n','n'],out:'move'}]}));
  assert.equal(Engine.withPolicy(base,policy({nets:{other:n.movement}})),null);
  assert.equal(Engine.withPolicy(base,{...policy({nets:n}),requires:Engine.policyLevel+1}),null);
});
test('movement, decision and shape numbers are laid over the bundled ones only where they fit',()=>{
  const m=model.movementModel,merged=Engine.withPolicy(base,policy({movement:{variation:{...m.variation,scale:.5},tune:{cap:8.5}},decisions:{pass:{scale:1.1}}}));
  assert.equal(merged.movementModel.variation.scale,.5);assert.equal(merged.movementModel.tune.cap,8.5);assert.deepEqual(merged.movementModel.attack,m.attack);assert.equal(merged.decisionModel.pass.scale,1.1);assert.deepEqual(merged.decisionModel.shot,model.decisionModel.shot);
  for(const bad of [{movement:{tune:{cap:30}}},{movement:{unknown:1}},{movement:{variation:{scale:'1'}}},{movement:{variation:{shared:1.2}}},{movement:{variation:{shared:-.1}}},{movement:{variation:{persist:1.2}}},{movement:{variation:{persist:-.1}}},{movement:{variation:{scale:-1}}},{movement:{attack:{ST:[1]}}},{decisions:{live:0}},{decisions:{pass:{scale:null}}},{shapes:{goals:{'4-4-2':50}}}])assert.equal(Engine.withPolicy(base,policy(bad)),null,JSON.stringify(bad));
});
test('a match plays on with the nets it began with, and the same way after a restart',()=>{
  const n=nets('m'),merged=Engine.withPolicy(base,policy({nets:n}));assert.ok(merged);
  const whole=configured(merged,()=>play(start()));assert.deepEqual(whole.playerNets,{movement:'movement-m',choice:'choice-m'});assert.equal(whole.phase,'final');
  assert.ok(whole.motion.to.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
  // Half way the app is closed and a newer policy arrives.
  const saved=configured(merged,()=>JSON.stringify(play(start(),3000))),newer=Engine.withPolicy(base,policy({nets:nets('n',.9)},3));
  const later=configured(newer,()=>{Engine.remember(policy({nets:n}));return play(JSON.parse(saved))});
  assert.deepEqual(later.score,whole.score);assert.equal(later.rng,whole.rng);assert.deepEqual(later.motion,whole.motion);
  // The nets do something, and a match without them is the one of old.
  const plain=play(start());assert.equal(plain.playerNets,undefined);assert.notDeepEqual(plain.motion,whole.motion);
  // A net that is gone leaves the match to the bundled models.
  const lost=JSON.parse(saved);lost.playerNets={movement:'gone',choice:'gone'};assert.equal(play(lost).phase,'final');
});
test('app, engine and films agree on what they can read',()=>{
  const swift=read('../Touchline/Sources.swift'),[,level,film]=swift.match(/static let level=(\d+),filmLevel=(\d+)/);
  assert.equal(+level,Engine.policyLevel);assert.equal(+film,+read('../Touchline/Resources/Film/body.js').match(/LEVEL=(\d+)/)[1]);
  const manifest=JSON.parse(read('../Models/manifest.json'));
  // Older apps read the top level: it must stay a policy they can install.
  assert.ok(manifest.requires<=10);if(manifest.match)assert.ok(manifest.match.requires<=Engine.policyLevel);
});
