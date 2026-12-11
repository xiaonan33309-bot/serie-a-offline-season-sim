import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';

const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const league=read('season');
Engine.configure(read('model'));
const fixture={...league.fixtures[0],kickoff:100000,status:'scheduled'};
const clubs=[fixture.home,fixture.away].map(id=>league.clubs.find(team=>team.id===id));
const players=clubs.map(team=>league.players.filter(p=>p.club===team.id).map(p=>({...p,statsCovered:true,availability:'available'})));
const game=()=>Engine.make({f:fixture,clubs,players,seed:411,verified:true,controlled:0,now:99800,incidentVersion:1});
const swapped=(ids,a,b)=>{const next=ids.slice();[next[a],next[b]]=[next[b],next[a]];return next};

test('the manager swaps two outfield players and the pitch follows the new slots',()=>{
  const s=game(),t=s.teams[0];
  Engine.advance(s,s.start+300);
  const [left,striker]=[t.ids[1],t.ids[10]],slots=Engine.slots(t.shape);
  Engine.tactics(s,0,'lineup',{ids:swapped(t.ids,1,10)});
  assert.equal(t.ids[1],striker);assert.equal(t.ids[10],left);assert.equal(t.subs,0);assert.equal(t.windows,0);
  Engine.advance(s,s.start+600);
  const marker=id=>s.motion.to.find(p=>p.id===id);
  // Attacking direction flips by half; the former full-back now plays higher than the former striker.
  assert.ok(Math.abs(marker(left).x-marker(striker).x)>10);
  assert.ok(slots[10].x>slots[1].x);
});
test('shape and positions change together; the goalkeeper slot and the set of players are fixed',()=>{
  const s=game(),t=s.teams[0];
  const ids=t.ids.slice();
  Engine.tactics(s,0,'lineup',{shape:'3-5-2',ids:swapped(ids,2,6)});
  assert.equal(t.shape,'3-5-2');assert.equal(t.ids[2],ids[6]);
  assert.throws(()=>Engine.tactics(s,0,'lineup',{ids:swapped(t.ids,0,5)}),/formation/);
  const stranger=t.bench[0];
  assert.throws(()=>Engine.tactics(s,0,'lineup',{ids:t.ids.map((id,i)=>i===4?stranger:id)}),/formation/);
  assert.throws(()=>Engine.tactics(s,0,'lineup',{ids:t.ids.map((id,i)=>i===4?t.ids[5]:id)}),/formation/);
  assert.throws(()=>Engine.tactics(s,0,'lineup',{shape:'2-2-6',ids:t.ids}),/formation/);
  assert.throws(()=>Engine.tactics(s,1,'lineup',{ids:s.teams[1].ids}),/control/);
});
test('a dismissal stays a vacancy and an injury vacancy moves with its slot',()=>{
  const s=game(),t=s.teams[0];
  const sent=t.ids[3],hurt=t.ids[7];
  t.ids[3]=null;
  t.ids[7]=null;t.injuryVacancies[hurt]=7;
  const view=t.ids.slice();view[7]=hurt;
  Engine.tactics(s,0,'lineup',{ids:swapped(swapped(view,3,9),7,10)});
  assert.equal(t.ids[9],null);assert.equal(t.ids[10],null);assert.equal(t.injuryVacancies[hurt],10);
  assert.ok(!t.ids.includes(sent));
  const sub=t.bench.find(id=>t.squad[id].role!=='GK');
  Engine.tactics(s,0,'sub',[{out:hurt,in:sub}]);
  assert.deepEqual(s.pending[0],[{out:hurt,in:sub}]);
});
test('a substitution queued before a position change enters the slot its player moved to',()=>{
  const s=game(),t=s.teams[0];
  const out=t.ids[2],sub=t.bench.find(id=>t.squad[id].role!=='GK');
  Engine.tactics(s,0,'lineup',{ids:swapped(t.ids,2,8)});
  Engine.tactics(s,0,'sub',[{out,in:sub}]);
  while(s.pending[0]&&s.phase==='playing')Engine.advance(s,s.start+s.next);
  assert.equal(t.ids[8],sub);
});
