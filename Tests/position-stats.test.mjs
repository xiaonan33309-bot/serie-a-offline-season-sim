import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../Touchline/Resources/engine.js';

const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const season=read('season');
Engine.configure(read('model'));

function play(index,seed){
  const fixture={...season.fixtures[index],kickoff:100000,status:'scheduled'};
  const clubs=[fixture.home,fixture.away].map(id=>season.clubs.find(c=>c.id===id));
  const players=clubs.map(club=>season.players.filter(p=>p.club===club.id).map(p=>({...p,statsCovered:true,availability:'available'})));
  const s=Engine.make({f:fixture,clubs,players,seed,verified:true,controlled:-1,now:99800});
  Engine.advance(s,s.start+9000);
  return s;
}

test('defensive and goalkeeping totals reconcile with the match events',()=>{
  for(const [index,seed] of [[0,7],[3,21],[8,99]]){
    const s=play(index,seed);
    assert.equal(s.phase,'final');assert.equal(s.defenceStatsVersion,1);
    s.teams.forEach((t,side)=>{
      const squad=Object.values(t.squad),against=s.score[1-side];
      const cutOuts=s.events.filter(e=>e.kind==='intercept'&&e.side===side).length;
      const sum=key=>squad.reduce((n,p)=>n+(p.stats[key]||0),0);
      // A pass cut out is an interception, clearance or claim; one won off the receiver
      // is a tackle and a misplaced one picked up is a recovery.
      const won=move=>s.events.filter(e=>e.kind==='intercept'&&e.side===side&&e.move===move).length;
      assert.equal(sum('interceptions')+sum('clearances')+sum('claims')+sum('recoveries'),cutOuts-won('tackle'));
      assert.equal(sum('recoveries'),won('recovery'));
      assert.equal(sum('tackles'),won('tackle')+s.events.filter(e=>e.kind==='tackle'&&e.side===side).length);
      assert.equal(sum('conceded'),against);
      for(const p of squad){
        assert.ok(p.stats.concededOnPitch<=against);
        if(p.role!=='GK')assert.equal(p.stats.claims,0);
        if(p.stats.minutes===0)assert.equal(p.stats.concededOnPitch,0);
        assert.ok(p.stats.aerialWon>=p.stats.headedShots);
      }
      const keeper=t.squad[t.ids[0]];
      if(keeper&&keeper.started&&keeper.exited===null)assert.equal(keeper.stats.concededOnPitch,against);
    });
  }
});

test('defenders do most of the clearing and keepers claim crosses',()=>{
  const by={};
  for(let k=0;k<12;k++){
    const s=play(k,500+k);
    for(const t of s.teams)for(const p of Object.values(t.squad)){
      const r=by[p.role]??={minutes:0,clearances:0,claims:0,aerialWon:0};
      for(const key of Object.keys(r))r[key]+=p.stats[key]||0;
    }
  }
  const rate=(role,key)=>90*by[role][key]/by[role].minutes;
  // Real Serie A 2017/18: defenders make 68.5% of clearances. With the learned defensive
  // block midfielders screen at the edge of the box, so they clear some too.
  const all=Object.values(by).reduce((t,r)=>t+r.clearances,0);
  assert.ok(by.DF.clearances/all>.55,JSON.stringify(by));
  assert.ok(rate('DF','clearances')>rate('MF','clearances'));
  assert.ok(rate('DF','aerialWon')>rate('FW','aerialWon'));
  assert.ok(by.GK.claims>0);
});
