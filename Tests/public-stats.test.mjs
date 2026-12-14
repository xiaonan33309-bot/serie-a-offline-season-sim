import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/engine.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const seed=read('season'),model=read('model');Engine.configure(model);
// Squads as the open squad file lists them, so these synthetic checks don't move when the club
// pages add a player (Feeds.wikiSquadRows).
const squad=id=>seed.players.filter(p=>p.club===id&&p.listedBy!=='wikipedia');
const page=(title,text,revid=1)=>({title,revisions:[{revid,timestamp:'2026-12-07T07:41:00Z',slots:{main:{content:text}}}]});
const sortname=p=>{const [first,...rest]=p.en.split(' ');return `{{Sortname|${first[0]}.|${rest.join(' ')||first}|${p.en}}}`};
const milan=squad('MIL');
const italianText=`== Statistiche ==
=== Statistiche dei giocatori ===
{{Statistiche dei giocatori
|Competizione1 = Serie A
|Competizione2 = Coppa Italia
${milan.map((p,i)=>`| ${sortname(p)} {{Sommastat|${p.role==='GK'?'14|-14|0|0':`${i%14+1}|${p.role==='FW'?6:i%2}|${i%3}|0`} |0|0|0|0}}`).join('\n')}
}}`;
const englishText=`===Appearances and goals===
{{Extended football squad start|Serie A|Coppa Italia}}
${milan.map((p,i)=>`{{Extended football squad player|no=${p.number}|name=[[${p.en}]]|pos=${p.role}|nat=ITA |${Math.max(0,i%14-2)}+2 |0 |0 |0}}`).join('\n')}
===Goalscorers===`;
const italian={query:{pages:[page('Associazione Calcio Milan 2026-2027',italianText)]}};
const english={query:{pages:[page('2026–27 AC Milan season',englishText)]}};

test('Wikipedia season tables become per-player statistics with estimated minutes',()=>{
  const fw=milan.find(p=>p.role==='FW'),gk=milan.find(p=>p.role==='GK');
  const leaders={assists:{rows:[{id:fw.id,count:4}]}};
  const result=Feeds.publicPlayerStats(seed.clubs,seed.players,italian,english,leaders,2026);
  assert.equal(result.matched,milan.length);
  const s=result.players[fw.id];
  assert.equal(s.source,'wikipedia');assert.equal(s.goals,6);assert.equal(s.assists,4);
  assert.ok(s.minutesEstimated&&s.minutes>0&&Number.isFinite(s.starts));
  assert.equal(result.players[gk.id].conceded,14);assert.equal(result.players[gk.id].goals,0);
  assert.ok(Number.isFinite(s.involvement));
  // Italian table alone still works; minutes then come from appearances.
  const only=Feeds.publicPlayerStats(seed.clubs,seed.players,italian,null,null,2026);
  assert.equal(only.players[fw.id].starts,undefined);assert.equal(only.players[fw.id].minutes,only.players[fw.id].games*72);
  assert.throws(()=>Feeds.publicPlayerStats(seed.clubs,seed.players,{query:{pages:[]}},null,null,2026),/source/);
});

test('public statistics become marked estimates centred on the engine defaults',()=>{
  const average=Engine.publicEstimate({source:'wikipedia',minutes:900,goals:2,xG:2,npxG:2,shots:20,involvement:0,buildUp:0});
  assert.equal(average.rating,6.7);assert.equal(average.passEstimate,.8);assert.ok(Math.abs(average.finishEstimate-.1)<1e-9);
  assert.ok(Math.abs(Engine.publicEstimate({source:'wikipedia',minutes:900,goals:3.2,role:'FW'}).finishEstimate-.1)<1e-9);
  const sharp=Engine.publicEstimate({source:'wikipedia',minutes:2000,goals:14,xG:8,npxG:8,shots:60,involvement:2,buildUp:1});
  assert.ok(sharp.finishEstimate>.12&&sharp.rating>7);
  const p={...squad('MIL')[0],publicStats:{source:'wikipedia',minutes:2000,goals:14,xG:8,npxG:8,shots:60,involvement:2,buildUp:1}};
  const profile=Engine.playerProfile(p);
  assert.equal(profile.estimatedFrom,'wikipedia');assert.ok(profile.attributes.finishing>0&&profile.attributes.passing>0);
  assert.equal(profile.attributes.ballWinning,null);
  // Licensed statistics always take precedence over public estimates.
  assert.equal(Engine.ability({...p,statsCovered:true,stats:{minutes:900}}).finish,.1);
});

const withStats=(club,boost=1)=>squad(club).map((p,i)=>({...p,statsCovered:false,availability:'unknown',
  publicStats:{source:'wikipedia',minutes:p.number<=25?2200-30*i:300,npxG:{FW:6,MF:2,DF:.6,GK:0}[p.role]*boost*(p.number<=25?1:.3),xA:{FW:2,MF:2.5,DF:1,GK:0}[p.role]*(p.number<=25?1:.3),
    goals:3,xG:3,shots:20,involvement:0,buildUp:0}}));

test('the strongest eleven keeps the forecast and a weakened eleven lowers it',()=>{
  const players=withStats('MIL');
  const best=Engine.lineup(players,'4-3-3');
  assert.deepEqual(Engine.lineupEffect(players,best,'4-3-3'),{attack:1,conceding:1});
  // Replace the three most productive outfield starters with the least used squad players.
  const byValue=best.slice(1).sort((a,b)=>{const v=id=>{const s=players.find(p=>p.id===id).publicStats;return s.npxG+s.xA};return v(b)-v(a)});
  const spare=players.filter(p=>!best.includes(p.id)&&p.role!=='GK').sort((a,b)=>a.publicStats.minutes-b.publicStats.minutes);
  const rotated=best.map(id=>byValue.slice(0,3).includes(id)?spare.shift().id:id);
  const effect=Engine.lineupEffect(players,rotated,'4-3-3');
  assert.ok(effect.attack<1&&effect.attack>=.85,JSON.stringify(effect));
  assert.ok(effect.conceding>=1);
  assert.equal(Engine.lineupEffect(squad('MIL'),best,'4-3-3'),null);
});
