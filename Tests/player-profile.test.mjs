import test from 'node:test';
import assert from 'node:assert/strict';
import {profileOf} from '../Tools/web-evidence.mjs';
import {applyWeb,profiles} from '../Tools/build-player-ratings.mjs';

test('profile facts come from FotMob first and EA where FotMob has none', () => {
  const o=profileOf({
    fotmob:{positions:['LW','ST'],foot:'left',heightCm:null,birthDate:'2001-02-03',country:{name:'Greece',code:'GRE'},number:7,contractEnd:'2029-06-30'},
    ea:{positions:['LM'],foot:'right',weakFoot:4,heightCm:181,birthDate:'2001-02-03'}});
  assert.deepEqual(o,{positions:['LW','ST'],foot:'left',weakFoot:4,heightCm:181,birthDate:'2001-02-03',country:{name:'Greece',code:'GRE'},number:7,contractEnd:'2029-06-30'});
  assert.deepEqual(profileOf({ea:{positions:[],foot:null}}),{});
});

test('web facts fill Wikidata gaps and the ratings profile keeps them', () => {
  const players=[
    {id:'Q1',qid:'Q1',positions:['CB'],heightCm:190,birthDate:'1999-01-01'},
    {id:'MON-new',qid:null,positions:[],heightCm:null,birthDate:null}];
  const web={'Q1':{positions:['RB'],profile:{heightCm:170,birthDate:'1990-01-01',foot:'right'}},
    'MON-new':{positions:['DM'],profile:{heightCm:183,birthDate:'2006-05-06',foot:'both',weakFoot:9,country:{name:'Italy'},number:44}}};
  applyWeb(players,web);
  assert.deepEqual(players[0].positions,['RB']);
  assert.equal(players[0].heightCm,190,'Wikidata height is kept');
  assert.equal(players[1].heightCm,183);
  assert.equal(players[1].birthDate,'2006-05-06');
  const out=profiles({players,web});
  assert.equal(out['MON-new'].foot,'both');
  assert.equal(out['MON-new'].weakFoot,undefined,'weaker foot outside 1-5 is dropped');
  assert.equal(out['MON-new'].number,44);
  assert.equal(out['MON-new'].country.name,'Italy');
  assert.equal(out['MON-new'].birthDate,'2006-05-06');
});

test('percentiles rank players within their line, keeper items for keepers only', async () => {
  const {percentiles}=await import('../Tools/build-player-ratings.mjs');
  const players=[...Array(10)].map((_,i)=>({id:'D'+i,role:'DF'})).concat([...Array(9)].map((_,i)=>({id:'G'+i,role:'GK'})));
  const web=Object.fromEntries(players.map((p,i)=>[p.id,{z:{tackles:i%10,dispossessed:i%10,saves:i%10,conceded:i%10}}]));
  const out=percentiles({players,web});
  assert.equal(out.D9.tackles,100);
  assert.equal(out.D0.tackles,0);
  assert.equal(out.D9.dispossessed,0,'losing the ball more ranks lower');
  assert.equal(out.D9.saves,undefined);
  assert.equal(out.G8.saves,100);
  assert.equal(out.G0.conceded,100,'conceding least ranks highest');
  assert.equal(out.G0.tackles,undefined);
});

test('match marks give a spread and a big-match difference', async () => {
  const {markShape}=await import('../Tools/web-evidence.mjs');
  const clubs=['A','B','C','D','E','F','G','H','I'];
  const fixtures=[];let round=1;
  // A beats everyone else, so the seven teams with most points are A..G.
  for(const [i,c] of clubs.entries())for(const d of clubs.slice(i+1))fixtures.push({home:c,away:d,round:round++,status:'final',score:[clubs.indexOf(c)<clubs.indexOf(d)?1:0,0]});
  const roundAgainst=o=>fixtures.find(f=>(f.home==='I'&&f.away===o)||(f.away==='I'&&f.home===o)).round;
  const e={club:'I',rates:{},marks:['A','B','C','H'].map(o=>({round:roundAgainst(o),mark:7})).concat([{round:roundAgainst('D'),mark:7}],[{round:999,mark:5},{round:998,mark:5}])};
  markShape(e,{fixtures});
  assert.ok(e.rates.fanSpread>0.8);
  assert.ok(e.rates.fanBig>1,'better against the top of the table');
});
