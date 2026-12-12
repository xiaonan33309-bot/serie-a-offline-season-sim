import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';

const resource=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
Engine.configure(resource('model'));
const day=86400;
// Ten weekly fixtures of club A.
const fixtures=Array.from({length:10},(_,i)=>({id:'F'+i,home:i%2?'B':'A',away:i%2?'A':'B',kickoff:1e9+i*7*day,status:'scheduled'}));
const row=(id,stats={},extra={})=>({id,club:'A',role:'MF',en:id,stats:{yellow:0,red:0,injuries:0,...stats},started:true,appeared:true,entered:0,exited:null,...extra});
const run=(fixture,simulated={},bookings={})=>Engine.seasonConsequences({club:'A',fixture,fixtures,simulated,bookings});

test('a dismissal in a simulated match bans the player for the next fixture only',()=>{
  const simulated={F0:[row('p',{red:1,yellow:1})]};
  assert.equal(run('F1',simulated).p.seasonAbsence,'suspended');
  assert.equal(run('F1',simulated).p.bannedMatches,1);
  assert.equal(run('F2',simulated).p?.seasonAbsence,undefined);
  // The yellow before the sending-off does not count towards the total.
  assert.equal(run('F2',simulated).p.seasonYellows,undefined);
});

test('the fifth caution bans the player; real bookings count for fixtures not simulated',()=>{
  const simulated={F0:[row('p',{yellow:1})],F1:[row('p',{yellow:1})],F3:[row('p',{yellow:1})]};
  const bookings={F2:{events:[{club:'A',playerID:'p',type:'yellow'},{club:'B',playerID:'q',type:'yellow'}]}};
  fixtures[2].status='final';
  assert.equal(run('F4',simulated,bookings).p.seasonYellows,4);
  assert.equal(run('F4',simulated,bookings).p.seasonAbsence,undefined);
  simulated.F4=[row('p',{yellow:1})];
  const next=run('F5',simulated,bookings);
  assert.equal(next.p.seasonAbsence,'suspended');assert.equal(next.p.seasonYellows,5);
  assert.equal(run('F6',simulated,bookings).p.seasonAbsence,undefined);
  assert.equal(next.q,undefined);
  fixtures[2].status='scheduled';
});

test('only earlier fixtures count, whatever order they were simulated in',()=>{
  const simulated={F5:[row('p',{red:1})]};
  assert.equal(run('F3',simulated).p,undefined);
  assert.equal(run('F6',simulated).p.seasonAbsence,'suspended');
});

test('an injury that forces a player off keeps them out for a lay-off drawn from the UEFA severity mix',()=>{
  const days=[];
  for(let i=0;i<4000;i++){
    const id='p'+i,out=run('F1',{F0:[row(id,{injuries:1},{injury:'withdrawn',exited:30})]})[id];
    const later=Engine.seasonConsequences({club:'A',fixture:'F9',fixtures,simulated:{F0:[row(id,{injuries:1},{injury:'withdrawn',exited:30})]}})[id];
    days.push(out?.seasonAbsence==='injured'?Math.round((out.absentUntil-fixtures[0].kickoff)/day):later?.absentUntil?Math.round((later.absentUntil-fixtures[0].kickoff)/day):0);
  }
  // F1 is 7 days later: 1-7 day lay-offs (42%) are back, the rest miss it.
  const missed=days.filter(d=>d>7).length/days.length;
  assert.ok(Math.abs(missed-.58)<.03,String(missed));
  // Repeatable: the same match always gives the same lay-off.
  const once=run('F1',{F0:[row('x',{injuries:1},{injury:'withdrawn',exited:30})]});
  assert.deepEqual(once,run('F1',{F0:[row('x',{injuries:1},{injury:'withdrawn',exited:30})]}));
});

test('simulated minutes feed the next fixture\'s fitness, and absent players cannot be picked',()=>{
  // Report entry and exit times are match seconds; minutes come from the report's own count.
  const simulated={F0:[row('p',{minutes:62},{entered:0,exited:3700}),row('s',{minutes:20},{started:false,entered:4200,exited:null}),
    row('u',{},{started:false,appeared:false,entered:null})]};
  const effect=run('F1',simulated);
  assert.deepEqual(effect.p.simulatedAppearances.map(a=>a.minutes),[62]);
  assert.deepEqual(effect.s.simulatedAppearances.map(a=>a.minutes),[20]);
  // An unused substitute's rest replaces a real appearance on the same date.
  assert.deepEqual(effect.u.simulatedAppearances.map(a=>a.minutes),[0]);
  const at=fixtures[1].kickoff,f0=fixtures[0].kickoff;
  const rested=Engine.fitnessProfile({role:'MF',recentAppearances:[{kickoff:f0,minutes:90}],simulatedAppearances:effect.u.simulatedAppearances},at,f0+day);
  const worked=Engine.fitnessProfile({role:'MF',recentAppearances:[{kickoff:f0,minutes:90}]},at,f0+day);
  assert.ok(rested.estimatedReadiness>worked.estimatedReadiness,`${rested.estimatedReadiness} ${worked.estimatedReadiness}`);
  const kickoff=fixtures[1].kickoff;
  const tired=Engine.fitnessProfile({role:'MF',simulatedAppearances:[{kickoff:kickoff-3*day,minutes:90}]},kickoff,kickoff-30*day);
  const fresh=Engine.fitnessProfile({role:'MF',simulatedAppearances:[{kickoff:kickoff-13*day,minutes:90}]},kickoff,kickoff-30*day);
  assert.ok(tired.estimatedReadiness<fresh.estimatedReadiness,`${tired.estimatedReadiness} ${fresh.estimatedReadiness}`);
  const season=resource('season');
  const club=season.clubs[0].id,players=season.players.filter(p=>p.club===club).map(p=>({...p,availability:'available',statsCovered:true}));
  const best=Engine.lineup(players,'4-3-3');
  const without=Engine.lineup(players.map(p=>p.id===best[5]?{...p,seasonAbsence:'suspended'}:p),'4-3-3');
  assert.ok(!without.includes(best[5]));
});

test('postponed fixtures serve no ban, date-only fixtures count, stale booking reports are ignored, omitted players rest',()=>{
  const list=[
    {id:'G0',home:'A',away:'B',kickoff:null,day:'2026-11-01',status:'final',score:[1,0]},
    {id:'G1',home:'B',away:'A',kickoff:null,day:'2026-11-08',status:'postponed'},
    {id:'G2',home:'A',away:'B',kickoff:null,day:'2026-11-15',status:'unconfirmed'},
    {id:'G3',home:'B',away:'A',kickoff:null,day:'2026-11-22',status:'unconfirmed'}];
  const go=(fixture,simulated={},bookings={},squad)=>Engine.seasonConsequences({club:'A',fixture,fixtures:list,simulated,bookings,squad});
  const red={G0:{score:[1,0],events:[{club:'A',playerID:'p',type:'red'}]}};
  assert.equal(go('G2',{},red).p.seasonAbsence,'suspended');
  assert.equal(go('G3',{},red).p?.seasonAbsence,undefined);
  const stale={G0:{score:[2,0],events:[{club:'A',playerID:'p',type:'red'}]}};
  assert.equal(go('G2',{},stale).p,undefined);
  const effect=go('G3',{G2:[row('x',{minutes:90})]},{},['x','rested']);
  assert.deepEqual(effect.rested.simulatedAppearances.map(a=>a.minutes),[0]);
  assert.deepEqual(effect.x.simulatedAppearances.map(a=>a.minutes),[90]);
});
