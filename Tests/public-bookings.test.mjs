import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/feeds.js';

const season=JSON.parse(readFileSync(new URL('../Touchline/Resources/season.json',import.meta.url)));
const fixture=season.fixtures.find(f=>f.home==='CAG' && f.away==='MIL');
const box=(home,away) => '{{Football box collapsible\n|round = 13\n|team1 = [[Cagliari Calcio|Cagliari]]\n'+
  '|score = 0–1\n|team2 = Milan\n|goals1 =\n'+home+'\n|goals2 =\n'+away+'\n}}\n';
const pages=text=>({query:{pages:[{title:'2026–27 AC Milan season',revisions:[{revid:1388913697,
  timestamp:'2026-11-30T23:02:00Z',slots:{main:{content:text}}}]}]}});
const read=(text,fixtures=[fixture])=>Feeds.publicBookings(season.clubs,season.players,fixtures,pages(text));
const cagliari='*[[Daniel Maldini|Maldini]] {{yel|12}}\n*[[Nicola Grandu|Grandu]] {{yel|90+1}}';
const milan='*[[Adrien Rabiot|Rabiot]] {{goal|8}}\n*[[Diego Moreira|Moreira]] {{yel|58}}';

test('Cagliari–Milan keeps the three timed cautions and registered player IDs in chronological order',()=>{
  const report=read('===Serie A===\n====Matches====\n'+box(cagliari,milan))[fixture.id];
  assert.deepEqual(report.events.map(e=>[e.club,e.playerID,e.type,e.minute,e.added]),[
    ['CAG','Q84247209','yellow',12,0],['MIL','Q110616805','yellow',58,0],['CAG','CAG-nicolagrandu','yellow',90,1]]);
  assert.equal(report.revision,1388913697);
  assert.equal(report.updated,'2026-11-30');
});

test('an absent league section, empty record, other competition or mismatched score does not assert a card total',()=>{
  assert.deepEqual(read('===Coppa Italia===\n'+box(cagliari,milan)),{});
  assert.deepEqual(read('===Serie A===\n'+box('','')+'===Coppa Italia===\n'+box(cagliari,milan)),{});
  assert.deepEqual(read('===Serie A===\n'+box(cagliari,milan),[{...fixture,score:[0,2]}]),{});
  assert.deepEqual(read('===Serie A===\n'+box(cagliari,milan),[{...fixture,status:'scheduled'}]),{});
});

test('read separate minutes for a second caution or a direct red after a previous caution',()=>{
  const cards=box('*[[Daniel Maldini]] {{sentoff|2|65|90+2}}','*[[Diego Moreira]] {{sentoff|1|10|89}}');
  const types=read('===Serie A===\n'+cards)[fixture.id].events.map(e=>[e.type,e.minute,e.added]);
  assert.deepEqual(types,[['yellow',10,0],['yellow',65,0],['red',89,0],['secondYellow',90,2]]);
});
