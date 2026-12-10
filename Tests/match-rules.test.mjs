import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';

const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const league=read('season');
const model=read('model');Engine.configure(model);
const fixture={...league.fixtures[0],kickoff:100000,status:'scheduled'};
const clubs=[fixture.home,fixture.away].map(id=>league.clubs.find(team=>team.id===id));
const players=clubs.map(team=>league.players.filter(p=>p.club===team.id).map(p=>({...p,statsCovered:true,availability:'available'})));
function game(){
  return Engine.make({f:fixture,clubs,players,seed:411,verified:true,controlled:0,now:99800});
}
function secondHalfAt(minute){
  const s=game();
  s.half=2;s.inHalf=minute*60;s.play=2700+s.inHalf;s.elapsed=s.next=s.play+900;
  return s;
}
test('the board announces each half independently; delays in added time extend the clock in seconds',()=>{
  const s=secondHalfAt(45);
  s.referee.lost=607;s.referee.delay=23;
  Engine.advance(s,s.start+s.elapsed);
  const board=s.events.at(-1);
  assert.deepEqual([board.kind,board.minute,board.added,board.minimum,s.added],['addedTime',90,0,10,600]);
  assert.equal(s.referee.waiting,true);
  Engine.advance(s,s.start+s.next);
  assert.equal(s.referee.lost,630);
  assert.equal(s.halfEnd,2700+630);
  Engine.advance(s,s.start+10000);
  assert.equal(s.phase,'final');
  assert.equal(s.inHalf,2700+s.referee.lost);
  assert.equal(s.events.filter(e=>e.kind==='addedTime').length,1);
});
test('a delay crossing 45 minutes is counted as it occurs; interval substitutions add no lost seconds',()=>{
  const s=game();
  s.inHalf=s.play=s.next=s.elapsed=2696;s.referee.lost=59;s.referee.delay=14;
  Engine.advance(s,s.start+2700);
  assert.equal(s.referee.lost,63);assert.equal(s.added,60);
  Engine.advance(s,s.start+2710);assert.equal(s.referee.lost,73);
  while(s.phase==='playing')Engine.advance(s,s.start+s.next);
  assert.equal(s.phase,'break');assert.equal(s.next-s.elapsed,900);
  const t=s.teams[0],incoming=t.bench.find(id=>t.squad[id].role!=='GK');
  Engine.tactics(s,0,'sub',[{out:t.ids[2],in:incoming}]);
  assert.equal(s.referee.delay,0);assert.equal(t.windows,0);
  Engine.advance(s,s.start+s.next);
  assert.equal(s.half,2);assert.equal(s.referee.lost,0);assert.equal(s.added,null);
});
test('an end-of-half penalty must be taken before the whistle, with no post-whistle kickoff',()=>{
  const s=secondHalfAt(45);
  s.restart='penalty';s.referee.delay=8;s.assist=s.teams[0].ids[3];
  Engine.advance(s,s.start+s.elapsed+8);
  assert.equal(s.phase,'playing');assert.equal(s.referee.lastKick,true);
  Engine.advance(s,s.start+s.next);
  assert.equal(s.phase,'final');
  assert.equal(s.events.at(-1).kind,'full');
  assert.ok(['goal','miss','save'].includes(s.events.at(-2).kind));
  assert.equal(s.events.filter(e=>e.kind==='kickoff').length,1);
  assert.equal(s.teams[0].squad[s.teams[0].ids[3]].stats.assists,0);
});
test('formation previews and changes preserve personnel, a dismissal vacancy, and the keeper',()=>{
  const s=game(),team=s.teams[0];team.ids[6]=null;
  const before=team.ids.slice(),bench=team.bench.slice();
  const expected=Engine.reshape(team.shape,'5-3-2',before,Object.values(team.squad));
  Engine.tactics(s,0,'shape','5-3-2');
  assert.deepEqual(team.ids,expected);assert.equal(team.ids[0],before[0]);
  assert.deepEqual(team.ids.slice().sort(),before.slice().sort());assert.deepEqual(team.bench,bench);
  assert.equal(team.ids.filter(Boolean).length,10);
  const legacy=game();delete legacy.rulesVersion;delete legacy.referee;
  const originalOrder=legacy.teams[0].ids.slice();
  Engine.tactics(legacy,0,'shape','5-3-2');
  assert.equal(legacy.teams[0].shape,'5-3-2');assert.deepEqual(legacy.teams[0].ids,originalOrder);
  Engine.advance(legacy,legacy.start+9000);
  assert.equal(legacy.phase,'final');assert.equal(legacy.events.some(e=>e.kind==='addedTime'),false);
});
test('possession changes attacking width and the AI uses the score when grouping its changes',()=>{
  const opening=game();
  const width=side=>{
    const forwards=opening.teams[side].ids.slice(8);
    const y=opening.motion.to.filter(p=>forwards.includes(p.id)).map(p=>p.y);
    return Math.max(...y)-Math.min(...y);
  };
  assert.ok(width(0)-width(1)>6);
  const s=secondHalfAt(17);s.controlled=-1;s.score=[2,0];s.deadAfter=true;
  Engine.advance(s,s.start+s.elapsed);
  assert.deepEqual(s.teams.map(t=>t.subs),[1,2]);
  assert.deepEqual(s.teams.map(t=>t.windows),[1,1]);
  assert.equal(s.referee.delay,30);
});

// Pick a deterministic RNG state that produces a foul and the desired sanction on the next action.
function foulState(straight,cautions){
  for(let seed=1;seed<1000000;seed++){
    let v=seed;const draw=()=>{v^=v<<13;v^=v>>>17;v^=v<<5;return (v>>>0)/4294967296};
    draw();draw();if(draw()>=.03*(cautions ? .5 : 1))continue;
    const severity=draw();
    // The straight-red threshold is model.playTypes.tactics.straightRed (games with play types).
    const red=model.playTypes?.tactics?.straightRed??.0032;
    if(straight?severity<red:severity>=red&&severity<.148)return seed;
  }
  throw Error('No test seed');
}
function foulBy(index,{straight=false,cautions=0,shortHanded=false}={}){
  const s=game(),op=s.teams[1],id=op.ids[index];
  // foulState counts the random draws of the earlier decision rules (one for the duration).
  s.decisionVersion=3;delete s.process;
  if(shortHanded)for(const slot of [7,8,9,10])op.ids[slot]=null;
  op.squad[id].stats.yellow=cautions;
  for(const p of s.motion.to.filter(p=>p.side===1)){
    p.x=p.id===id?52.5:89;p.y=p.id===id?34:15;
  }
  s.rng=foulState(straight,cautions);
  Engine.advance(s,s.start);
  assert.ok(s.pendingCard);assert.ok(op.ids.includes(id));
  Engine.advance(s,s.start+s.next);
  return {s,op,id};
}
test('a second caution is shown before red; a direct red never adds a yellow; keepers can be sent off',()=>{
  const second=foulBy(2,{cautions:1});
  const cards=second.s.events.filter(e=>['yellow','red'].includes(e.kind));
  assert.deepEqual(cards.map(e=>e.kind),['yellow','red']);
  assert.equal(cards[0].time,cards[1].time);assert.equal(cards[1].reason,'secondYellow');
  assert.equal(second.op.squad[second.id].stats.yellow,2);assert.equal(second.op.ids.includes(second.id),false);
  const direct=foulBy(0,{straight:true});
  assert.equal(direct.s.events.find(e=>e.kind==='red').reason,'straight');
  assert.equal(direct.op.squad[direct.id].stats.yellow,0);
  assert.equal(direct.op.ids.filter(Boolean).length,10);
  assert.ok(direct.op.ids[0]&&direct.op.ids[0]!==direct.id);
});
test('below seven players the game stops immediately without a full-time result or further commands',()=>{
  const {s,op,id}=foulBy(1,{cautions:1,shortHanded:true});
  assert.equal(s.phase,'abandoned');assert.equal(op.ids.filter(Boolean).length,6);
  assert.equal(s.motion.to.some(p=>p.id===id),false);
  assert.equal(s.events.at(-1).kind,'abandoned');
  const frozen=JSON.stringify(s);Engine.advance(s,s.start+9000);assert.equal(JSON.stringify(s),frozen);
  assert.throws(()=>Engine.tactics(s,0,'shape','4-4-2'),/control/);
});
