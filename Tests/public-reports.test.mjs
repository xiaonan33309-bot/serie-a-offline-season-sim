import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/feeds.js';

const season=JSON.parse(readFileSync(new URL('../Touchline/Resources/season.json',import.meta.url)));
const milan='Associazione Calcio Milan 2026-2027';
const demo=season.fixtures.find(f=>f.id==='26-CAG-MIL');
function matchbox(home,away,goals1,goals2){
  return `{{Incontro di club
|Turno = 13ª giornata
|Squadra 1 = Cagliari
|Squadra 2 = Milan
|Punteggio 1 = ${home}
|Punteggio 2 = ${away}
|Referto = https://www.legaseriea.it/serie-a/match/example/
|Marcatori 1 = ${goals1}
|Marcatori 2 = ${goals2}
}}`;
}
function parse(fixture,section,title=milan){
  const page={title,revisions:[{revid:1,slots:{main:{content:section}}}]};
  return Feeds.publicMatchReports(season.clubs,[fixture],season.players,{query:{pages:[page]}})[fixture.id];
}
test('Cagliari vs Milan has Rabiot in the eighth minute offline and goal totals reconcile for every published report',()=>{
  const reports=season.publicReports;
  assert.ok(Object.keys(reports).length>=130);
  const sample=reports[demo.id];
  assert.deepEqual(sample.events.map(e=>[e.player,e.playerID,e.club,e.minute,e.kind]),[
    ['Adrien Rabiot','Q18962','MIL',8,'goal']]);
  assert.ok(sample.officialURL?.startsWith('https://www.legaseriea.it/'));
  for(const [id,report] of Object.entries(reports)){
    const f=season.fixtures.find(f=>f.id===id);
    assert.equal(f.status,'final');
    assert.deepEqual(report.score,f.score);
    assert.deepEqual([f.home,f.away].map(club=>report.events.filter(e=>e.club===club).length),f.score);
    assert.ok(report.article.endsWith(' 2026-2027')&&Number.isSafeInteger(report.revision));
  }
});
test('matchboxes separate own goals from scorer credit and retain multiple minute markers and stoppage time',()=>{
  const box=matchbox(1,2,'[[Adrien Rabiot|Rabiot]] {{goal|60|aut}}','{{goal|8||90+4|rig.}} [[Adrien Rabiot|Rabiot]]');
  const r=parse({...demo,score:[1,2]},'=== Serie A ===\n'+box);
  assert.deepEqual(r.events.map(e=>[e.club,e.playerID,e.minute,e.added,e.kind]),[
    ['MIL','Q18962',8,null,'goal'],['CAG','Q18962',60,null,'ownGoal'],['MIL','Q18962',90,4,'penalty']]);
});
test('goal reports reject other competitions, missing scorer evidence, score corrections and untrusted report links',()=>{
  const box=matchbox(0,1,'','{{goal|8}} [[Adrien Rabiot|Rabiot]]');
  assert.equal(parse(demo,'=== Coppa Italia ===\n'+box),undefined);
  assert.equal(parse(demo,'=== Serie A ===\n==== Girone ====\n=== Coppa Italia ===\n'+box),undefined);
  assert.equal(parse(demo,'=== Serie A ===\n'+box,'Unrelated 2026-2027'),undefined);
  assert.equal(parse({...demo,score:[1,1]},'=== Serie A ===\n'+box),undefined);
  assert.equal(parse({...demo,status:'scheduled'},'=== Serie A ===\n'+box),undefined);
  assert.equal(parse(demo,'=== Serie A ===\n'+matchbox(0,1,'','')),undefined);
  assert.equal(parse(demo,'=== Serie A ===\n'+box.replace('www.legaseriea.it/','www.legaseriea.it.example.net/')).officialURL,null);
  assert.deepEqual(parse({...demo,score:[0,0]},'=== Serie A ===\n'+matchbox(0,0,'','')).events,[]);
});
