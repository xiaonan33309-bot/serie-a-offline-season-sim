import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/engine.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const seed=read('season'),model=read('model');Engine.configure(model);
const strip=s=>s.normalize('NFD').replace(/[̀-ͯ]/g,'');
// Understat-shaped rows for two clubs, with a few naming quirks.
const squad=id=>seed.players.filter(p=>p.club===id);
const row=(p,i,title,extra={})=>({id:String(1000+i),player_name:strip(p.en),team_title:title,games:'12',time:String(400+i*60),
  goals:p.role==='FW'?'5':'1',shots:p.role==='FW'?'30':'6',xG:p.role==='FW'?'4.4':'0.7',npxG:p.role==='FW'?'3.6':'0.7',xA:'1.2',assists:'1',
  key_passes:'9',yellow_cards:'2',red_cards:'0',xGChain:String(1+i%5),xGBuildup:String(1+i%3),position:'M',...extra});
const rows=[...squad('MIL').map((p,i)=>row(p,i,'AC Milan')),...squad('INT').map((p,i)=>row(p,i,'Inter'))];
const teams={'89':{title:'AC Milan',history:[{xGA:'1.4',missed:'1'},{xGA:'0.9',missed:'2'}]}};

test('Understat season totals match registered players by club and name',()=>{
  const result=Feeds.publicPlayerStats(seed.clubs,seed.players,{players:rows,teams},2026);
  assert.equal(result.matched,squad('MIL').length+squad('INT').length);
  const p=squad('MIL').find(p=>p.role==='FW');
  const stats=result.players[p.id];
  assert.equal(stats.source,'understat');assert.equal(stats.goals,5);assert.equal(stats.keyPasses,9);
  assert.ok(Number.isFinite(stats.involvement));
  const keeper=squad('MIL').find(p=>p.role==='GK');
  assert.ok(Number.isFinite(result.players[keeper.id].goalsPrevented));
  // The legacy page format embeds the same rows as an escaped script literal.
  const literal=JSON.stringify(rows).replace(/[^A-Za-z0-9 ]/g,c=>'\\x'+c.charCodeAt(0).toString(16).padStart(2,'0'));
  const html=`<script>var playersData = JSON.parse('${literal}');</script>`;
  assert.equal(Feeds.publicPlayerStats(seed.clubs,seed.players,{html},2026).matched,result.matched);
  assert.throws(()=>Feeds.publicPlayerStats(seed.clubs,seed.players,{players:[]},2026),/source/);
});

test('a moved player is credited to the current club and unknown names are skipped',()=>{
  const p=squad('INT')[3];
  const result=Feeds.publicPlayerStats(seed.clubs,seed.players,{players:[
    row(p,1,'AC Milan,Inter'),{...row(p,2,'Inter'),player_name:'Nobody Known'}]},2026);
  assert.equal(result.matched,1);assert.ok(result.players[p.id]);
});

test('public statistics become marked estimates centred on the engine defaults',()=>{
  const average=Engine.publicEstimate({source:'understat',minutes:900,goals:2,xG:2,npxG:2,shots:20,involvement:0,buildUp:0});
  assert.equal(average.rating,6.7);assert.equal(average.passEstimate,.8);assert.ok(Math.abs(average.finishEstimate-.1)<1e-9);
  const sharp=Engine.publicEstimate({source:'understat',minutes:2000,goals:14,xG:8,npxG:8,shots:60,involvement:2,buildUp:1});
  assert.ok(sharp.finishEstimate>.12&&sharp.rating>7);
  const p={...squad('MIL')[0],publicStats:{source:'understat',minutes:2000,goals:14,xG:8,npxG:8,shots:60,involvement:2,buildUp:1}};
  const profile=Engine.playerProfile(p);
  assert.equal(profile.estimatedFrom,'understat');assert.ok(profile.attributes.finishing>0&&profile.attributes.passing>0);
  assert.equal(profile.attributes.ballWinning,null);
  // Licensed statistics always take precedence over public estimates.
  assert.equal(Engine.ability({...p,statsCovered:true,stats:{minutes:900}}).finish,.1);
});

const withStats=(club,boost=1)=>squad(club).map((p,i)=>({...p,statsCovered:false,availability:'unknown',
  publicStats:{source:'understat',minutes:p.number<=25?2200-30*i:300,npxG:{FW:6,MF:2,DF:.6,GK:0}[p.role]*boost*(p.number<=25?1:.3),xA:{FW:2,MF:2.5,DF:1,GK:0}[p.role]*(p.number<=25?1:.3),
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
