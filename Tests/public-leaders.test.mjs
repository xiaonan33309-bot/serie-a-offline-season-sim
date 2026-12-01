import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import '../Touchline/Resources/feeds.js';

const season=JSON.parse(readFileSync(new URL('../Touchline/Resources/season.json',import.meta.url)));
const hu='2026–2027-es olasz labdarúgó-bajnokság (első osztály)';
const doc=(title,content)=>({query:{pages:[{title,revisions:[{revid:1,slots:{main:{content}}}]}]}});
test('published goals and assists are usable offline with registered identities and a dated edition',()=>{
  for(const board of Object.values(season.leaderboards)){
    assert.ok(board.rows.length>=8);
    assert.ok(board.revision>0);
    assert.match(board.through,/^202[67]-\d\d-\d\d$/);
    assert.equal(new Set(board.rows.map(r=>r.id)).size,board.rows.length);
    assert.ok(board.rows.every(r=>season.players.some(p=>p.id===r.id)&&r.count>0));
  }
});
test('assist parser expands shared counts and rejects broken ties or a different edition',()=>{
  const text='== Statisztikák ==\nUtoljára frissítve: 2026. november 29.\n=== Gólpasszok ===\n{|\n|-\n|rowspan="2"|1\n|{{flagicon|ITA}} [[Mattia Zaccagni]]\n|Lazio\n|rowspan="2"|7\n|-\n|{{flagicon|FRA}} [[Adrien Rabiot]]\n|AC Milan\n|}';
  const parse=(title,raw)=>Feeds.publicLeaders('assists',season.clubs,season.players,doc(title,raw));
  const ranked=parse(hu,text);
  assert.equal(ranked.through,'2026-11-29');
  assert.deepEqual(ranked.rows.map(r=>[r.en,r.count]),[['Mattia Zaccagni',7],['Adrien Rabiot',7]]);
  assert.throws(()=>parse(hu,text.replace('rowspan="2"|7','rowspan="3"|7')));
  assert.throws(()=>parse(hu,text.replace('november 29','november 31')));
  assert.throws(()=>parse('Other season',text));
});
test('goal parser ignores commented-out rows and retains the date of the statistical table',()=>{
  const row='{{Classifica marcatori|reti=13|nazione=NLD|nome=[[Donyell Malen]]|squadra=Roma|testa=on}}';
  const text="==== Classifica marcatori ====\n<small>''Aggiornata al 30 novembre 2026.''</small>\n"+row+'\n<!--'+row+'-->\n==== MVP ====';
  const board=Feeds.publicLeaders('goals',season.clubs,season.players,doc('Serie A 2026-2027',text));
  assert.deepEqual(board.rows.map(r=>[r.id,r.count]),[['Q24084301',13]]);
  assert.equal(board.through,'2026-11-30');
});
