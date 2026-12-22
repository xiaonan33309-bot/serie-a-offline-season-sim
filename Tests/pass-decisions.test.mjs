import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const season=read('season');
Engine.configure(read('model'));
const fixture={...season.fixtures[0],kickoff:100000,status:'scheduled'};
const clubs=[fixture.home,fixture.away].map(id=>season.clubs.find(c=>c.id===id));
const players=clubs.map(club=>season.players.filter(p=>p.club===club.id).map(p=>({...p,statsCovered:true,availability:'available'})));
function game(){
  return Engine.make({f:fixture,clubs,players,seed:411,verified:true,controlled:0,now:99800});
}
const xFor=(forward,half)=>half===1?forward:105-forward;

// Freeze an ordinary open-play situation at the instant the keeper distributes the ball.
// All eligible receivers are deliberately on the same side of the chosen offside line.
function situation({half=1,release=80,ball=40,defenders=[35,92,62,45],lane=false}={}){
  const s=game();
  s.half=half;
  if(half===2){s.elapsed=s.next=3600;s.play=2700}
  s.owner=s.teams[0].ids[0];
  const atBall={x:xFor(ball,half),y:34};
  const positions=s.motion.to.map(p=>{
    const index=s.teams[p.side].ids.indexOf(p.id);
    let x=p.side===0?release:(defenders[index]??defenders.at(-1));
    let y=p.side===0?10+index*4:2+index*2;
    if(lane && p.side===1){y=index===2?34:index<2?65:22+index*2}
    return {...p,x:xFor(x,half),y,vx:0,vy:0,...(p.id===s.owner?atBall:{})};
  });
  s.motion={...s.motion,begin:s.elapsed,end:s.elapsed,from:positions,to:positions,ballFrom:atBall,ballTo:atBall};
  return s;
}

// Find a completed/failed pass with the requested geometry. No v3 scoreline or
// exact random draw is part of these assertions.
function findPlay(template,accept){
  const snapshot=JSON.stringify(template);
  for(let n=1;n<=2000;n++){
    const s=JSON.parse(snapshot);
    s.rng=Math.imul(n,0x9e3779b1)>>>0;
    const before=JSON.stringify(s);
    Engine.advance(s,s.start+s.next);
    if(accept(s,s.events.at(-1),before))return {s,before};
  }
  assert.fail('No qualifying pass in the deterministic scenario set');
}

test('the ball, halfway line and actual second-last opponent, regardless of position, set the offside limit',()=>{
  for(const half of [1,2]){
    const line=(ball,opponents)=>Engine.offsideLine({x:xFor(ball,half)},
      opponents.map(([x,keeper])=>({x:xFor(x,half),keeper})),half-1);
    // Goalkeeper rushed out; the two deepest players are both outfielders.
    assert.equal(line(50,[[32,true],[72,false],[91,false],[58,false]]),72);
    assert.equal(line(79,[[32,true],[72,false],[91,false],[58,false]]),79);
    assert.equal(line(40,[[32,true],[45,false],[49,false]]),52.5);
    assert.equal(line(40,[[74,false],[28,true],[74,false]]),74);
  }
});

test('offside uses the position at the kick, becomes visible on contact and restarts at the infringement',()=>{
  for(const half of [1,2]){
    const play=findPlay(situation({half}),(_,e)=>e.kind==='offside');
    const {s,before}=play, event=s.events.at(-1), offense=s.teams[0];
    assert.equal(event.side,0);assert.equal(event.b,offense.ids[0]);
    assert.equal(offense.squad[event.a].stats.offsides,1);
    assert.equal(offense.squad[event.b].stats.completed,0);assert.equal(s.restart,'indirect');
    const receiver=s.motion.to.find(p=>p.id===event.a);
    const spot={x:receiver.x,y:receiver.y};
    assert.deepEqual(s.motion.ballTo,spot);
    // SpriteKit interpolates each runner with smoothstep across this movement segment.
    // The whistle cannot reveal a stationary loose ball several metres ahead of the runner.
    const runnerStart=s.motion.from.find(p=>p.id===event.a);
    const fraction=(s.reveal.at-s.motion.begin)/(s.motion.end-s.motion.begin);
    const progress=fraction*fraction*(3-2*fraction);
    const remaining=Math.hypot(spot.x-runnerStart.x,spot.y-runnerStart.y)*(1-progress);
    assert.ok(remaining<0.05,`runner remains ${remaining.toFixed(2)} m from the ball when offside is shown`);
    Device.restore(before);
    try{
      const prior=Device.tick(fixture.id,s.start+s.reveal.at-1);
      assert.ok(!prior.events.some(e=>e.id===event.id));
      const touch=Device.tick(fixture.id,s.start+s.reveal.at);
      assert.ok(touch.events.some(e=>e.kind==='offside' && e.id===event.id));
    }finally{Device.release(fixture.id)}
    Engine.advance(s,s.start+s.next);
    assert.equal(s.events.at(-1).kind,'restart');
    assert.equal(s.events.at(-1).side,1);assert.equal(s.passRestart,'indirect');
    assert.deepEqual(s.motion.ballFrom,spot);assert.deepEqual(s.motion.ballTo,spot);
  }
});

test('a runner level at release can receive beyond the line; own-half and behind-the-ball receivers stay onside',()=>{
  for(const half of [1,2]){
    const situations=[
      {release:62,ball:40,defenders:[35,92,62,45],line:62},
      {release:51,ball:40,defenders:[32,45,49,36],line:52.5},
      {release:74,ball:75,defenders:[32,65,66,37],line:75}
    ];
    for(const entry of situations){
      findPlay(situation({half,...entry}),(s,e)=>{
        assert.notEqual(e.kind,'offside');
        return e.kind==='pass' && xFor(s.motion.ballTo.x,half)>entry.line;
      });
    }
  }
});

test('an attempted pass toward offside teammates intercepted by a defender produces no offside offence',()=>{
  const {s}=findPlay(situation(),(_,e)=>e.kind==='intercept');
  assert.ok(!s.events.some(e=>e.kind==='offside'));
  assert.equal(s.teams[0].ids.reduce((sum,id)=>sum+s.teams[0].squad[id].stats.offsides,0),0);
  assert.equal(s.owner,s.events.at(-1).a);assert.equal(s.side,1);
  assert.equal(s.teams[0].squad[s.teams[0].ids[0]].stats.completed,0);
});

test('a direct goal kick reaches a player beyond the second-last opponent and still counts as a completed pass',()=>{
  const s=situation({ball:5,release:90,defenders:[31,36,41,24]});
  s.restart='keeper';
  Engine.advance(s,s.start);
  assert.equal(s.events.at(-1).kind,'restart');assert.equal(s.passRestart,'goalKick');
  // Place both sides as the kick is taken, after the restart setup segment.
  const setup=situation({ball:5,release:90,defenders:[31,36,41,24]});
  s.motion.to=setup.motion.to; s.motion.ballTo=setup.motion.ballTo;
  const {s:played}=findPlay(s,(next,e)=>{
    assert.notEqual(e.kind,'offside');
    return e.kind==='pass';
  });
  assert.equal(played.passRestart,undefined);
  assert.equal(played.teams[0].squad[s.owner].stats.completed,1);
});

test('a defender who reaches the passing lane first intercepts ahead of the defender nearest the destination',()=>{
  const from={x:0,y:34},to={x:60,y:34};
  const halfway={id:'screen',x:29,y:34,speed:6.2},deep={id:'cover',x:59,y:34,speed:6.2};
  const cut=Engine.interceptPass(from,to,[deep,halfway]);
  assert.equal(cut.player,halfway);assert.equal(cut.point.x,30);assert.equal(cut.travel,2);
  const {s,before}=findPlay(situation({ball:10,release:65,lane:true,defenders:[102,98,25,68]}),(now,e,snapshot)=>{
    if(e.kind!=='intercept')return false;
    // The frozen previous model always chose the defender nearest the receiving point.
    const old=JSON.parse(snapshot);delete old.decisionVersion;
    Engine.advance(old,old.start+old.next);
    const prior=old.events.at(-1);
    return prior.kind==='intercept' && e.a===now.teams[1].ids[2] && prior.a!==e.a && now.motion.travel<old.motion.travel;
  });
  const interceptor=s.events.at(-1).a;
  // A cut-out next to the receiver counts as a tackle (playTypes.tactics.receiverDuel).
  const stats=s.teams[1].squad[interceptor].stats;
  const move=s.events.at(-1).move;
  assert.equal(move==='tackle'?stats.tackles:move==='recovery'?stats.recoveries:stats.interceptions,1);
  assert.equal(s.side,1);assert.equal(s.owner,interceptor);
  assert.equal(JSON.parse(before).side,0);
});

test('a frozen v2 match changes formation at 15 minutes and finishes with the original engine event and report digest',()=>{
  Engine.configure({...read('model'),fitnessVersion:undefined,traitPriors:undefined,matchContext:undefined,personality:undefined,playTypes:undefined,movementModel:undefined,decisionModel:undefined});
  const s=game();delete s.decisionVersion;delete s.reportNameVersion;
  Engine.configure(read('model'));
  // The byte digest includes names. Replay the original matchday roster's spellings
  // even after the bundled season refreshes a player's translations.
  const historical=JSON.parse(gunzipSync(fs.readFileSync(new URL('./fixtures/venue-v3-minute-20.json.gz',import.meta.url))));
  for(const team of s.teams){
    const roster=historical.teams.find(old=>old.club===team.club).squad;
    for(const player of Object.values(team.squad)){
      const old=roster[player.id];
      Object.assign(player,{en:old.en,zh:old.zh,ja:old.ja});
      delete player.stats.offsides;
    }
  }
  Engine.advance(s,s.start+900);Engine.tactics(s,0,'shape','3-5-2');Engine.advance(s,s.start+8200);
  assert.equal(s.phase,'final');
  const report=Engine.report(s);
  const digest=createHash('sha256').update(JSON.stringify({score:s.score,events:s.events,report})).digest('hex');
  assert.equal(digest,'a2b2e23af0991df6e02c82e273a2f9ae58c52f52bb629c056d243b6a04852518');
});
