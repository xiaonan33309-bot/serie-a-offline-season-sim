import assert from 'node:assert/strict';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/device.js';

const day=86400,cutoff=Date.UTC(2026,10,30,16)/1000;
const squad=[{id:'p',club:'INT',providerID:7,role:'FW',stats:{}},
  {id:'b',club:'INT',providerID:8,role:'GK',stats:{}},{id:'unknown',club:'INT',providerID:9,role:'DF',stats:{}}];
const appearance=(id,minutes)=>({id,stats:{minutes}});
const report=(id,days,rows,status='final')=>({fixtureID:'local'+id,providerID:id,status,kickoff:cutoff-days*day,rows});
const line=(player_id,minutes,team_id=1)=>({player_id,team_id,details:[{type_id:119,data:{value:minutes}}]});
const other=(id,days,lineups,state_id=5)=>({id,starting_at_timestamp:cutoff-days*day,state_id,participants:[{id:1},{id:2}],lineups});

test('lineup preview batches the squad and projects only workload known at selection time',()=>{
  const player={id:'starter',role:'FW',recentAppearances:[{kickoff:cutoff-day,minutes:90}]};
  const keeper={...player,id:'keeper',role:'GK'};
  const unseen={id:'unknown',role:'MF',recentAppearanceFixtures:2,recentAppearances:[{kickoff:cutoff-day,minutes:0}]};
  const partial={...player,id:'partial',recentAppearanceFixtures:3,recentAppearances:[{kickoff:cutoff-day,minutes:10}]};
  const squad=[player,keeper,unseen,partial],kickoff=cutoff+day/2;
  const atPresent=Device.lineupReadiness(squad,cutoff,cutoff);
  const atKickoff=Device.lineupReadiness(squad,kickoff,cutoff);
  assert.ok(atKickoff.starter.score>atPresent.starter.score);
  assert.ok(atKickoff.keeper.score>atKickoff.starter.score);
  assert.equal(atKickoff.unknown,undefined);
  assert.deepEqual(atKickoff.starter,{score:Engine.fitnessProfile(player,kickoff,cutoff).estimatedReadiness,observedGames:1,expectedGames:null});
  assert.deepEqual(atKickoff.partial,{score:99,observedGames:1,expectedGames:3});
  player.recentAppearances.push({kickoff:cutoff+60,minutes:90});
  assert.deepEqual(JSON.parse(callJSON('Device','lineupReadiness',JSON.stringify([squad,kickoff,cutoff]))),atKickoff);
});

test('birth dates require real calendar days; the authorized and public sources remain distinct',()=>{
  const base={...squad[0],en:'Test',wikidataBirthDate:'1996-02-29'};
  const register=(prior,fields)=>Feeds.squad('INT',[{player_id:7,player:{name:'Test',statistics:[],...fields}}],
    [],[prior],1,cutoff)[0];
  const supplied=register(base,{date_of_birth:'1997-03-01'});
  assert.equal(supplied.birthDate,'1997-03-01');
  assert.equal(supplied.wikidataBirthDate,'1996-02-29');
  assert.equal(register(supplied,{}).birthDate,'1997-03-01');
  assert.equal(register(supplied,{date_of_birth:null}).birthDate,'1996-02-29');
  assert.equal(register({...base,wikidataBirthDate:null},{date_of_birth:'1997-02-29'}).birthDate,null);
});

test('the 14-day workload merges Serie A and cup minutes once, excluding future, live and unverified minutes',()=>{
  const league=[report(10,5,[appearance('p',90),appearance('b',0)]),report(14,16,[appearance('p',45)]),
    report(20,0,[appearance('p',120)]),report(30,1,[appearance('p',90)],'live')];
  const clubs=[other(10,5,[line(7,89),line(8,0)]),other(10,5,[line(7,89)]),other(11,2,[line(7,29),line(8,null),line(9,'')],7),
    other(12,14,[line(7,45),line(8,0),line(9,170)]),other(14,16,[line(7,45)]),
    other(20,0,[line(7,90)]),other(21,-1,[line(7,90)]),other(30,1,[line(7,90)],2),
    {...other(40,3,[line(7,90)]),participants:[{id:8}]},other(41,3,[line(7,99)],17)];
  const [p,b,missing]=Feeds.matchProfiles(squad,league,clubs,1,cutoff);
  assert.deepEqual(p.recentAppearances.map(a=>[a.fixtureID,a.minutes]),[['sm:11',29],['sm:10',89],['sm:12',45]]);
  assert.equal(p.recentAppearanceFixtures,3);
  assert.equal(p.recentAppearanceScope,'club');
  assert.equal(p.recent.workloadMinutes,135);
  assert.deepEqual(b.recentAppearances.map(a=>a.minutes),[0,0]);
  assert.equal(missing.recentAppearances,null);
});

test('a club-source outage keeps still-relevant observations; an authoritative revision replaces stale cup games',()=>{
  const league=[report(10,5,[appearance('p',90)])];
  const cached=Feeds.matchProfiles(squad,league,[other(11,2,[line(7,25)])],1,cutoff);
  const leagueOnly=Feeds.matchProfiles(squad,league,null,1,cutoff);
  assert.equal(leagueOnly[0].recentAppearanceScope,'league');
  const offline=Feeds.matchProfiles(cached,league,null,1,cutoff);
  assert.equal(offline[0].recentAppearanceScope,'clubCache');
  assert.deepEqual(offline[0].recentAppearances.map(a=>a.minutes),[25,90]);
  const revised=Feeds.matchProfiles(offline,league,[],1,cutoff);
  assert.deepEqual(revised[0].recentAppearances.map(a=>a.fixtureID),['sm:10']);
  assert.equal(Feeds.matchProfiles(offline,[],null,1,cutoff+16*day)[0].recentAppearances,null);
});

test('a corrected fixture cannot leak a stale result; a transferred player carries confirmed prior-club effort',()=>{
  const stale=[report(44,2,[appearance('p',90)])];
  const [revised]=Feeds.matchProfiles(squad,stale,[other(44,1,[line(7,55)],2)],1,cutoff);
  assert.equal(revised.recentAppearances,null);
  assert.deepEqual(revised.recent,{});
  const [old]=Feeds.matchProfiles(squad,[],[other(51,2,[line(7,80)])],1,cutoff);
  const newClub=Feeds.squad('GEN',[{player_id:7,jersey_number:19,player:{name:'Player',statistics:[]}}],[],[old],1,cutoff);
  const [moved]=Feeds.matchProfiles(newClub,[],[],3,cutoff);
  assert.equal(moved.id,old.id);
  assert.equal(moved.club,'GEN');
  assert.deepEqual(moved.recentAppearances,[{fixtureID:'sm:51',club:'INT',kickoff:cutoff-2*day,minutes:80}]);
  assert.deepEqual(moved.recent,{});
});
