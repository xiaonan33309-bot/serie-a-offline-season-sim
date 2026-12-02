import assert from 'node:assert/strict';
import test from 'node:test';
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/engine.js';

test('roster imports and label refreshes prefer a mainland name over other Chinese variants',()=>{
  const clubs=[{id:'MIL',en:'Milan',official:'AC Milan',aliases:[]}];
  const row={club:'Milan',name:'Sample Player',qid:'Q1234',number:5,role:'DF'};
  const entities={Q1234:{labels:{
    'zh-cn':{value:'大陆译名'},'zh-hans':{value:'简体译名'},zh:{value:'通用译名'},
    'zh-hant':{value:'繁體譯名'},ja:{value:'サンプル'}
  }}};
  const [seed]=Feeds.publicPlayers(clubs,[row],entities,[]);
  const [refreshed]=Feeds.localized([{...seed,zh:'旧译名'}],entities);
  for(const player of [seed,refreshed]){
    assert.equal(player.zh,'大陆译名');
    assert.equal(player.zhHant,'繁體譯名');
    assert.equal(player.ja,'サンプル');
  }
});

test('provider nationality stays separate from citizenship, sporting country and birth country',()=>{
  const known={id:'p',providerID:7,club:'club',en:'Player',countries:{
    citizenships:[{iso2:'FR',name:'France'},{iso2:'IT',name:'Italy'}],
    sportCountries:[{iso2:'FR',name:'France'}]}};
  const register=(prior,extra)=>Feeds.squad('club',[{team_id:1,player_id:7,
    player:{name:'Player',country:{iso2:'DE',name:'Germany'},statistics:[],...extra}
  }],[],[prior],1,1000)[0];
  const first=register(known,{nationality:{iso2:'it',name:'Italy'}});
  assert.deepEqual(first.providerNationality,{iso2:'IT',name:'Italy'});
  assert.deepEqual(first.countries,known.countries);
  assert.deepEqual(register(first,{}).providerNationality,first.providerNationality);
  assert.equal(register(first,{nationality:null}).providerNationality,null);
  assert.equal(register({id:'p',club:'club',en:'Player'},{}).providerNationality,null);
});

test('profile retains unweighted observed workload and uses the same formula as the match engine',()=>{
  const p={id:'p',role:'FW',availability:'available',stats:{minutes:900,shots:20,goals:2,fouls:10}};
  const [updated,unused,missing]=Feeds.form([p,{...p,id:'b'},{...p,id:'c'}],[
    [{id:'p',stats:{minutes:90,rating:8}},{id:'b',stats:{minutes:0}}],
    [{id:'p',stats:{minutes:30,rating:6}}]
  ]);
  assert.equal(updated.recent.workloadMinutes,120);
  assert.equal(updated.recent.minutes,90+.84*30);
  assert.equal(updated.profile.dynamic.workload,120);
  assert.equal(updated.profile.style.shooting,2);
  assert.equal(updated.profile.style.discipline,1);
  assert.deepEqual(updated.profile,Engine.playerProfile(updated));
  assert.equal(unused.profile.dynamic.workload,0);
  assert.equal(missing.profile.dynamic.workload,null);
  assert.equal(missing.profile.dynamic.form,null);
});
