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
