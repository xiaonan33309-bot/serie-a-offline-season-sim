import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
import {gunzipSync} from 'node:zlib';
import test from 'node:test';
import '../Touchline/Resources/engine.js';

const resources=new URL('../Touchline/Resources/',import.meta.url);
const read=name=>JSON.parse(fs.readFileSync(new URL(name+'.json',resources)));
const league=read('season'),model=read('model'),kickoff=Date.parse('2026-10-31T17:00:00Z')/1000;
const f={...league.fixtures[0],status:'scheduled',kickoff};
const clubs=[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id));
const squads=clubs.map(c=>league.players.filter(p=>p.club===c.id)
  .map(p=>({...p,availability:'available',statsCovered:true})));
const args={f,clubs,players:squads,now:kickoff-86400,verified:true,controlled:0,seed:17391};
const entry=(hours,minutes)=>({kickoff:kickoff-hours*3600,minutes});
const profile=(entries,extra={})=>Engine.fitnessProfile({role:'MF',recentAppearances:entries,...extra},kickoff,args.now);

test('kickoff projection uses dated, visible appearances, confirmed zero and the actual birthday',()=>{
  assert.equal(profile(null).estimatedReadiness,null);
  assert.equal(profile([]).minutes7d,null);
  assert.equal(profile([entry(48,0)]).minutes7d,0);
  assert.equal(profile([entry(48,0)]).hoursSinceKickoff,null);
  const partial=profile([entry(48,0)],{recentAppearanceFixtures:3});
  assert.equal(partial.minutes7d,0);
  assert.equal(partial.estimatedReadiness,null);
  assert.equal(profile([entry(48,0)],{recentAppearanceFixtures:1}).estimatedReadiness,100);
  const mixed=profile([entry(72,90),entry(72,90),entry(144,30),entry(26,-1),entry(10,90),entry(0,90)]);
  assert.equal(mixed.observedGames,2);assert.equal(mixed.minutes7d,120);assert.equal(mixed.hoursSinceKickoff,72);
  assert.ok(mixed.estimatedReadiness<profile([entry(168,90)]).estimatedReadiness);
  assert.ok(profile([entry(72,15)]).estimatedReadiness>profile([entry(72,90)]).estimatedReadiness);
  assert.equal(profile([entry(72,90)],{birthDate:'2000-02-31'}).ageYears,null);
  const midnight=Date.parse('2026-10-31T23:00:00Z')/1000;
  assert.equal(Engine.fitnessProfile({birthDate:'1995-11-01'},midnight-1).ageYears,30);
  assert.equal(Engine.fitnessProfile({birthDate:'1995-11-01'},midnight).ageYears,31);
});

test('half-time substitution preserves exit energy and the replacement brings their own pre-match load',()=>{
  Engine.configure(model);
  const players=squads.map(team=>team.map(p=>({...p,recentAppearances:[entry(72,90)]})));
  const s=Engine.make({...args,players}),t=s.teams[0];
  while(s.phase==='playing'&&s.half===1)Engine.advance(s,s.start+s.next);
  assert.equal(s.phase,'break');
  const out=t.ids[5],sub=t.bench.find(id=>t.squad[id].role!=='GK');
  const departing=Engine.matchFitness(t.squad[out]),fresh=Engine.matchFitness(t.squad[sub]);
  assert.ok(departing<fresh&&fresh<100);
  Engine.tactics(s,0,'sub',[{out,in:sub}]);
  const checkpoint=JSON.parse(JSON.stringify(s));
  Engine.advance(s,s.start+10800);
  Engine.advance(checkpoint,checkpoint.start+10800);
  assert.equal(s.phase,'final');
  assert.deepEqual(s.events,checkpoint.events);
  assert.deepEqual(Engine.report(s),Engine.report(checkpoint));
  const rows=Engine.report(s);
  assert.equal(rows.find(p=>p.id===out).fitnessAtExit,departing);
  assert.equal(rows.find(p=>p.id===sub).fitnessAtEntry,fresh);
  assert.ok(rows.find(p=>p.id===sub).fitnessAtExit<fresh);
  assert.ok(rows.filter(p=>!p.appeared).every(p=>p.fitnessAtExit===undefined));
});

test('age changes the cost of a fast run; a dead-ball interval relieves short-term exertion',()=>{
  Engine.configure(model);
  const s=Engine.make(args);
  Engine.advance(s,s.start);
  const id=s.motion.to.find(m=>m.side===0&&!m.keeper).id;
  function stepAt(speed,birthDate) {
    const players=squads.map(team=>team.map(p=>p.id===id?{...p,birthDate}:p));
    const game=Engine.make({...args,players});
    Engine.advance(game,game.start);
    const marker=game.motion.to.find(m=>m.id===id);
    marker.vx=speed;marker.vy=0;
    Engine.advance(game,game.start+game.next);
    return game.teams[0].squad[id].fitness;
  }
  const ages=['2005-01-01','1991-01-01'];
  const [walkYoung,walkOlder]=ages.map(birth=>stepAt(2,birth));
  const [runYoung,runOlder]=ages.map(birth=>stepAt(6.5,birth));
  assert.equal(walkYoung.sustained,walkOlder.sustained);
  assert.equal(walkYoung.burst,walkOlder.burst);
  assert.ok(runOlder.sustained>runYoung.sustained&&runYoung.sustained>walkYoung.sustained);
  assert.ok(runOlder.burst>runYoung.burst&&runYoung.burst>walkYoung.burst);

  while(s.phase==='playing'&&!s.referee.waiting)Engine.advance(s,s.start+s.next);
  assert.ok(s.referee.waiting);
  const active=s.motion.to.map(m=>s.teams[m.side].squad[m.id].fitness);
  assert.ok(active.some(f=>f.burst>0));
  const before=active.map(f=>[f.sustained,f.burst]);
  Engine.advance(s,s.start+s.next);
  for(const [i,f] of active.entries()){
    assert.equal(f.sustained,before[i][0]);
    assert.ok(f.burst<=before[i][1]);
  }
});

test('a suspended match from the previous release finishes with identical actions and reports',()=>{
  const archive=JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/fitness-baseline.json.gz',import.meta.url))));
  const context={};runInNewContext(archive['engine.js'],context);
  const old=context.Engine;old.configure(JSON.parse(archive['model.json']));
  const s=old.make(args);
  old.advance(s,s.start+2400);
  const restored=JSON.parse(JSON.stringify(s));
  assert.equal(restored.fitnessVersion,undefined);
  old.advance(s,s.start+10800);
  Engine.configure(model);Engine.advance(restored,restored.start+10800);
  assert.equal(JSON.stringify(restored.events),JSON.stringify(s.events));
  assert.equal(JSON.stringify(Engine.report(restored)),JSON.stringify(old.report(s)));
});
