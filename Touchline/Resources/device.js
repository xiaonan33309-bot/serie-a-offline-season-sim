(function(g){
'use strict';
const sessions=new Map();
const commands=new WeakMap(), deadlines=new WeakMap();
const displays=new WeakMap();
let nextDisplayRevision=0;
function visible(s,time){return s.phase==='playing'&&s.reveal&&time<s.reveal.at?s.reveal:{score:s.score,count:s.events.length}}
// Match speed. The engine runs on match seconds counted from s.start; s.pace maps the
// device clock onto them. A change of speed re-anchors the mapping at the current moment,
// so the match never jumps. Without s.pace one match second is one real second.
const speeds=[1,2,4,8,16];
// A hold (the manager's lineup or instructions screen is open) freezes match time at s.hold.
function matchTime(s,wall){if(s.hold!=null)return s.hold;const p=s.pace;return p?p.sim+(wall-p.wall)*p.speed:wall}
function deviceTime(s,sim){const p=s.pace;return p?p.wall+(sim-p.sim)/p.speed:sim}
function sessionAt(id,time){
  const s=sessions.get(id);
  if(!s)throw Error('missing');
  const at=s.pausedAt??matchTime(s,time);
  Engine.advance(s,at);
  // Settlement compares the device clock with the moment the match ended.
  if(s.pace&&s.endedAt==null&&(s.phase==='final'||s.phase==='abandoned'))s.endedAt=deviceTime(s,s.start+s.elapsed);
  return [s,at];
}
function clock(s,now){
  const time=Math.min(s.next,Math.max(s.elapsed,now-s.start));
  const inHalf=s.inHalf+(s.phase==='playing'?time-s.elapsed:0);
  return {elapsed:time,clock:Math.floor(inHalf),interval:s.phase==='break'?Math.max(0,Math.ceil(s.next-time)):0,speed:s.pace?.speed??1};
}
function rosterPlayer(p){
  const standout=p.playingTraits&&Object.entries(p.playingTraits)
    .find(([,strength])=>Number.isFinite(strength)&&Math.abs(strength)>=.12);
  const positions=p.providerPosition?[p.providerPosition]:p.positionEvidence;
  return {id:p.id,en:p.en,zh:p.zh,zhHant:p.zhHant,ja:p.ja,number:p.number,role:p.role,availability:p.availability,
    appeared:p.appeared,yellow:p.stats.yellow||0,red:p.stats.red||0,injury:p.injury,played:p.played,fitness:Engine.matchFitness(p),fitnessHistory:p.fitness?.historyKnown,
    playingTendency:standout?{kind:standout[0],direction:standout[1]>0?'high':'low'}:undefined,
    positions:positions?.length?positions:undefined};
}
// Goals and cards shown so far, oldest first: the commentary keeps only the last 35
// events, so the match summary (scorers, bookings) needs its own complete list.
const KEY_EVENTS=new Set(['goal','ownGoal','yellow','red']);
const SHARED_EVENTS=new Set(['goal','ownGoal','yellow','red','sub','injury','penaltyAwarded','save','miss','offside','corner']);
function keyEvents(s,count){return s.events.slice(0,count).filter(e=>KEY_EVENTS.has(e.kind))}
function brief(s,now,timing=clock(s,now)){
  const view=visible(s,timing.elapsed);
  return {fixture:s.fixture,rulesVersion:s.rulesVersion,dataMode:s.dataMode,dataChannel:s.dataChannel,verifiedAt:s.verifiedAt,rosterAsOf:s.rosterAsOf,availabilityAsOf:s.availabilityAsOf,usedCachedData:s.usedCachedData,start:s.start,half:s.half,phase:s.phase,...timing,added:s.added,score:view.score,controlled:s.controlled,confirmed:s.kitConfirmed,motion:Engine.pitchMotion(s),
    events:s.events.slice(Math.max(0,view.count-35),view.count).reverse(),keyEvents:keyEvents(s,view.count),teams:s.teams.map((t,i)=>({club:t.club,shape:t.shape,layout:t.layout,kit:t.kit,ids:t.ids,bench:t.bench,subs:t.subs,windows:t.windows,injuryVacancies:t.injuryVacancies,instructions:t.instructions,players:Object.values(t.squad).map(rosterPlayer),pending:!!s.pending[i]}))};
}
// Squad order and translated names are frozen when a match starts. A display cursor
// belongs to exactly one restored engine instance; an unfamiliar cursor gets a new roster.
function teamUpdate(s,index){
  const t=s.teams[index],players=Object.values(t.squad);
  return {shape:t.shape,layout:t.layout??null,ids:t.ids,subs:t.subs,windows:t.windows,pending:!!s.pending[index],injuryVacancies:t.injuryVacancies,instructions:t.instructions,
    injury:s.incidents&&players.some(p=>p.injury)?players.map(p=>p.injury||null):undefined,
    red:players.some(p=>p.stats.red)?players.map(p=>p.stats.red||0):undefined,
    played:players.map(p=>p.played),yellow:players.map(p=>p.stats.yellow||0),appeared:players.map(p=>p.appeared),
    fitness:s.fitnessVersion===1?players.map(Engine.matchFitness):undefined};
}
function forecast(raw){
  const copy=JSON.parse(raw);
  if(copy.pausedAt!=null)throw Error('paused');
  delete copy.replayPitch;
  Engine.advance(copy,copy.start+3*60*60);
  if(copy.phase!=='final'&&copy.phase!=='abandoned')throw Error('clock');
  return deviceTime(copy,copy.start+copy.elapsed);
}
g.Device={
  start(input){
    const state=Engine.make(input);
    if(speeds.includes(input.speed)&&input.speed!==1)state.pace={speed:input.speed,wall:state.start,sim:state.start};
    state.replayPitch={version:1,players:state.teams.flatMap(team=>Object.keys(team.squad)),frames:[]};
    // The kickoff choices of both sides, kept for the optional shared match record (Device.share).
    state.shareStart=state.teams.map(t=>({club:t.club,shape:t.shape,layout:t.layout??null,ids:t.ids.slice(),bench:t.bench.slice(),instructions:t.instructions??null}));
    return JSON.stringify(state);
  },
  restore(raw){const s=JSON.parse(raw);if(s.version!==1)throw Error('version');sessions.set(s.fixture,s);return s.fixture},
  tick(id,now){return brief(...sessionAt(id,now))},
  // Ability lost by each player in a planned lineup (percent, one decimal); null where none.
  positionFits(id,side,shape,ids,layout){
    const s=sessions.get(id);
    if(!s||![0,1].includes(side)||!Array.isArray(ids))throw Error('missing');
    const t=s.teams[side];
    return ids.map((pid,index)=>{
      const p=pid&&t.squad[pid];
      if(s.positionVersion!==1||!p)return null;
      const fit=Engine.positionFit(s.positionModel,p,shape,index,layout||undefined),base=p.baseSkill||p.skill;
      const drop=-50*(fit.pass/base.pass+fit.duel/base.work);
      return drop>=.05?Math.round(drop*10)/10:null;
    });
  },
  tickDisplay(id,now,previous){
    const [s,at]=sessionAt(id,now),timing=clock(s,at);
    // Between event boundaries the real-time clock advances independently of the teams and ball path.
    // The reveal count also changes inside a segment, when a player actually receives the ball.
    const revision=[s.start,s.elapsed,s.phase,visible(s,timing.elapsed).count,commands.get(s)||0].join(':');
    return revision===previous?{...timing,revision}:{...timing,revision,game:brief(s,at,timing)};
  },
  tickChanges(id,now,previous){
    const [s,at]=sessionAt(id,now),timing=clock(s,at);
    const seen=visible(s,timing.elapsed),command=commands.get(s)||0,old=displays.get(s);
    const known=old && old.revision===previous && old.start===s.start && seen.count>=old.count;
    const segmentChanged=!known || old.elapsed!==s.elapsed || old.phase!==s.phase || old.command!==command;
    if(known && !segmentChanged && seen.count===old.count)return {...timing,revision:old.revision};
    const revision=String(++nextDisplayRevision),motion=Engine.pitchMotion(s);
    displays.set(s,{revision,start:s.start,elapsed:s.elapsed,phase:s.phase,count:seen.count,command,motion});
    if(!known)return {...timing,revision,game:brief(s,at,timing)};
    const first=Math.max(old.count,seen.count-35);
    const update={half:s.half,phase:s.phase,added:s.added,score:seen.score,
      events:s.events.slice(first,seen.count).reverse(),keyEvents:keyEvents(s,seen.count)};
    if(motion!==old.motion)update.motion=motion;
    if(segmentChanged)update.teams=[teamUpdate(s,0),teamUpdate(s,1)];
    return {...timing,revision,update};
  },
  tickQuiet(id,now){const [s,at]=sessionAt(id,now);return {phase:s.phase,score:visible(s,at-s.start).score}},
  tickQuietMany(ids,now){
    return ids.map(id=>{
      try{return {id,...g.Device.tickQuiet(id,now)}}
      catch(error){return {id,error:error.message||'engine'}}
    });
  },
  // Freeze or restart match time while the manager edits the lineup or instructions.
  // Releasing re-anchors the clock at the held moment, so no match time passes while held.
  hold(id,now,on){
    const [s,at]=sessionAt(id,now);
    if(s.phase==='final'||s.phase==='abandoned'||s.pausedAt!=null)return brief(s,at);
    if(on){if(s.hold==null)s.hold=at}
    else if(s.hold!=null){
      const held=s.hold;delete s.hold;
      if(s.pace)s.pace={speed:s.pace.speed,wall:now,sim:held};
      else s.start+=now-held;
    }
    deadlines.delete(s);
    return brief(s,matchTime(s,now));
  },
  interrupt(id,now){
    if(sessions.get(id)?.hold!=null)g.Device.hold(id,now,false);
    const [s,at]=sessionAt(id,now);
    if(s.phase!=='final'&&s.phase!=='abandoned'){s.pausedAt=at;if(s.pace)s.pausedWall=now}
    return JSON.stringify(s);
  },
  resume(id,now,fixture){
    const s=sessions.get(id);
    if(!s||s.phase==='final'||s.phase==='abandoned'||s.pausedAt==null||fixture.id!==id)throw Error('used');
    // A paused simulation can always be resumed; the attempt was reserved at its start.
    if(now<(s.pausedWall??s.pausedAt))throw Error('clock');
    if(s.pace)s.pace={speed:s.pace.speed,wall:now,sim:s.pausedAt};
    else s.start+=now-s.pausedAt;
    delete s.pausedWall;
    s.realKickoff=fixture.kickoff;
    delete s.pausedAt;
    deadlines.delete(s);
    return JSON.stringify(s);
  },
  finishTime(id){
    const source=sessions.get(id);
    if(!source||source.pausedAt!=null||source.hold!=null)throw Error('paused');
    if(deadlines.has(source))return deadlines.get(source);
    // Only the deadline leaves this copy. The live seed, score and statistics stay at the checkpoint.
    const {replayPitch,...forecastState}=source;
    const end=forecast(JSON.stringify(forecastState));
    deadlines.set(source,end);return end;
  },
  forecast,
  // Play the rest of a match at once: match time jumps past any possible full time and the
  // engine plays every remaining event now. The result is recorded as ending at this moment.
  finishNow(id,now){
    const s=sessions.get(id);
    if(!s||s.pausedAt!=null)throw Error('paused');
    if(s.hold!=null)g.Device.hold(id,now,false);
    if(s.phase!=='final'&&s.phase!=='abandoned'){
      // Nobody is on the touchline for the rest: the assistant makes the planned changes.
      s.autoManage=true;
      const end=s.start+4*60*60;
      s.pace={speed:s.pace?.speed??1,wall:now-(end-s.start),sim:s.start};
      Engine.advance(s,end);
      if(s.phase==='final'||s.phase==='abandoned')s.endedAt=Math.min(now,s.endedAt??now);
    }
    commands.set(s,(commands.get(s)||0)+1);deadlines.delete(s);
    return {phase:s.phase,score:s.score};
  },
  // One saved match played to full time, with everything the app stores of it. The engines that do
  // nothing else (MatchFinisher) call this, so the app's own engine never has to load the match.
  settle(raw,now,meta){
    const id=g.Device.restore(raw);
    try{
      const {phase,score}=g.Device.finishNow(id,now),s=sessions.get(id),final=phase==='final';
      return {phase,score,state:JSON.stringify(s),
        check:JSON.stringify({fixture:s.fixture,phase,score,endedAt:s.endedAt,start:s.start,elapsed:s.elapsed}),
        report:JSON.stringify(final?Engine.report(s):[]),share:final&&meta?g.Device.share(id,meta):null};
    }finally{sessions.delete(id)}
  },
  // The manager hands the side to the assistant (the match runs in the background): the
  // engine then makes the same planned substitutions it makes for a computer side.
  autoManage(id,now,on){
    const [s,at]=sessionAt(id,now);
    if(on)s.autoManage=true;else delete s.autoManage;
    commands.set(s,(commands.get(s)||0)+1);deadlines.delete(s);
    return brief(s,at);
  },
  command(id,now,side,kind,value){
    const [s,at]=sessionAt(id,now);
    if(s.pausedAt!=null||![0,1].includes(side))throw Error('control');
    Engine.tactics(s,side,kind,value,at);
    // Every accepted manager decision, with the match moment, for the shared match record.
    (s.managerLog??=[]).push({half:s.half,second:Math.max(0,Math.round(at-s.start)),side,kind,value});
    commands.set(s,(commands.get(s)||0)+1);deadlines.delete(s);
    return brief(s,at);
  },
  speed(id,now,value){
    const [s,at]=sessionAt(id,now);
    if(s.pausedAt!=null||!speeds.includes(value)||s.phase==='final'||s.phase==='abandoned')throw Error('control');
    s.pace={speed:value,wall:now,sim:at};
    commands.set(s,(commands.get(s)||0)+1);deadlines.delete(s);
    return brief(s,at);
  },
  speeds:()=>speeds,
  save(id){return JSON.stringify(sessions.get(id))},report(id){return Engine.report(sessions.get(id))},log(id){return sessions.get(id).events.slice().reverse()},
  finalView(id){
    const s=sessions.get(id);
    if(s?.phase!=='final')throw Error('missing');
    return brief(s,s.start+s.elapsed);
  },
  replayPitch(id){
    const s=sessions.get(id);
    return s?.phase==='final'&&s.replayPitch?.version===1?s.replayPitch:null;
  },
  // A compact, anonymous record of a finished match for model training: model and rules
  // versions, seed, the pre-match plan, both sides' kickoff and final choices, every manager
  // decision, key events and the player report. No device, profile or user identifier.
  share(id,meta){
    const s=sessions.get(id);
    if(s?.phase!=='final')throw Error('missing');
    return JSON.stringify({schema:1,app:meta?.app??null,policy:meta?.policy??null,fixture:s.fixture,realKickoff:s.realKickoff??null,
      model:s.model??null,rulesVersion:s.rulesVersion,seed:s.seed,controlled:s.controlled,dataMode:s.dataMode??null,
      rosterAsOf:s.rosterAsOf??null,availabilityAsOf:s.availabilityAsOf??null,usedCachedData:!!s.usedCachedData,
      plan:s.strengthPlan?.goals??null,score:s.score,
      kickoff:s.shareStart??null,
      final:s.teams.map(t=>({club:t.club,shape:t.shape,layout:t.layout??null,ids:t.ids,instructions:t.instructions??null,subs:t.subs})),
      decisions:s.managerLog??[],autoManaged:!!s.autoManage,
      events:s.events.filter(e=>SHARED_EVENTS.has(e.kind)).map(e=>({side:e.side,half:e.half,minute:e.minute,added:e.added,kind:e.kind,a:e.a??null,b:e.b??null,shotType:e.shotType,shotOrigin:e.shotOrigin})),
      report:Engine.report(s).map(p=>({id:p.id,club:p.club,role:p.role,started:p.started,appeared:p.appeared,entered:p.entered,exited:p.exited,stats:p.stats,injury:p.injury}))});
  },
  release(id){sessions.delete(id);return true},eligible(f,now,used){return Engine.windowReason(f,now,used)},
  projection(clubs,games){return Engine.table(clubs,games)},
  lineupReadiness(players,reference,observedAt){
    const scores={};
    for(const player of players){
      const {estimatedReadiness:score,observedGames}=Engine.fitnessProfile(player,reference,observedAt);
      if(score!=null)scores[player.id]={score,observedGames,expectedGames:player.recentAppearanceFixtures??null};
    }
    return scores;
  },
  draft(players,shape,ids,layout,kickoff){return Engine.lineup(players,shape,ids,layout?Engine.normalizeLayout(layout):undefined,Number.isFinite(kickoff)?kickoff:undefined)},
  // The eleven slots of a board as the tactics screen draws them: role and [x,y] in metres.
  board(shape,layout){return Engine.slots(shape,layout?Engine.normalizeLayout(layout):undefined).map(slot=>({role:slot.role,x:slot.x,y:slot.y}))},
  normalizeLayout(layout){return Engine.normalizeLayout(layout)}
};
g.callJSON=function(group,method,args){const result=g[group][method](...JSON.parse(args));return JSON.stringify(result??null)};
})(globalThis);

