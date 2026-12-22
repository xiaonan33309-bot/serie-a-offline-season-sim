import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const resource=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const season=resource('season');
Engine.configure(resource('model'));
const f={...season.fixtures[0],status:'scheduled',kickoff:140000};
const clubs=[f.home,f.away].map(id=>season.clubs.find(club=>club.id===id));
const players=clubs.map(club=>season.players.filter(p=>p.club===club.id).map(p=>({...p,statsCovered:true,availability:'available'})));
const input={f,clubs,players,now:99800,seed:71429,verified:true,controlled:0,incidentVersion:1};
const tenth=value=>Math.round(value*10);

test('archived movements match the original game through pauses, tactical changes and both halves',()=>{
  const initial=Device.start(input);
  Device.restore(initial);
  const expected=Engine.make(input),samples=new Map();
  const sample=elapsed=>{
    const now=expected.start+elapsed;
    Engine.advance(expected,now);
    Device.tickQuiet(f.id,now);
    if(expected.phase==='playing')samples.set(expected.elapsed,structuredClone(expected.motion));
  };
  sample(0);
  assert.equal(Device.replayPitch(f.id),null);
  assert.throws(()=>Device.finalView(f.id),/missing/);
  while(expected.next<=128)sample(expected.next);
  sample(128);
  Device.command(f.id,expected.start+128,0,'shape','3-5-2');
  Engine.tactics(expected,0,'shape','3-5-2');
  const interrupted=Device.interrupt(f.id,expected.start+128);
  Device.release(f.id);Device.restore(interrupted);
  Device.resume(f.id,expected.start+188,f);
  expected.start+=60;
  const beforeForecast=Device.save(f.id);
  assert.equal(Device.finishTime(f.id),Device.forecast(beforeForecast));
  assert.equal(Device.save(f.id),beforeForecast);

  while(expected.phase==='playing')sample(expected.next);
  assert.equal(expected.phase,'break');
  const halfStart=expected.elapsed,team=expected.teams[0];
  const swap={out:team.ids[3],in:team.bench.find(id=>team.squad[id].role!=='GK')};
  const subTime=expected.start+halfStart+200;
  Device.command(f.id,subTime,0,'sub',[swap]);
  Engine.tactics(expected,0,'sub',[swap],subTime);
  const beforeRestore=Device.save(f.id);
  Device.release(f.id);Device.restore(beforeRestore);
  sample(expected.next);
  while(expected.phase==='playing')sample(expected.next);
  assert.equal(expected.phase,'final');

  const saved=Device.save(f.id),archived=JSON.parse(saved);
  const pitch=Device.replayPitch(f.id);
  assert.deepEqual(pitch,archived.replayPitch);
  delete archived.replayPitch;
  // Device-only bookkeeping for the shared match record (Device.share).
  assert.deepEqual(archived.managerLog.map(d=>d.kind),['shape','sub']);assert.equal(archived.shareStart.length,2);
  delete archived.managerLog;delete archived.shareStart;
  assert.deepEqual(archived,JSON.parse(JSON.stringify(expected)));
  assert.equal(pitch.version,1);
  assert.equal(pitch.frames[0][0],0);
  assert.equal(pitch.frames.at(-1)[1],expected.elapsed);
  const indexOf=id=>pitch.players.indexOf(id);
  const place=new Map();let restarted=false,previousEnd=0;
  for(const frame of pitch.frames){
    const [begin,end,travel,delay,source,receiver,...points]=frame;
    assert.equal(begin,previousEnd);
    assert.ok(end>begin);
    previousEnd=end;
    assert.ok(frame.every(Number.isSafeInteger));
    const original=samples.get(begin);
    if(!original){
      assert.ok(begin===halfStart||begin===halfStart+200);
      restarted=true;
      const ids=frame.filter((_,i)=>i>=10&&(i-10)%5===0)
        .map(index=>pitch.players[index<0?-index-1:index]);
      assert.ok(ids.includes(begin===halfStart?swap.out:swap.in));
      assert.ok(!ids.includes(begin===halfStart?swap.in:swap.out));
      continue;
    }
    assert.deepEqual([begin,end,travel,delay,source,receiver],
      [original.begin,original.end,tenth(original.travel),tenth(original.delay),indexOf(original.sourceID),indexOf(original.receiverID)]);
    assert.deepEqual(points.slice(0,4),[original.ballFrom.x,original.ballFrom.y,original.ballTo.x,original.ballTo.y].map(tenth));
    assert.equal(points.length-4,original.to.length*5);
    original.to.forEach((to,i)=>{
      // Outfield players draw their own runs (Engine.pitchMotion); keepers stay the engine's.
      const from=original.from[i],index=indexOf(to.id),drawn=points.slice(4+i*5,9+i*5);
      assert.equal(drawn[0],to.keeper ? -index-1 : index);
      if(to.keeper)assert.deepEqual(drawn.slice(1),[from.x,from.y,to.x,to.y].map(tenth));
      // Everyone starts a movement where the previous one left him.
      if(!to.keeper&&place.has(index)&&begin!==0&&!restarted)assert.deepEqual(drawn.slice(1,3),place.get(index));
      place.set(index,drawn.slice(3));
    });
    restarted=false;
  }
  assert.ok(Buffer.byteLength(JSON.stringify(pitch))<700000);
  assert.deepEqual(Device.finalView(f.id).score,expected.score);
  assert.equal(Device.finalView(f.id).elapsed,expected.elapsed);
  assert.equal(Device.save(f.id),saved);
  Device.release(f.id);Device.restore(saved);
  assert.deepEqual(Device.replayPitch(f.id),pitch);
  Device.release(f.id);
});

test('background catch-up produces the same recording and legacy or abandoned saves expose no pitch',()=>{
  const initial=Device.start(input);
  Device.restore(initial);
  for(let t=input.now;t<input.now+8500;t+=67)Device.tickQuiet(f.id,t);
  const expected=Device.save(f.id);
  Device.release(f.id);Device.restore(initial);
  Device.tickQuietMany([f.id],input.now+9500);
  assert.equal(Device.save(f.id),expected);
  const legacy=JSON.parse(expected);
  delete legacy.replayPitch;
  Device.restore(JSON.stringify(legacy));
  assert.equal(Device.replayPitch(f.id),null);
  Device.restore(JSON.stringify({...JSON.parse(expected),phase:'abandoned'}));
  assert.equal(Device.replayPitch(f.id),null);
  Device.release(f.id);
  assert.equal(Device.replayPitch(f.id),null);
});

test('drawn players move as real ones do and never change the match',()=>{
  // Real values from the same measurements on tracking data (Tools/fit-movement.py): 0.7% of
  // players more than 2 m offside, defenders spread 5.2 m in depth, side 33-36 m long, 2.1 m/s.
  const sum={beyond:0,n:0,engine:0,depth:0,lines:0,long:0,sides:0,way:0,time:0,covered:0};
  for(const seed of [71429,5]){
    const plain=Engine.make({...input,seed});Engine.advance(plain,plain.start+3*3600);
    Device.restore(Device.start({...input,seed}));
    const s=JSON.parse(Device.save(f.id));Device.release(f.id);
    while(s.phase!=='final'){
      Engine.advance(s,s.start+Math.max(s.next,s.elapsed+1));
      if(s.phase!=='playing'||s.referee?.waiting||s.motion.end<=s.motion.begin)continue;
      const view=Engine.pitchMotion(s),{receiverID,sourceID,ballTo}=s.motion;
      assert.equal(Engine.pitchMotion(s),view);
      for(const m of [view,s.motion])for(const p of m.to){
        if(p.keeper||p.id===receiverID||p.id===sourceID)continue;
        const flipped=(s.half===2?1:0)^p.side,x=q=>flipped?105-q.x:q.x;
        const line=Math.max(52.5,x(ballTo),m.to.filter(q=>q.side!==p.side).map(x).sort((a,b)=>b-a)[1]);
        if(m===view)sum.n++;if(x(p)>line+2)sum[m===view?'beyond':'engine']++;
      }
      view.to.forEach((p,i)=>{
        const from=view.from[i],way=Math.hypot(p.x-from.x,p.y-from.y);
        assert.ok(p.x>=0&&p.x<=105&&p.y>=0&&p.y<=68);
        if(!p.keeper){assert.ok(way<=9.5*(view.end-view.begin)+6);sum.way+=way;sum.time+=view.end-view.begin}
        for(let j=0;j<i;j++)if(Math.hypot(p.x-view.to[j].x,p.y-view.to[j].y)<1.5)sum.covered++;
      });
      for(const side of [0,1]){
        const back=s.teams[side].ids.slice(1,5).map(id=>view.to.find(p=>p.id===id)?.x).filter(Number.isFinite);
        const all=view.to.filter(p=>p.side===side&&!p.keeper).map(p=>p.x),mean=back.reduce((a,b)=>a+b,0)/back.length;
        sum.depth+=Math.sqrt(back.reduce((a,b)=>a+(b-mean)**2,0)/back.length);sum.long+=Math.max(...all)-Math.min(...all);sum.sides++;
      }
    }
    // Same score, events, positions and random numbers as without a drawn pitch.
    assert.deepEqual([s.score,s.events,s.motion,s.rng],[plain.score,plain.events,plain.motion,plain.rng]);
  }
  const share=sum.beyond/sum.n,depth=sum.depth/sum.sides,long=sum.long/sum.sides,pace=sum.way/sum.time;
  assert.ok(share<.015&&sum.engine/sum.n>.03,`offside ${share}, engine ${sum.engine/sum.n}`);
  assert.ok(depth>3.2&&depth<7,`back line depth ${depth}`);
  assert.ok(long>27&&long<42,`side length ${long}`);
  assert.ok(pace>1.5&&pace<2.7,`pace ${pace}`);
  assert.ok(sum.covered/sum.n<.002,`covered shirts ${sum.covered}/${sum.n}`);
});
