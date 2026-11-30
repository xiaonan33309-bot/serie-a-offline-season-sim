import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/feeds.js';

const read=name=>JSON.parse(readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
Engine.configure(read('model'));
const item=(type_id,value)=>({type_id,value});
const row=(details,extra={})=>({team_id:11,player_id:7,position_id:25,player:{
  name:'Sample',statistics:[{season_id:2,team_id:11,details}]},...extra});
const convert=(r,previous=[])=>Feeds.squad('INT',[r],[],previous,2,1_800_000_000)[0];

test('only documented attempts and season totals become style inputs, including an explicit zero',()=>{
  const season=[item(98,{total:0,average:1}),item(99,{total:20}),item(108,{total:22}),item(109,{total:12}),
    item(117,{total:'5',percentage:70}),item(122,{total:9}),item(123,{total:7}),
    item(42,{average:2}),item(119,{percentage:90}),item(80,{total:-5}),item(118,{average:'7.25',total:50})];
  const p=convert(row(season));
  assert.deepEqual(p.stats,{crosses:0,dribbleAttempts:22,keyPasses:5,longPasses:9,rating:7.25});
  const reported=Feeds.report({homeID:11,home:'INT',awayID:12,away:'GEN'},{
    lineups:[{team_id:11,player_id:7,type_id:11,details:[
      {type_id:98,data:{value:4}},{type_id:108,data:{value:2}},
      {type:{code:'key-passes'},data:{value:0}},{type_id:122,data:{value:3}},
      {type_id:109,data:{value:1}},{type_id:123,data:{value:2}},{type_id:1584,data:{value:85}}]}]},[p]);
  assert.deepEqual(reported[0].stats,{crosses:4,dribbleAttempts:2,keyPasses:0,longPasses:3});
});

test('current team season records take priority; preferred position edits and removals reach the next squad',()=>{
  const r=row([item(108,{total:3})]);
  r.player.statistics.unshift({season_id:2,details:[item(108,{total:999})]},
    {season_id:1,team_id:11,details:[item(108,{total:99})]},
    {season_id:2,team_id:12,details:[item(108,{total:88})]});
  r.player.detailed_position_id=154;
  const first=convert(r);
  assert.equal(first.stats.dribbleAttempts,3);
  assert.equal(first.providerPosition.slot,'RB');
  assert.equal(convert(row([]),[first]).providerPosition.slot,'RB');
  assert.equal(convert(row([],{detailed_position_id:155}),[first]).providerPosition.slot,'LB');
  assert.equal(convert(row([],{detailed_position_id:null}),[first]).providerPosition,null);
  r.player.statistics.pop();
  assert.deepEqual(convert(r).stats,{});
  assert.equal(convert(row([],{position_id:28})).role,'UNK');
});

test('offline position evidence matches roster IDs, uses football vocabulary and localizes every position',()=>{
  const {byPlayer,catalog}=read('player-positions'),league=read('season');
  const roster=new Set(league.players.map(p=>p.qid));
  for(const [id,positions] of Object.entries(byPlayer)){
    assert.ok(roster.has(id)&&positions.length>0);
    assert.equal(new Set(positions).size,positions.length);
    for(const position of positions){
      assert.equal(catalog[position].id,position);
      assert.ok(catalog[position].en&&catalog[position].zh&&catalog[position].ja);
    }
  }
  assert.ok(!catalog.Q23806); // Number ten as a quantity is not a position.
  const bastoni=league.players.find(p=>p.en==='Alessandro Bastoni');
  assert.ok(byPlayer[bastoni.qid].some(id=>catalog[id].slot==='CB'));
});
