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
  // Players run freely, so the slots show over ten minutes, not in one moment.
  let ahead=0,moments=0;const mirrored=s.half===2;
  while(s.elapsed<1200){
    Engine.advance(s,s.start+Math.max(s.next,s.elapsed+1));if(s.elapsed<420)continue;
    const x=id=>s.motion.to.find(p=>p.id===id)?.x;ahead+=(x(left)-x(striker))*(mirrored?-1:1);moments++;
  }
  // The former full-back now plays higher than the former striker.
  assert.ok(ahead/moments>10,String(ahead/moments));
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
test('out of position: the fitted curve lowers pass and duel skill, and it returns when he moves back',()=>{
  const s=game(),t=s.teams[0];
  assert.equal(s.positionVersion,1);
  const back=t.ids[2],striker=t.ids[10];
  const base={...t.squad[back].baseSkill};
  assert.ok(t.squad[back].skill.pass<=base.pass+1e-12);
  Engine.tactics(s,0,'lineup',{ids:swapped(t.ids,2,10)});
  const moved=t.squad[back];
  assert.ok(moved.skill.pass<base.pass-.005,'defender up front passes worse');
  assert.ok(moved.skill.work<base.work-.005,'and wins fewer duels');
  assert.ok(t.squad[striker].skill.work<t.squad[striker].baseSkill.work);
  const worst=Math.min(...s.positionModel.pass);
  assert.ok(base.pass-moved.skill.pass<=-worst+1e-12,'never more than the fitted curve');
  Engine.tactics(s,0,'lineup',{ids:swapped(t.ids,2,10)});
  assert.deepEqual(t.squad[back].skill,{...base,pass:base.pass+(t.squad[back].positionFit?.pass??0),work:base.work+(t.squad[back].positionFit?.duel??0),finish:base.finish*(1+(t.squad[back].positionFit?.pass??0)/.8)});
});
test('a match started before the position model keeps its players as they were',()=>{
  const s=game(),t=s.teams[0];
  delete s.positionVersion;
  const skill={...t.squad[t.ids[2]].skill};
  Engine.tactics(s,0,'lineup',{ids:swapped(t.ids,2,10)});
  assert.deepEqual(t.squad[t.ids[10]].skill,skill);
});
