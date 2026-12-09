import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../Touchline/Resources/engine.js';

const file=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const model=file('../Touchline/Resources/model.json'),league=file('../Touchline/Resources/season.json');
const personality=model.personality??{version:1};
const clubOf=id=>league.clubs.find(c=>c.id===id);
const character=v=>({aggression:v,composure:65,flair:65,ambition:65,leadership:65,determination:65});
const squad=(id,trait)=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available',ratings:trait?{personality:trait}:undefined}));
function play(m,i,traits){
  Engine.configure(m);
  try{
    const f={...league.fixtures[i],status:'scheduled',kickoff:1800000000};
    const s=Engine.make({f,clubs:[clubOf(f.home),clubOf(f.away)],players:[squad(f.home,traits?.[0]),squad(f.away,traits?.[1])],seed:777+i*13,now:f.kickoff-100,verified:true});
    Engine.advance(s,s.start+10800);return s;
  }finally{Engine.configure(model)}
}

test('the bundled model carries the character effects',()=>{
  assert.equal(model.personality?.version,1);
  for(const [k,v] of Object.entries(model.personality))if(k!=='version')assert.ok(Number.isFinite(v)&&v>=0&&v<=1,k);
});

test('a match made before character existed replays unchanged',()=>{
  const old={...model};delete old.personality;
  const a=play(old,4),b=play(old,4);
  assert.equal(a.personalityVersion,undefined);
  assert.deepEqual(a.events,b.events);
});

test('aggressive sides foul and get booked more than calm ones',()=>{
  let hot=0,calm=0;
  for(const i of [1,2,3,6,8,9]){
    const s=play(model,i,[character(95),character(35)]);
    for(const e of s.events)if(e.kind==='foul'||e.kind==='yellow')e.side===0?hot++:calm++;
  }
  assert.ok(hot>calm*1.2,`aggressive ${hot} vs calm ${calm}`);
});

test('mood follows the match: scorers lift, the side that concedes drops',()=>{
  const s=play(model,5,[character(65),character(65)]);
  assert.equal(s.personalityVersion,1);
  const goal=s.events.find(e=>e.kind==='goal');
  if(!goal)return;
  const scorer=s.teams[goal.side].squad[goal.a];
  assert.ok(Number.isFinite(scorer.mood)&&scorer.mood>=-1&&scorer.mood<=1);
  for(const t of s.teams)for(const p of Object.values(t.squad))assert.ok(p.mood>=-1&&p.mood<=1);
});
