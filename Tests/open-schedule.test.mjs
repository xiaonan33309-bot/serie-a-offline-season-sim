import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import '../Touchline/Resources/feeds.js';

const season=JSON.parse(readFileSync(new URL('../Touchline/Resources/season.json',import.meta.url)));
const fixture=season.fixtures.find(f=>f.id==='26-BOL-ROM');
const now=Date.parse('2026-12-03T22:00Z')/1000;
const friday=Date.parse('2026-12-04T19:45Z')/1000;
const scores=(date,time,extra={})=>({name:'Italian Serie A 2026/27',matches:[
  {team1:'Bologna',team2:'Roma',date,time,...extra}
]});
const calendar=(day,value)=>({query:{pages:[{title:'Serie A 2026-2027',revisions:[
  {slots:{main:{content:"=== Calendario ===\n| '''"+fixture.round+"ª giornata'''\n| "+day+" dic. || Bologna-Roma || "+value}}}
]}]}});

test('Bologna–Roma keeps the precise Friday kickoff when OpenFootball supplies the round Sunday',()=>{
  const doc=scores('2026-12-06');
  const result=Feeds.openFixture(season.clubs,fixture,doc,calendar(4,'20:45'),now);
  assert.equal(result.status,'scheduled');
  assert.equal(result.kickoff,friday);
  assert.equal(result.kickoffSource,'calendar');
  assert.equal(Feeds.openFixture(season.clubs,result,doc,null,now),null);
  assert.equal(Feeds.publicFixtures(season.clubs,[result],doc,now)[0].kickoff,friday);
});

test('different exact times, explicit postponements and a withdrawn own kickoff stop eligibility',()=>{
  const exact=scores('2026-12-04','20:45');
  const confirmed=Feeds.openFixture(season.clubs,fixture,exact,null,now);
  assert.equal(confirmed.kickoff,friday);
  for(const updated of [
    Feeds.openFixture(season.clubs,fixture,exact,calendar(4,'18:00'),now),
    Feeds.openFixture(season.clubs,confirmed,scores('2026-12-06'),null,now),
    Feeds.openFixture(season.clubs,fixture,scores('2026-12-04','TBA'),null,now),
    Feeds.openFixture(season.clubs,fixture,scores('2026-12-04','20:45',{status:'postponed'}),calendar(4,'20:45'),now)
  ]){
    assert.notEqual(updated.status,'scheduled');
    assert.equal(updated.kickoff,null);
  }
});

test('a date-only record cannot start an unconfirmed fixture; a different season or broken date cannot attest it',()=>{
  const unknown={...fixture,status:'unconfirmed',kickoff:null};
  const invalid=scores('2026-11-31','12:00');
  assert.equal(Feeds.openFixture(season.clubs,unknown,scores('2026-12-06'),null,now),null);
  assert.equal(Feeds.openFixture(season.clubs,unknown,invalid,null,now),null);
  assert.equal(Feeds.openFixture(season.clubs,unknown,{...scores('2026-12-04','20:45'),name:'Italian Serie A 2025/26'},null,now),null);
});
