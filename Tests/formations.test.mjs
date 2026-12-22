import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const league=read('season');
Engine.configure(read('model'));
const fixture={...league.fixtures[0],kickoff:100000,status:'scheduled'};
const clubs=[fixture.home,fixture.away].map(id=>league.clubs.find(team=>team.id===id));
const players=clubs.map(team=>league.players.filter(p=>p.club===team.id).map(p=>({...p,statsCovered:true,availability:'available'})));
const game=(drafts,seed=411)=>Engine.make({f:fixture,clubs,players,seed,verified:true,controlled:0,now:99800,incidentVersion:1,drafts});
const lineRoles=shape=>{
  const lines=shape.split('-').map(Number);
  return ['GK',...lines.flatMap((n,i)=>Array(n).fill(i===0?'DF':i===lines.length-1?'FW':'MF'))];
};
// 4-3-3 with the right-back pushed up as a wing-back and the left winger dropped into midfield.
const board=()=>{
  const layout=Engine.slots('4-3-3').map(slot=>[slot.x,slot.y]);
  layout[4]=[52,60];layout[8]=[56,9];
  return layout;
};

test('every formation has a goalkeeper and ten outfield slots whose lines match its name',()=>{
  assert.ok(Engine.formations.length>=20);
  for(const shape of Engine.formations){
    const slots=Engine.slots(shape);
    assert.equal(slots.length,11,shape);
    assert.deepEqual(slots.map(slot=>slot.role),lineRoles(shape),shape);
    assert.deepEqual(slots[0],{role:'GK',x:5,y:34});
    for(const slot of slots.slice(1))assert.ok(slot.x>20&&slot.x<85&&slot.y>0&&slot.y<68,shape);
  }
});
test('each new formation picks a full eleven and plays a whole match',()=>{
  for(const [i,shape] of Engine.formations.slice(6).entries()){
    const s=game([{shape},{shape:Engine.formations[6+(i+3)%(Engine.formations.length-6)]}],500+i);
    const t=s.teams[0];
    assert.equal(new Set(t.ids).size,11,shape);
    assert.equal(t.squad[t.ids[0]].role,'GK');
    Engine.advance(s,s.start+9000);
    assert.equal(s.phase,'final',shape);
  }
});
test('a one-man midfield line asks for a central player, not a wide one',()=>{
  const s=game([{shape:'4-1-4-1'},{}]),t=s.teams[0];
  const holder=t.squad[t.ids[5]];
  assert.equal(holder.role,'MF');
  const fit=Engine.positionFit(s.positionModel,{...holder,providerPosition:{slot:'DM'}},'4-1-4-1',5);
  const wide=Engine.positionFit(s.positionModel,{...holder,providerPosition:{slot:'LW'}},'4-1-4-1',5);
  assert.ok(fit.distance<wide.distance);
});
test('a hand-placed board starts the match, keeps the keeper fixed and is clamped to the pitch',()=>{
  const layout=board();layout[0]=[60,10];layout[9]=[130,-20];
  const s=game([{shape:'4-3-3',layout},{}]),t=s.teams[0];
  assert.deepEqual(t.layout[0],[5,34]);
  assert.deepEqual(t.layout[9],[90,2]);
  const slots=Engine.slots(t.shape,t.layout);
  assert.equal(slots[4].role,'MF');assert.equal(slots[8].role,'MF');assert.equal(slots[9].role,'FW');
  // Without a layout the side is unchanged.
  assert.equal(game([{shape:'4-3-3'},{}]).teams[0].layout,undefined);
});
test('dragged slots move the players on the pitch and change the out-of-position cost',()=>{
  const plain=game([{shape:'4-3-3'},{}]),moved=game([{shape:'4-3-3',ids:plain.teams[0].ids,layout:board()},{}]);
  assert.deepEqual(moved.teams[0].ids,plain.teams[0].ids);
  const back=plain.teams[0].ids[4];
  const at=s=>s.motion.to.find(p=>p.id===back);
  Engine.advance(plain,plain.start+1);Engine.advance(moved,moved.start+1);
  // Attacking towards +x in the first half: the pushed-up full-back stands well ahead of his old spot.
  assert.ok(Math.abs(at(moved).x-at(plain).x)>12);
  const p=moved.teams[0].squad[back];
  const home=Engine.positionFit(moved.positionModel,p,'4-3-3',4);
  const pushed=Engine.positionFit(moved.positionModel,p,'4-3-3',4,moved.teams[0].layout);
  assert.ok(pushed.distance>home.distance);
});
test('the manager drags slots during a match; a new shape or a null layout returns to the plain board',()=>{
  const s=game([{shape:'4-3-3'},{}]),t=s.teams[0];
  Engine.advance(s,s.start+300);
  Engine.tactics(s,0,'lineup',{ids:t.ids,layout:board()});
  assert.deepEqual(t.layout[4],[52,60]);assert.equal(t.subs,0);
  // The same command without a layout keeps the board.
  Engine.tactics(s,0,'lineup',{ids:t.ids.slice()});
  assert.ok(t.layout);
  Engine.tactics(s,0,'lineup',{ids:t.ids,layout:null});
  assert.equal(t.layout,undefined);
  Engine.tactics(s,0,'lineup',{ids:t.ids,layout:board()});
  const before=t.ids.slice();
  Engine.tactics(s,0,'shape','4-1-4-1');
  assert.equal(t.layout,undefined);assert.equal(t.ids[0],before[0]);
  assert.deepEqual(t.ids.slice().sort(),before.slice().sort());
  assert.throws(()=>Engine.tactics(s,0,'lineup',{ids:t.ids,layout:[[1,2]]}),/formation/);
  assert.throws(()=>Engine.tactics(s,0,'lineup',{ids:t.ids,layout:board().map((p,i)=>i===3?['x',1]:p)}),/formation/);
  Engine.tactics(s,0,'lineup',{shape:'3-4-2-1',ids:t.ids,layout:board()});
  assert.equal(t.shape,'3-4-2-1');assert.ok(t.layout);
  Engine.advance(s,s.start+9000);
  assert.equal(s.phase,'final');
});
test('the device sends the board with the team and keeps it through save and restore',()=>{
  const s=game([{shape:'4-2-3-1',layout:board()},{}]);
  const raw=JSON.stringify(s);
  const id=Device.restore(raw);
  const view=Device.tick(id,s.start+60);
  assert.deepEqual(view.teams[0].layout,s.teams[0].layout);
  const slots=Device.board('4-2-3-1',s.teams[0].layout);
  assert.equal(slots.length,11);assert.equal(slots[4].x,52);
  assert.deepEqual(Device.board('4-1-2-1-2').map(slot=>slot.role),lineRoles('4-1-2-1-2'));
  const fits=Device.positionFits(id,0,'4-2-3-1',s.teams[0].ids,s.teams[0].layout);
  assert.equal(fits.length,11);
  const picked=Device.draft(players[0],'4-3-3',[],board());
  assert.equal(new Set(picked).size,11);
});

test('every board has goal offsets and they reach the strength plan (model.shapeModel)',()=>{
  const model=read('model'),goals=model.shapeModel?.goals;
  assert.equal(model.shapeModel?.version,1);
  for(const shape of Engine.formations){
    assert.ok(goals[shape],shape);
    assert.ok(Math.abs(goals[shape].own)<=2.6&&Math.abs(goals[shape].opponent)<=1,shape);
  }
  assert.deepEqual(goals['4-3-3'],{own:0,opponent:0});
  const strength={goals:[1.4,1.2],probs:[.45,.27,.28]};
  const plain=Engine.make({f:fixture,clubs,players,seed:9,verified:true,now:99800,strength,drafts:[{shape:'4-3-3'},{shape:'4-3-3'}]});
  assert.equal(plain.strengthPlan.shapeOffset,undefined);
  const g=Engine.make({f:fixture,clubs,players,seed:9,verified:true,now:99800,strength,drafts:[{shape:'4-2-3-1'},{shape:'3-4-3'}]});
  const off=(s,k)=>goals[s][k],want=[Math.exp(-(off('4-2-3-1','own')+off('3-4-3','opponent'))),Math.exp(-(off('3-4-3','own')+off('4-2-3-1','opponent')))];
  // Each side's plan moves the way its board's offset says.
  for(const side of [0,1])assert.equal(Math.sign(g.strengthPlan.shot[side]-plain.strengthPlan.shot[side]),Math.sign(want[side]-1));
});

test('a board changed during play moves the plan as if the match had kicked off on it',()=>{
  const strength={goals:[1.4,1.2],probs:[.45,.27,.28]};
  const make=shape=>Engine.make({f:fixture,clubs,players,seed:9,verified:true,controlled:0,now:99800,strength,drafts:[{shape},{shape:'4-3-3'}]});
  const s=make('4-3-3');Engine.advance(s,100100);
  Engine.tactics(s,0,'shape','4-2-3-1');
  const fresh=make('4-2-3-1').strengthPlan;
  for(const k of ['shot','finish'])s.strengthPlan[k].forEach((v,i)=>assert.ok(Math.abs(v-fresh[k][i])<1e-9,k));
  Engine.tactics(s,0,'shape','4-3-3');
  const back=make('4-3-3').strengthPlan;
  s.strengthPlan.shot.forEach((v,i)=>assert.ok(Math.abs(v-back.shot[i])<1e-9));
});
