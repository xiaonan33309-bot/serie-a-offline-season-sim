// Compare full schedules using the same post-round-nine snapshot and seed for both engines.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { runInThisContext } from 'node:vm';
import { gunzipSync } from 'node:zlib';
import { emptySeason, recordScore, summarize } from './compare-seasons.mjs';

const root=new URL('../',import.meta.url);
const read=p=>fs.readFileSync(new URL(p,root));
const json=p=>JSON.parse(read(p));
const hash=b=>createHash('sha256').update(b).digest('hex');
const args=process.argv.slice(2);
const candidates=new Set(['before','after']);
const arm=args[0];
if(!candidates.has(arm)||args.length!==2)throw Error('Usage: bun Tools/fitness-season.mjs before|after SEED');
const seed=Number(args[1]);
if(!Number.isSafeInteger(seed)||seed<=0)throw Error('Expected positive seed');
const name=arm==='before'?'fitness-baseline':'traits-baseline';
const files=JSON.parse(gunzipSync(read('Tests/fixtures/'+name+'.json.gz')));
runInThisContext(files['engine.js'].toString());
const engine=globalThis.Engine;
engine.configure(JSON.parse(files['model.json']));
const league=json('Touchline/Resources/season.json'),snapshot=json('.cache/fitness-input.json');
const births=json('Tests/fixtures/fitness-birthdates.json').data;
const clubs=new Map(league.clubs.map(c=>[c.id,c])),teams=new Map();
for(const p of league.players){
  if(!teams.has(p.club))teams.set(p.club,[]);
  const known=snapshot.players[p.id];
  teams.get(p.club).push({...p,...known,birthDate:births[p.qid],statsCovered:true,availability:'available'});
}
const row=emptySeason(seed);
row.shotsBySide=[0,0];row.onTargetBySide=[0,0];row.nonOwnGoalsBySide=[0,0];
assert.equal(new Set(league.fixtures.map(f=>f.id)).size,380);
for(const [i,f] of league.fixtures.entries()){
  const fixture={...f,kickoff:snapshot.kickoff,status:'scheduled'};
  const game=engine.make({f:fixture,clubs:[clubs.get(f.home),clubs.get(f.away)],
    players:[teams.get(f.home),teams.get(f.away)],now:fixture.kickoff-60,verified:true,
    seed:Math.imul(i+1,0x9e3779b1)^Math.imul(seed,0x85ebca6b)});
  engine.advance(game,game.start+10800);
  assert.equal(game.phase,'final',f.id);
  recordScore(row,...game.score);
  for(const [side,t] of game.teams.entries()){
    for(const p of Object.values(t.squad)){
      row.shotsBySide[side]+=p.stats.shots;
      row.onTargetBySide[side]+=p.stats.onTarget;
      row.nonOwnGoalsBySide[side]+=p.stats.goals;
    }
  }
}
assert.equal(row.fixtures,380);
const out={arm,engine:hash(files['engine.js']),model:hash(files['model.json']),
  season:hash(read('Touchline/Resources/season.json')),snapshot:hash(read('.cache/fitness-input.json')),
  dates:hash(read('Tests/fixtures/fitness-birthdates.json')),row,rates:summarize([row]).rates};
fs.writeFileSync(new URL(`.cache/fitness-${arm}-${seed}.json`,root),JSON.stringify(out,null,2)+'\n');
console.log(arm,seed,row.fixtures,out.rates);
