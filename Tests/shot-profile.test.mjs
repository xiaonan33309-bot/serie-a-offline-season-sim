import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import '../Touchline/Resources/engine.js';

const read=name=>JSON.parse(readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const model=read('model'),season=read('season');
const fixture={...season.fixtures[0],kickoff:100000,status:'scheduled'};
const clubs=[fixture.home,fixture.away].map(id=>season.clubs.find(c=>c.id===id));
const squads=clubs.map(c=>season.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
const input=players=>({f:fixture,now:99900,verified:true,clubs,players,seed:837019});
const end=s=>Engine.advance(s,s.start+10800);

test('previous venue-balanced save completes with its original event stream under the new shot model',()=>{
  const bytes=readFileSync(new URL('./fixtures/scoreline-baseline.json.gz',import.meta.url));
  const archive=JSON.parse(gunzipSync(bytes)),context={};
  runInNewContext(archive['engine.js'],context);
  const old=context.Engine;
  old.configure(JSON.parse(archive['model.json']));
  const game=old.make(input(squads));
  old.advance(game,game.start+2700);
  assert.ok(game.venuePlan&&!game.shotProfile);
  const saved=JSON.parse(JSON.stringify(game));
  old.advance(game,game.start+10800);
  Engine.configure(model);
  end(saved);
  assert.equal(JSON.stringify(Engine.report(saved)),JSON.stringify(old.report(game)));
  assert.equal(JSON.stringify(saved.events),JSON.stringify(game.events));
});

test('real player tendencies and shot parameters freeze at kick-off; neutral data remain neutral',()=>{
  Engine.configure(model);
  const active=Engine.make(input(squads));
  const original=active.teams[0].squad[active.teams[0].ids[9]];
  assert.deepEqual(original.matchStyle,{shoot:1,challenge:1});
  const data=squads.map(side=>side.map(p=>p.id===original.id?{...p,stats:{minutes:1800,shots:125,fouls:55}}:p));
  const one=Engine.make(input(data));
  assert.ok(one.teams[0].squad[original.id].matchStyle.shoot>1);
  assert.ok(one.teams[0].squad[original.id].matchStyle.challenge>1);
  assert.deepEqual(one.venuePlan,active.venuePlan);
  const changed=data.map(side=>side.map(p=>({...p,countries:{
    citizenships:[{iso2:'IT',name:'Italy'}],sportCountries:[{iso2:'JP',name:'Japan'}]
  },providerNationality:{iso2:'FR',name:'France'}})));
  const two=Engine.make(input(changed));
  try{
    Engine.configure({...model,shotProfile:{...model.shotProfile,openPlayOdds:3}});
    assert.equal(one.shotProfile.openPlayOdds,model.shotProfile.openPlayOdds);
    end(one);end(two);
    assert.deepEqual(one.events,two.events);
  }finally{Engine.configure(model)}
});

test('simulated personality labels use sufficient observations for each dimension separately',()=>{
  const profile=(minutes,observations)=>Engine.playerProfile({role:'FW',stats:{minutes,...observations}}).personality;
  assert.deepEqual(profile(449,{shots:80,fouls:30}),{shotSelection:null,challenges:null});
  assert.deepEqual(profile(1800,{shots:100}),{shotSelection:'proactive',challenges:null});
  assert.deepEqual(profile(1800,{shots:0,fouls:0}),{shotSelection:'selective',challenges:'restrained'});
  assert.deepEqual(profile(1800,{shots:50,fouls:24}),{shotSelection:'balanced',challenges:'balanced'});
});

test('partial rate statistics do not make a scorer, passer or goalkeeper elite',()=>{
  for(const stats of [{completed:119,goals:9,saves:30},{passes:140,shots:15,conceded:7},
    {completed:119,passes:100,shots:0,goals:9}]){
    const player={role:'GK',stats:{minutes:720,...stats}};
    const skill=Engine.ability(player),attrs=Engine.playerProfile(player).attributes;
    assert.deepEqual([skill.pass,skill.finish,skill.keeper],[.8,.1,.7]);
    assert.deepEqual([attrs.passing,attrs.finishing,attrs.goalkeeping],[null,null,null]);
  }
});

test('the chase adjustment preserves level play until the opening goal and replays a pre-adjustment save',()=>{
  const archive=JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/scoreline-stage-one.json.gz',import.meta.url))));
  const context={};
  runInNewContext(archive['engine.js'],context);
  const earlier=context.Engine,args=input(squads);
  earlier.configure(JSON.parse(archive['model.json']));
  const old=earlier.make(args);
  earlier.advance(old,old.start+1200);
  const checkpoint=JSON.parse(JSON.stringify(old));
  assert.equal(checkpoint.shotProfile.chaseShare,undefined);
  earlier.advance(old,old.start+10800);
  Engine.configure(model);
  end(checkpoint);
  assert.equal(JSON.stringify(checkpoint.events),JSON.stringify(old.events));
  // Isolate the chase decision: the later fitness model changes movement before the opener.
  // The learned process (decision version 4) is a separate path; this compares the v3 decision.
  Engine.configure({...model,fitnessVersion:undefined,traitPriors:undefined,matchContext:undefined,processModel:undefined});
  const current=Engine.make(args);
  Engine.configure(model);
  end(current);
  const throughOpener=events=>{
    const i=events.findIndex(e=>e.kind==='goal'||e.kind==='ownGoal');
    return i<0?events:events.slice(0,i+1);
  };
  assert.equal(JSON.stringify(throughOpener(current.events)),JSON.stringify(throughOpener(old.events)));
});
