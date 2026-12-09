import assert from 'node:assert/strict';
import test from 'node:test';
import '../Touchline/Resources/feeds.js';

const day=86400,start=1_798_000_000,asOf=start+10*day,season='2026/27';
const clubs=['H','A','X','Y'].map(id=>({id,en:id,official:id,aliases:[]}));
const prior={base:Math.log(1.2),home:Math.log(1.2),teams:{H:[0,0],A:[0,0],X:[.45,-.35],Y:[0,0]}};
const target={id:'h-a',home:'H',away:'A',kickoff:asOf+7200,providerID:999,seasonID:4};
const row=(id,home,away,score,changes={})=>({id:String(id),providerID:id,seasonID:4,home,away,score,status:'final',
  kickoff:start+id*3600,formVerifiedAt:start+(id+3)*3600,...changes});
const configure=()=>Feeds.configureTeamForm(prior,{season,throughUTC:start,fixtureIDs:['3']});
const form=rows=>Feeds.teamForm(target,rows,clubs,asOf,season);

test('post-fit real results update attacking and conceding rates; venue and opposition affect expected goals',()=>{
  configure();
  const [home,away]=form([row(1,'H','X',[2,0])]);
  assert.ok(home.attack>0&&home.defence<0);assert.equal(home.games,1);
  assert.deepEqual(away,{attack:0,defence:0,games:0,run:0});
  const weak=form([row(1,'H','Y',[2,0])])[0],travel=form([row(1,'Y','H',[0,2])])[0];
  assert.ok(home.attack>weak.attack&&home.defence<weak.defence&&travel.attack>weak.attack);
  const big=form(Array.from({length:12},(_,i)=>row(i+4,'H','X',[9,0])))[0];
  assert.equal(big.games,10);assert.equal(big.attack,.10);assert.equal(big.defence,-.10);
});

test('target, fit ledger, league scope, source availability, duplicates and timing are respected',()=>{
  configure();
  const good=row(1,'Y','H',[1,1]),excluded=[
    row(3,'H','X',[6,0],{kickoff:start+8*day,formVerifiedAt:start+9*day}),
    row(4,'H','X',[7,0],{kickoff:start-2}),row(5,'H','X',[6,0],{seasonID:7}),
    row(6,'H','X',[8,0],{status:'live'}),row(7,'H','X',[8,0],{formVerifiedAt:asOf+10}),
    row(8,'H','X',[3,0],{formVerifiedAt:null}),row(9,'H','X',[7,0],{kickoff:target.kickoff+1}),
    row(10,'H','A',[6,1]),row(11,'H','X',[6,1],{id:target.id}),row(999,'H','X',[6,1]),
    row(12,'H','X',[-1,1]),row(13,'H','X',[7,0],{providerID:null}),row(14,'H','X',[6,1],{formVerifiedAt:start})
  ];
  assert.deepEqual(form([good,good,...excluded]),form([good]));
  const correction={...good,score:[2,1],formVerifiedAt:asOf-1};
  assert.deepEqual(form([good,correction]),form([correction]));
  const rescheduled=row(17,'H','X',[3,0],{kickoff:start+7*day,formVerifiedAt:start+8*day});
  assert.equal(form([rescheduled])[0].games,1);
  Feeds.configureTeamForm(prior,null);assert.ok(form([good]).every(r=>r.games===0));
});

test('only played provider full time with actual current scores establishes or preserves the verification timestamp',()=>{
  const base=row(12,'H','X',null,{status:'scheduled',formVerifiedAt:null});
  const raw={id:12,season_id:4,league_id:384,starting_at_timestamp:base.kickoff,state_id:5,
    participants:[{id:7,name:'H',meta:{location:'home'}},{id:8,name:'X',meta:{location:'away'}}],
    scores:[{description:'CURRENT',participant_id:7,score:{goals:2}},{description:'CURRENT',participant_id:8,score:{goals:1}}]};
  const parsed=Feeds.fixture(clubs,base,raw,asOf);
  assert.equal(parsed.formVerifiedAt,asOf);
  assert.equal(Feeds.fixture(clubs,parsed,{...raw,scores:[]},asOf+day).formVerifiedAt,asOf);
  assert.equal(Feeds.fixture(clubs,parsed,{...raw,state_id:17},asOf+day).formVerifiedAt,null);
  assert.equal(Feeds.fixture(clubs,parsed,{...raw,state_id:2},asOf+day).formVerifiedAt,null);
  const corrected={...raw,scores:raw.scores.map(s=>({...s,score:{goals:0}}))};
  assert.equal(Feeds.fixture(clubs,parsed,corrected,asOf+day).formVerifiedAt,asOf+day);
});
