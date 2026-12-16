import test from 'node:test';
import assert from 'node:assert/strict';
import {readers,match,combine,usableSource} from '../Tools/build-availability.mjs';

// Shapes of the three public lists as the Actions probe saw them on 2026-12-13 (trimmed).
const soccernews='<table><tr data-player="khéphren thuram" data-club="JUVENTUS" data-club-name="Juventus" data-position="MF" data-status="OUT" data-search="x"><td>Khéphren Thuram</td><td><time datetime="2026-08-28">28 Aug</time></td></tr></table>';
const sportsgambler='<h3>Inter</h3><div class="inj-row"><div class="inj-container"><span class="inj-type injury-questionmark"></span> <span class="inj-player">Marcus Thuram</span> <span class="inj-return h-sm">2026-12-18</span></div></div>';
const fantacalcio='<header class="team-info"><span class="team-name">Juventus</span></header><header><div class="aa-infirmary-label label p-0"><a class="h6 label label-secondary" href="/infortunati-serie-a"><img src="x.png"> Infortunati </a></div></header><ul><li><strong class="item-name">Thuram K.</strong></li></ul><header><strong class="label label-danger">Squalificati</strong></header><ul><li><strong class="item-name">Cabal</strong></li></ul><header><strong class="label label-warn">Diffidati</strong></header><ul><li><strong class="item-name">Locatelli</strong></li></ul>';

test('injury lists are read and matched to the squads', ()=>{
  const lists={soccernews:readers.soccernews.read(soccernews),sportsgambler:readers.sportsgambler.read(sportsgambler),fantacalcio:readers.fantacalcio.read(fantacalcio)};
  assert.deepEqual(lists.soccernews.map(r=>[r.club,r.status]),[['JUV','out']]);
  assert.deepEqual(lists.sportsgambler.map(r=>[r.club,r.status,r.until]),[['INT','doubtful','2026-12-18']]);
  assert.deepEqual(lists.fantacalcio.map(r=>[r.name,r.status]),[['Thuram K.','out'],['Cabal','suspended']]);
  const players=combine(lists,'2026-12-13');
  const k=match('Khéphren Thuram','JUV'),m=match('Marcus Thuram','INT'),c=match('Cabal','JUV');
  assert.ok(k&&m&&c&&k.id!==m.id);
  assert.equal(players[k.id].status,'out');
  assert.deepEqual(players[k.id].sources,['fantacalcio','soccernews']);
  assert.equal(players[m.id].status,'doubtful');
  assert.equal(players[c.id].status,'suspended');
});
test('ambiguous names are left out rather than guessed', ()=>{
  assert.equal(match('Thuram'),null);
  assert.equal(match('Lautaro Martinez')?.club,'INT');
});

test('a source is combined only while its page still parses into matched squad players', () => {
  assert.equal(usableSource({rows:40,matched:36}),true);
  assert.equal(usableSource({rows:9,matched:9}),false);
  assert.equal(usableSource({rows:40,matched:20}),false);
  assert.equal(usableSource({skipped:403}),false);
  assert.equal(usableSource(undefined),false);
});
