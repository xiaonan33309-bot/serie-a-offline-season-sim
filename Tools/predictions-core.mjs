// Locked pre-match score predictions (Models/predictions.json).
//
// One minute before each real Serie A kickoff the forecast is written once and never
// changed again, so every phone shows the same prediction and nobody can edit it after
// the match has started. When the real result is known it is stored next to it.
//
// The forecast is the app's own: the dynamic attack/defence ratings (ratings.js) from
// every real result before the match day, then, when the model carries it, the missing-
// regulars effect (model.availabilityModel) from the real injury/suspension list
// (Models/availability.json) and this season's real league minutes (Tools/rating-input.json).
// Official line-ups are not public in a source we can read, so only players ruled out
// count as missing, measured from the league average of that day.
//
// Pick: the most likely result (home win / draw / away win), then the most likely score
// with that result. That is what "correct result %" and "exact score %" judge.
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/ratings.js';

const R=globalThis.Ratings,F=globalThis.Feeds;
export const LOCK_BEFORE=60;      // seconds before kickoff the prediction is written
export const LOCK_WINDOW=120;     // a run that wakes later than planned still locks until this close
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));

export function emptyFile(now){
  return {format:1,season:'2026/27',startedAt:iso(now),updatedAt:iso(now),
    method:'ratings.js dynamic team ratings + missing regulars (availabilityModel) when available; pick = most likely result, then most likely score with it; locked 60 s before kickoff',
    predictions:{}};
}
export const iso=t=>new Date(t*1000).toISOString().replace(/\.\d{3}Z$/,'Z');

/// Real schedule as the app sees it: OpenFootball scores plus the Italian Wikipedia calendar.
export function realSchedule(season,doc,wiki,now){
  return F.openSchedule(season.clubs,season.fixtures,doc,wiki,now);
}

/// Share of each club's regular eleven (top 11 by this season's real minutes, each
/// weighted by his share of club minutes x 11) ruled out for a kickoff.
export function missingByClub(ratingInput,availability,kickoff){
  if(!ratingInput||!availability?.players)return null;
  const made=Date.parse(availability.generatedAt)/1000;
  if(!Number.isFinite(made))return null;
  const stats=ratingInput.seasons?.[0]?.stats||{},clubs={};
  for(const p of ratingInput.players||[]){
    const m=Math.max(0,stats[p.id]?.minutes??0);
    (clubs[p.club]??=[]).push({id:p.id,qid:p.qid,m});
  }
  const out={};
  for(const [club,list] of Object.entries(clubs)){
    const total=list.reduce((a,p)=>a+p.m,0);
    if(total<=0)continue;
    out[club]=list.sort((a,b)=>b.m-a.m).slice(0,11).reduce((a,p)=>{
      const e=availability.players[p.id]??(p.qid&&availability.players[p.qid]);
      if(!e||!['out','suspended'].includes(e.status))return a;
      // Valid from a day before the list until the expected return, or ten days when none is
      // given. (The app also covers the club's next match beyond that; a list here is hours old.)
      const until=e.until?Date.parse(e.until+'T00:00:00Z')/1000:made+10*86400;
      if(kickoff<made-86400||kickoff>=until)return a;
      return a+11*p.m/total;
    },0);
  }
  return Object.keys(out).length>=18?out:null;
}

export function pick(goals,rho){
  const m=R.scoreMatrix(goals[0],goals[1],rho),probs=[0,0,0],best=[null,null,null];
  for(let i=0;i<m.length;i++)for(let j=0;j<m.length;j++){
    const k=i>j?0:i===j?1:2,v=m[i][j];probs[k]+=v;
    if(!best[k]||v>best[k][2])best[k]=[i,j,v];
  }
  const r=probs.indexOf(Math.max(...probs));
  return {probs,result:['H','D','A'][r],score:best[r].slice(0,2),scoreP:best[r][2]};
}

/// The forecast for one fixture, from results before its match day.
export function forecast({season,schedule,model,history,availability,ratingInput},f){
  const p=model.ratingModel.params;
  R.configure(p,history);
  const out=R.season({clubs:season.clubs,fixtures:schedule});
  const base=out.forecasts[f.id];
  if(!base)return null;
  let goals=base.goals.slice(),adjust=null;
  const am=model.availabilityModel,miss=am?.version===1?missingByClub(ratingInput,availability,f.kickoff):null;
  if(miss&&Number.isFinite(miss[f.home])&&Number.isFinite(miss[f.away])){
    const vals=Object.values(miss),centre=vals.reduce((a,b)=>a+b,0)/vals.length,cap=am.cap??.35;
    const m=[miss[f.home],miss[f.away]];
    goals=goals.map((g,i)=>g*Math.exp(clamp(am.own*(m[i]-centre)+am.opponent*(m[1-i]-centre),-cap,cap)));
    adjust={missing:m.map(v=>+v.toFixed(3)),centre:+centre.toFixed(3),availability:availability.version};
  }
  const r=pick(goals,p.rho);
  return {goals:goals.map(v=>+v.toFixed(3)),probs:r.probs.map(v=>+v.toFixed(4)),result:r.result,score:r.score,
    scoreP:+r.scoreP.toFixed(4),ratingsThrough:base.asOf??null,...(adjust?{availability:adjust}:{})};
}

/// Seconds to wait before the next lock, or null when no kickoff is within the horizon.
export function nextLock(file,schedule,now,horizon){
  const due=schedule.filter(f=>f.status==='scheduled'&&Number.isFinite(f.kickoff)&&f.kickoff>now&&
    f.kickoff-now<=horizon&&!locked(file,f));
  if(!due.length)return null;
  const first=Math.min(...due.map(f=>f.kickoff));
  return {wait:Math.max(0,first-LOCK_BEFORE-15-now),kickoff:first,fixtures:due.filter(f=>f.kickoff===first).map(f=>f.id)};
}
const locked=(file,f)=>{const e=file.predictions[f.id];return !!e&&e.status!=='void'};

/// Lock every fixture starting within LOCK_WINDOW, record finished results, void
/// predictions of matches that were postponed. Returns the list of changes.
export function update(file,ctx,now){
  const changes=[];
  for(const f of ctx.schedule){
    const e=file.predictions[f.id];
    if(e&&e.status!=='void'){
      if(f.status==='final'&&Array.isArray(f.score)&&e.status!=='final'){
        // Only a match that started after the lock counts.
        if(e.kickoff>Date.parse(e.lockedAt)/1000){e.actual=f.score;e.status='final';e.settledAt=iso(now);changes.push('final '+f.id)}
      }else if(e.status==='locked'&&(f.status==='postponed'||Number.isFinite(f.kickoff)&&f.kickoff-e.kickoff>3*3600)){
        e.status='void';e.voidedAt=iso(now);changes.push('void '+f.id);
      }
      if(e.status!=='void')continue;
    }
    if(f.status!=='scheduled'||!Number.isFinite(f.kickoff))continue;
    const left=f.kickoff-now;
    if(left>0&&left<=LOCK_WINDOW){
      const fc=forecast(ctx,f);if(!fc)continue;
      const previous=e?.status==='void'?{voided:[...(e.voided||[]),{kickoff:e.kickoff,lockedAt:e.lockedAt,score:e.score}]}:{};
      file.predictions[f.id]={round:f.round,home:f.home,away:f.away,kickoff:f.kickoff,lockedAt:iso(now),
        status:'locked',...fc,actual:null,...previous};
      changes.push('lock '+f.id);
    }else if(left<=0&&!e&&f.kickoff>Date.parse(file.startedAt)/1000+LOCK_WINDOW){
      // Kickoff passed without a run in time: say so instead of predicting late.
      file.predictions[f.id]={round:f.round,home:f.home,away:f.away,kickoff:f.kickoff,status:'missed',actual:null};
      changes.push('missed '+f.id);
    }
  }
  for(const e of Object.values(file.predictions))if(e.status==='missed'){
    const f=ctx.schedule.find(x=>x.home===e.home&&x.away===e.away);
    if(f?.status==='final'&&Array.isArray(f.score)&&!e.actual){e.actual=f.score;changes.push('missed-final '+f.id)}
  }
  if(changes.length)file.updatedAt=iso(now);
  return changes;
}

/// Accuracy over settled predictions (also computed in the app).
export function summary(file){
  const rows=Object.values(file.predictions).filter(e=>e.status==='final'&&e.actual);
  const res=s=>s[0]>s[1]?'H':s[0]===s[1]?'D':'A';
  const n=rows.length,correct=rows.filter(e=>e.result===res(e.actual)).length,
    exact=rows.filter(e=>e.score[0]===e.actual[0]&&e.score[1]===e.actual[1]).length,
    rps=rows.reduce((a,e)=>a+R.rps(e.probs,'HDA'.indexOf(res(e.actual))),0);
  return {n,correct,exact,rps:n?rps/n:null};
}
