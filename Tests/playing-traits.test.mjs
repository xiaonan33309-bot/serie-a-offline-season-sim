import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {runInNewContext} from 'node:vm';
import '../Touchline/Resources/engine.js';

const read=file=>JSON.parse(readFileSync(new URL(file,import.meta.url)));
const model=read('../Touchline/Resources/model.json'),season=read('../Touchline/Resources/season.json');
Engine.configure(model);
const stats={minutes:1800,shots:76,completed:680,passes:800,dribbleAttempts:105,longPasses:70,crosses:74,keyPasses:36,interceptions:38};
const rated=(p={})=>Engine.playerProfile({role:'FW',stats,...p}).traits;
const f={...season.fixtures[0],kickoff:1_800_000_000,status:'scheduled'};
const clubs=[f.home,f.away].map(id=>season.clubs.find(c=>c.id===id));
const players=clubs.map(c=>season.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',stats:{...stats}})));
const input={f,clubs,players,now:f.kickoff-1800,verified:true,seed:122301,controlled:0};

test('playing styles require covered events, valid denominators and comparable positional definitions',()=>{
  assert.deepEqual(model.traitPriors,read('../docs/player-trait-priors.json').roleBaselines);
  assert.deepEqual(rated({stats:{...stats,minutes:449}}),[]);
  assert.deepEqual(rated({stats:{minutes:900,goals:10,assists:6}}),[]);
  const measured=rated(),kinds=measured.map(t=>t.kind);
  assert.equal(kinds.length,5);
  const shots=measured.find(t=>t.kind==='shotVolume');
  assert.equal(shots.rate,3.8);assert.equal(shots.referenceSource,'historical');
  const own=rated({traitReference:{chanceCreation:1,interceptionFrequency:1.8}});
  assert.equal(own.length,7);
  assert.equal(own.find(t=>t.kind==='chanceCreation').referenceSource,'league');
  assert.equal(own.find(t=>t.kind==='interceptionFrequency').baseline,1.8);
  assert.equal(rated({role:'GK'}).length,2);
  const missing=rated({stats:{minutes:900,passes:25,completed:26,dribbleAttempts:0,crosses:-1,longPasses:2.5}});
  assert.deepEqual(missing.map(t=>t.kind),['dribbleFrequency']);assert.equal(missing[0].direction,'low');
  assert.deepEqual(rated({en:'Another name',countries:{citizenships:[]},birthDate:'1990-12-01'}),measured);
});

test('current-league references pool explicit totals and minutes once per player and require broad coverage per field',()=>{
  const pool=Array.from({length:30},(_,i)=>({
    providerID:i+1,id:'p'+i,statsCovered:true,club:'c'+(i%12),role:'MF',
    stats:{minutes:i===0?1800:900,interceptions:i===0?60:10,...(i<18?{keyPasses:5}:{})}
  }));
  const withRate=Engine.applyTraitReferences([pool[0]],[...pool,pool[0]])[0];
  const observed=withRate.profile.traits.find(t=>t.kind==='interceptionFrequency');
  assert.equal(observed.baseline,90*(60+29*10)/(1800+29*900));
  assert.equal(observed.referenceSource,'league');
  assert.ok(!withRate.profile.traits.some(t=>t.kind==='chanceCreation'));
  const narrow=Engine.applyTraitReferences([withRate],pool.map(p=>({...p,club:'one'})))[0];
  assert.equal(narrow.traitReference,null);
  assert.deepEqual(narrow.profile.traits,[]);
});

test('automatic wide slots use registered positions; an explicit lineup retains the manager’s selection',()=>{
  const make=(number,role,slot)=>({id:'p'+number,en:'Player '+number,number,role,stats:{minutes:700},positionEvidence:slot?[{slot}]:[]});
  const team=[make(1,'GK'),make(2,'DF','RB'),make(3,'DF','CB'),make(4,'DF','CB'),make(5,'DF','LB'),
    make(6,'MF','CM'),make(7,'MF','DM'),make(8,'MF','CM'),make(9,'FW','CF'),make(10,'FW','RW'),make(11,'FW','LW')];
  const lineup=Engine.lineup(team,'4-3-3');
  assert.deepEqual([lineup[1],lineup[4],...lineup.slice(8)],['p5','p2','p11','p9','p10']);
  const manual=[...lineup];[manual[1],manual[4]]=[manual[4],manual[1]];
  assert.deepEqual(Engine.lineup(team,'4-3-3',manual),manual);
  team[1].providerPosition={slot:'LB'};team[4].providerPosition={slot:'RB'};
  assert.deepEqual(Engine.lineup(team,'4-3-3').slice(1,5),manual.slice(1,5));
});

test('frozen player decisions survive substitutions and a model replacement; action counts reconcile',()=>{
  const game=Engine.make(input);
  const data=game.teams[0].squad[game.teams[0].ids[9]];
  assert.ok(data.playingTraits.dribbleFrequency>0);assert.ok(data.matchStyle.shoot>1);
  const team=game.teams[0],sub=team.bench.find(id=>team.squad[id].role!=='GK');
  while(game.phase==='playing'&&game.half===1)Engine.advance(game,game.start+game.next);
  Engine.tactics(game,0,'sub',[{out:team.ids[9],in:sub}]);
  const restored=structuredClone(game);
  Engine.advance(game,game.start+10800);
  try{
    Engine.configure({...model,traitPriors:undefined});
    Engine.advance(restored,restored.start+10800);
    assert.deepEqual(restored.events,game.events);assert.deepEqual(Engine.report(restored),Engine.report(game));
  }finally{Engine.configure(model)}
  const totals=Engine.report(game).map(p=>p.stats);
  const count=field=>totals.reduce((n,p)=>n+p[field],0);
  assert.ok(count('longPasses')>0&&count('dribbleAttempts')>0);
  assert.ok(count('longPasses')<=count('passes')&&count('crosses')<=count('passes'));
  assert.ok(game.events.filter(e=>e.move==='takeOn').length<=count('dribbleAttempts'));
  assert.equal(count('keyPasses'),game.events.filter((e,i)=>['miss','save'].includes(e.kind)&&game.events[i-1]?.kind==='pass'&&game.events[i-1].b===e.a).length);
});

test('a pre-traits fitness checkpoint ends with the same score, event stream and player reports',()=>{
  const archive=JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/traits-baseline.json.gz',import.meta.url))));
  const context={};runInNewContext(archive['engine.js'],context);
  context.Engine.configure(JSON.parse(archive['model.json']));
  const previous=context.Engine.make(input);
  context.Engine.advance(previous,previous.start+2700);
  const restored=JSON.parse(JSON.stringify(previous));
  context.Engine.advance(previous,previous.start+10800);Engine.advance(restored,restored.start+10800);
  assert.deepEqual(restored.score,Array.from(previous.score));
  assert.equal(JSON.stringify(restored.events),JSON.stringify(previous.events));
  assert.equal(JSON.stringify(Engine.report(restored)),JSON.stringify(context.Engine.report(previous)));
});
