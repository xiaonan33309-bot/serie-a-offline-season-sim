import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/feeds.js';
const seed=JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/season.json',import.meta.url)));
const open=seed.players.filter(p=>p.listedBy!=='wikipedia');
const page=(title,text,revid=7)=>({title,revisions:[{revid,slots:{main:{content:text}}}]});
const inter=open.filter(p=>p.club==='INT'),title=inter[0].source;
const listed=inter.slice(0,3).map(p=>`{{Calciatore in rosa|n=${p.number}|nazione=ITA|ruolo=C|nome=[[${p.en}]]}}`).join('\n');
// Shaped like the it.wikipedia club season pages (2026-27 Inter, Frosinone, Cagliari, Lecce).
const text=`== Rosa ==
{{Calciatore in rosa/inizio}}
${listed}
{{Calciatore in rosa|n=25|nazione=CHE|ruolo=D|nome=[[Manuel Akanji]]}}
{{Calciatore in rosa|n=''8''|nazione=ITA|nome=''[[Sold Midfielder]]''<ref name=cessest>Ceduto durante la sessione estiva.</ref>|ruolo=C}}
{{Calciatore in rosa|n=43|ruolo=D|nazione=ITA|nome=Filippo Pagnucco}}{{efn|Aggregato dalle squadre giovanili.<ref>{{cita web|url=https://example.org|titolo=x}}</ref>|name=Y}}{{Calciatore in rosa|n=52|ruolo=C|nazione=ITA|nome=Stefano Turco}}
{{Calciatore in rosa|n=30|nazione=ITA|ruolo=A|nome=[[Loaned Out]]}}
{{Calciatore in rosa/medio}}
{{Calciatore in rosa/fine}}

== Calciomercato ==
{| class="wikitable"
! colspan="4" | Acquisti
|-
| A || [[Loaned Out]] || {{Calcio Ried|N}} || ''fine prestito''
|}
{| class="wikitable"
! colspan="4" | Cessioni
|-
| A || [[Loaned Out]] || {{Calcio Servette|N}} || ''prestito''
|}

== Statistiche ==
{{Statistiche dei giocatori
|Competizione1 = Serie A
|Competizione2 = Coppa Italia
| {{Sortname|M.|Akanji|Manuel Akanji}} {{Sommastat|14|1|2|0 |1|0|0|0}}
| {{Sortname|Y.|Sugawara|Yukinari Sugawara}} {{Sommastat|6|0|0|0 |0|0|0|0}}
| {{Sortname|A.|Keeper|Alt Keeper}} {{Sommastat|2|-3|0|0 |0|0|0|0}}
| {{Sortname|U.|Unused|Cup Only}} {{Sommastat|0|0|0|0 |2|0|0|0}}
| ''{{Sortname|S.|Midfielder|Sold Midfielder}}'' {{Sommastat|2|0|0|0 |0|0|0|0}}
| {{Sortname|${inter[0].en.split(' ')[0][0]}.|${inter[0].en.split(' ').slice(1).join(' ')||inter[0].en}|${inter[0].en} Fullname Variant}} {{Sommastat|9|0|0|0 |0|0|0|0}}
}}`;
const pages={query:{pages:[page(title,text)]}};

test('club season pages fill the registered players the open squad file misses',()=>{
  const rows=Feeds.wikiSquadRows(seed.clubs,open,pages);
  const by=new Map(rows.map(r=>[r.name,r]));
  assert.deepEqual([...by.keys()].sort(),['Alt Keeper','Filippo Pagnucco','Manuel Akanji','Stefano Turco','Yukinari Sugawara']);
  const akanji=by.get('Manuel Akanji');
  assert.equal(akanji.number,25);assert.equal(akanji.role,'DF');assert.equal(akanji.apps,14);assert.equal(akanji.title,'Manuel Akanji');
  assert.equal(akanji.source,title);assert.equal(akanji.revision,'7');
  assert.equal(by.get('Filippo Pagnucco').title,null);assert.equal(by.get('Stefano Turco').number,52);
  // Appearance table only: no squad number; a negative goals column marks a keeper.
  assert.equal(by.get('Yukinari Sugawara').number,null);assert.equal(by.get('Yukinari Sugawara').role,null);
  assert.equal(by.get('Alt Keeper').role,'GK');
});

test('added players carry their Wikidata item, skip listed items and refresh on every sync',()=>{
  const rows=Feeds.wikiSquadRows(seed.clubs,open,pages);
  const items={'Manuel Akanji':'Q19938984','Yukinari Sugawara':inter[1].qid||'Q1','Alt Keeper':'Q777'};
  const people=Feeds.wikiSquadPlayers(seed.clubs,open,rows,items);
  const added=people.filter(p=>p.listedBy==='wikipedia');
  const akanji=added.find(p=>p.en==='Manuel Akanji');
  assert.equal(akanji.id,'Q19938984');assert.equal(akanji.club,'INT');assert.equal(akanji.role,'DF');
  // The item of a player the open file lists (another spelling) is not added twice.
  if(inter[1].qid)assert.ok(!added.some(p=>p.en==='Yukinari Sugawara'));
  assert.ok(added.some(p=>p.id==='INT-filippopagnucco'));
  assert.equal(people.length-open.length,added.length);
  // Without the item lookup the earlier additions stay as they were.
  assert.equal(Feeds.wikiSquadPlayers(seed.clubs,people,rows,null),people);
  // A later page without Akanji drops him; his earlier fields are kept while listed.
  const again=Feeds.wikiSquadPlayers(seed.clubs,people.map(p=>p.id==='Q19938984'?{...p,zh:'阿坎吉'}:p),rows,items);
  assert.equal(again.find(p=>p.id==='Q19938984').zh,'阿坎吉');
  const later=Feeds.wikiSquadPlayers(seed.clubs,people,rows.filter(r=>r.name!=='Manuel Akanji'),items);
  assert.ok(!later.some(p=>p.id==='Q19938984'));
});

test('the bundled roster holds the regular starters the open squad file dropped',()=>{
  const names=seed.players.filter(p=>p.listedBy==='wikipedia').map(p=>p.club+' '+p.en);
  for(const n of ['INT Manuel Akanji','FRO Patrizio Masini','MIL Omari Hutchinson','CAG Yukinari Sugawara'])assert.ok(names.includes(n),n);
  const ids=seed.players.map(p=>p.id);assert.equal(new Set(ids).size,ids.length);
});

test('a kickoff from the downloaded open squad file still names the players the club pages added',()=>{
  // The open file the app downloads has no wikipedia rows; the league keeps them.
  const milan=Feeds.matchSquad('MIL',open,seed.players);
  const hutchinson=milan.find(p=>p.en==='Omari Hutchinson');
  assert.ok(hutchinson);assert.equal(hutchinson.number,20);assert.equal(hutchinson.listedBy,'wikipedia');
  assert.equal(hutchinson.availability,'unknown');assert.equal(hutchinson.statsCovered,false);
  assert.equal(milan.length,seed.players.filter(p=>p.club==='MIL').length);
  // Once the open file lists him (same item), he is not named twice.
  const later=[...open,{...seed.players.find(p=>p.id===hutchinson.id),id:'MIL-omarihutchinson',listedBy:undefined}];
  assert.equal(Feeds.matchSquad('MIL',later,seed.players).filter(p=>p.qid===hutchinson.qid).length,1);
  // A move the open file already shows (to Inter) takes him out of Milan's squad.
  const moved=[...open,{...seed.players.find(p=>p.id===hutchinson.id),club:'INT',listedBy:undefined}];
  assert.ok(!Feeds.matchSquad('MIL',moved,seed.players).some(p=>p.qid===hutchinson.qid));
  assert.equal(Feeds.matchSquad('INT',moved,seed.players).filter(p=>p.qid===hutchinson.qid).length,1);
  // Another club's additions stay with that club.
  assert.ok(!milan.some(p=>p.en==='Manuel Akanji'));
  assert.ok(Feeds.matchSquad('INT',open,seed.players).some(p=>p.en==='Manuel Akanji'));
});

test('the squads of several clubs are the same read together as one by one',()=>{
  const season=JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/season.json',import.meta.url)));
  const clubs=season.clubs.slice(0,4).map(c=>c.id),together=Feeds.matchSquads(clubs,season.players,season.players);
  assert.deepEqual(Object.keys(together),clubs);
  for(const club of clubs){
    assert.ok(together[club].length>10);
    assert.deepEqual(together[club],Feeds.matchSquad(club,season.players,season.players));
  }
});
