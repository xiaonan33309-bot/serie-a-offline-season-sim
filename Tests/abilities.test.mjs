import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const league=read('season'),model=read('model'),rated=read('player-ratings').players;
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available',ratings:rated[p.id]}));
const strength={goals:[1.4,1.2],probs:[.42,.27,.31],asOf:'2026-11-30'};
const clubs=[...league.clubs].sort((a,b)=>{
  const mean=c=>{const ps=league.players.filter(p=>p.club===c.id&&rated[p.id]);return ps.reduce((t,p)=>t+rated[p.id].overall,0)/ps.length};
  return mean(b)-mean(a)});
const best=clubs[0],worst=clubs.at(-1);
const game=(m,seed=5)=>{Engine.configure(m);
  const f={...league.fixtures[0],home:best.id,away:worst.id,kickoff:100000,status:'scheduled'};
  return Engine.make({f,clubs:[best,worst],players:[squad(best.id),squad(worst.id)],now:99900,verified:true,seed,strength})};

test('player abilities are centred within each squad, so club strength comes from the team ratings',()=>{
  const g=game(model);
  assert.equal(g.abilityVersion,1);
  const norms=model.playTypes.norms;
  for(const t of g.teams){
    const ps=Object.values(t.squad).filter(p=>p.ratings?.attrs);
    for(const k of ['finishing','passing','tackling','aerial']){
      const dev=ps.filter(p=>norms[p.ratings.group]?.[k]!==undefined).map(p=>p.ratings.attrs[k]-norms[p.ratings.group][k]);
      assert.ok(Math.abs(dev.reduce((a,b)=>a+b,0)/dev.length)<1e-9,k);
    }
    // Centring sets each player's own skill (baseSkill); the slot he plays in moves it from there.
    for(const role of ['DF','MF','FW']){
      const v=Object.values(t.squad).filter(p=>p.role===role).map(p=>(p.baseSkill??p.skill).finish);
      assert.ok(Math.abs(v.reduce((a,b)=>a+b,0)/v.length-model.abilityModel.skill[role].finish)<1e-9,role);
    }
  }
  // Inside a squad the better finisher keeps the higher finishing skill.
  const fw=Object.values(g.teams[0].squad).filter(p=>p.role==='FW'&&p.ratings);
  const raw=fw.map(p=>rated[p.id].attrs.finishing),now=fw.map(p=>p.ratings.attrs.finishing);
  for(let i=1;i<fw.length;i++)assert.equal(Math.sign(raw[i]-raw[0]),Math.sign(now[i]-now[0]));
  // The published file is untouched.
  assert.notDeepEqual(raw,now);
});

test('without the ability model the published abilities are used as they are',()=>{
  const m=structuredClone(model);delete m.abilityModel;
  const g=game(m);
  assert.equal(g.abilityVersion,undefined);
  const p=Object.values(g.teams[0].squad).find(p=>p.ratings?.attrs);
  assert.equal(p.ratings.attrs.finishing,rated[p.id].attrs.finishing);
});

test('a level-5 policy may set the centring, inside its bounds',()=>{
  const base={...model,processModel:{...model.processModel,selfPlay:{version:1}}};
  const policy={format:1,version:2,requires:5,engine:{shotScale:.7},ability:{centre:.8,skill:model.abilityModel.skill}};
  assert.equal(Engine.withPolicy(base,policy).abilityModel.centre,.8);
  assert.equal(Engine.withPolicy(base,{...policy,ability:{centre:1.5}}),null);
  assert.equal(Engine.withPolicy(base,{...policy,ability:{skill:{DF:{pass:2}}}}),null);
  assert.equal(Engine.withPolicy(base,{...policy,requires:Engine.policyLevel+1}),null);
});
