// Dynamic team strength for pre-match forecasts and the match engine.
//
// Each club carries a log attack and a log defence rating. Before a match the
// expected goals are lambdaHome = exp(mu + home + attackHome + defenceAway) and
// lambdaAway = exp(mu + attackAway + defenceHome); a positive defence rating
// concedes more. After the match every rating moves by k * (goals - expected),
// the gradient of the Poisson log-likelihood, so a surprising result moves the
// ratings more than an expected one. This is a goal-based Elo for attack and
// defence separately (Maher 1982; Dixon & Coles 1997; Koopman & Lit 2015; Hvattum
// & Arntzen 2010; Constantinou & Fenton 2013 pi-ratings), fitted by minimising the
// ranked probability score of 1X2 forecasts on later seasons.
//
// Promoted clubs start from their Serie B rating moved by a fitted league gap;
// clubs with no history start from the fitted newcomer prior. Between seasons each
// rating regresses part of the way to the league mean. Score probabilities use the
// Dixon-Coles low-score correction.
//
// Three club effects, each fitted on the same walk-forward score and zero when its
// parameter is absent (older parameter sets forecast exactly as before):
//   * heritage: every club keeps a slow long-run level (baseRate per season), and
//     between seasons ratings regress towards heritage x that level rather than
//     to the league mean, so a big club's slump fades faster than a small club's run;
//   * club home advantage: each club learns its own deviation from the league home
//     edge (kTeamHome), shrunk between seasons;
//   * form streak: a run of wins or losses (up to 5) shifts attack and defence by
//     streak x the run length / 5, beyond what the ratings already absorbed.
(function(g){
'use strict';
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
const DAY=86400;
function seasonOf(day){const [y,m]=day.split('-').map(Number);return m>=7?y:y-1}
function fresh(p,league){
  // A club first seen in the second tier sits at the Serie B mean; a club first
  // seen in Serie A without history starts at the promoted-club prior.
  return league===2?{att:0,def:0,league:2,games:0,last:null,baseAtt:0,baseDef:0,homeAdv:0,run:0}:{att:p.newAttack,def:p.newDefence,league:1,games:0,last:null,baseAtt:p.newAttack,baseDef:p.newDefence,homeAdv:0,run:0};
}
function create(p){return {teams:{},mu:p.mu,home:p.home,mu2:p.mu2,home2:p.home2,season:null,matches:0,through:null}}
function team(state,p,name,league){
  let t=state.teams[name];
  if(!t){t=state.teams[name]=fresh(p,league);return t}
  if(t.league!==league){
    // Promotion or relegation: move onto the other division's scale.
    const sign=league===1?-1:1;
    t.att+=sign*p.gapAttack;t.def-=sign*p.gapDefence;t.league=league;
  }
  return t;
}
function newSeason(state,p,season){
  if(state.season===season)return;
  if(state.season!==null){
    for(const t of Object.values(state.teams)){
      const keep=p.heritage??0,rate=p.baseRate??0;
      // The long-run level follows the season just played, slowly.
      t.baseAtt=(t.baseAtt??t.att)+rate*(t.att-(t.baseAtt??t.att));t.baseDef=(t.baseDef??t.def)+rate*(t.def-(t.baseDef??t.def));
      t.att=t.att*(1-p.regress)+p.regress*keep*t.baseAtt;t.def=t.def*(1-p.regress)+p.regress*keep*t.baseDef;
      t.homeAdv=(t.homeAdv??0)*(1-(p.homeRegress??0));t.seasonGames=0;
    }
  }
  // This season's own scoring level (kSeasonMu) starts again from zero each season.
  state.seasonMu=0;
  state.season=season;
}
function expected(state,h,a,league,p){
  // spread < 1 tempers lopsided matchups, which raw ratings overstate.
  const mu=(league===2?state.mu2:state.mu+(state.seasonMu??0)),home=(league===2?state.home2:state.home)+(h.homeAdv??0),s=p.spread??1;
  const form=t=>(p.streak??0)*clamp(t.run??0,-5,5)/5;
  return [Math.exp(mu+home+s*(h.att+a.def)+form(h)-form(a)),Math.exp(mu+s*(a.att+h.def)+form(a)-form(h))];
}
// match: {day, home, away, hg, ag, league}
function update(state,p,m){
  newSeason(state,p,seasonOf(m.day));
  const h=team(state,p,m.home,m.league),a=team(state,p,m.away,m.league);
  const [lh,la]=expected(state,h,a,m.league,p);
  // Cap the residual so one 7-0 does not rewrite a club.
  // Shots on target say more about a side's quality than its goals (a goal is a rare,
  // noisy event): where the match has them, the rating learns from a blend of goals and
  // shots on target x their average conversion (shotWeight, shotGoal; 0 = goals only).
  const w=Number.isFinite(m.hst)&&Number.isFinite(m.ast)?p.shotWeight??0:0;
  const gh=w?(1-w)*Math.min(m.hg,p.cap)+w*(p.shotGoal??.29)*m.hst:Math.min(m.hg,p.cap);
  const ga=w?(1-w)*Math.min(m.ag,p.cap)+w*(p.shotGoal??.29)*m.ast:Math.min(m.ag,p.cap);
  const eh=clamp(gh-lh,-3,3),ea=clamp(ga-la,-3,3);
  // New and promoted clubs learn faster until a dozen matches establish them.
  const rate=t=>p.k*(1+p.kNew*Math.exp(-(t.seasonGames||0)/p.kNewGames));
  const kh=rate(h),ka=rate(a);
  h.att+=kh*eh*p.attackShare;a.def+=ka*eh*(1-p.attackShare);
  a.att+=ka*ea*p.attackShare;h.def+=kh*ea*(1-p.attackShare);
  if(m.league===2){state.mu2+=p.kMu*(eh+ea)/2;state.home2+=p.kHome*(eh-ea)/2}
  else{state.mu+=p.kMu*(eh+ea)/2;state.home+=p.kHome*(eh-ea)/2;if(p.kSeasonMu)state.seasonMu=clamp((state.seasonMu??0)+p.kSeasonMu*(eh+ea)/2,-.2,.2)}
  if(p.kTeamHome)h.homeAdv=clamp((h.homeAdv??0)+p.kTeamHome*(eh-ea)/2,-.3,.3);
  const run=(t,r)=>{t.run=r>0?Math.max(0,t.run??0)+1:r<0?Math.min(0,t.run??0)-1:0};
  run(h,Math.sign(m.hg-m.ag));run(a,Math.sign(m.ag-m.hg));
  for(const t of [h,a]){t.games++;t.seasonGames=(t.seasonGames||0)+1;t.last=m.day}
  state.matches++;state.through=m.day;
  return [lh,la];
}
function poisson(l,n){let p=Math.exp(-l);const out=[p];for(let i=1;i<=n;i++){p*=l/i;out.push(p)}return out}
function scoreMatrix(lh,la,rho,n=10){
  const ph=poisson(lh,n),pa=poisson(la,n),m=[];let total=0;
  for(let i=0;i<=n;i++){m.push([]);for(let j=0;j<=n;j++){
    let tau=1;
    if(i===0&&j===0)tau=1-lh*la*rho;else if(i===0&&j===1)tau=1+lh*rho;else if(i===1&&j===0)tau=1+la*rho;else if(i===1&&j===1)tau=1-rho;
    const v=Math.max(0,ph[i]*pa[j]*tau);m[i].push(v);total+=v;
  }}
  for(const row of m)for(let j=0;j<row.length;j++)row[j]/=total;
  return m;
}
// Win/loss calibration on top of the goal model. The Poisson goals are right on
// average, but historically the favourite wins more often than they imply
// (Serie A 2018-25: favourites priced 40-70% won 4-7 points more). sharpen > 0
// moves win probability from the underdog to the favourite and drawGap < 0
// trims the draw as the gap between the sides grows; the score matrix is
// reweighted region by region so the likely scores agree with the probabilities.
function calibrate(probs,sharpen=0,drawGap=0){
  const [h0,d0,a0]=probs;if(!(sharpen||drawGap)||!(h0+a0>0))return probs;
  const d=clamp(d0*Math.exp(drawGap*Math.abs(h0-a0)),0,.95),k=(1-d)/(h0+a0);
  let h=h0*k,a=a0*k;const s=h+a,t=Math.pow(h,1+sharpen),u=Math.pow(a,1+sharpen);
  h=s*t/(t+u);a=s*u/(t+u);return [h,d,a];
}
function outcome(lh,la,rho,sharpen=0,drawGap=0){
  const m=scoreMatrix(lh,la,rho);let H=0,D=0,A=0;
  for(let i=0;i<m.length;i++)for(let j=0;j<m.length;j++){const v=m[i][j];if(i>j)H+=v;else if(i===j)D+=v;else A+=v}
  const c=calibrate([H,D,A],sharpen,drawGap),w=[H>0?c[0]/H:1,D>0?c[1]/D:1,A>0?c[2]/A:1];
  const scores=[];
  for(let i=0;i<=5&&i<m.length;i++)for(let j=0;j<=5&&j<m.length;j++)scores.push([i,j,m[i][j]*w[i>j?0:i===j?1:2]]);
  scores.sort((a,b)=>b[2]-a[2]);
  return {probs:c,likely:scores.slice(0,3).map(([h,a,p])=>({score:[h,a],p}))};
}
function rps(probs,result){
  const o=[0,0,0];o[result]=1;let c1=0,c2=0,s=0;
  for(let i=0;i<2;i++){c1+=probs[i];c2+=o[i];s+=(c1-c2)**2}
  return s/2;
}
function predict(state,p,home,away,league=1){
  const h=state.teams[home]?{...state.teams[home]}:fresh(p,league);
  const a=state.teams[away]?{...state.teams[away]}:fresh(p,league);
  for(const t of [h,a])if(t.league!==league){const sign=league===1?-1:1;t.att+=sign*p.gapAttack;t.def-=sign*p.gapDefence}
  const goals=expected(state,h,a,league,p).map(v=>clamp(v,.2,4.5));
  return {goals,...outcome(goals[0],goals[1],p.rho,p.sharpen??0,p.drawGap??0),known:[!!state.teams[home],!!state.teams[away]]};
}
function decodeHistory(history){
  const names=history.teams;
  // Optional per-match shots and shots on target (Serie A from football-data): [.., hs, as, hst, ast].
  return history.matches.map(([day,h,a,hg,ag,league,hs,as,hst,ast])=>({day,home:names[h],away:names[a],hg,ag,league,...(Number.isFinite(hst)?{hs,as,hst,ast}:{})}));
}
// Replay the history, then this season's finished fixtures in date order. Each
// fixture's forecast uses only results from earlier days, so a past fixture shows
// what the model would have said before it was played.
// The app loads the fitted parameters and bundled history once.
let configured=null;
function configure(params,history){configured={params,history:decodeHistory(history),through:history.through};return true}
function season(input){
  const p=input.params||configured?.params,clubs=input.clubs||[],names=new Map(clubs.map(c=>[c.id,c.official||c.en]));
  if(!p)throw Error('ratings');
  const state=create(p);
  const decoded=input.history?decodeHistory(input.history):configured?.history||[];
  const history=decoded.filter(m=>!input.before||m.day<input.before);
  const current=(input.fixtures||[]).filter(f=>names.has(f.home)&&names.has(f.away));
  const finals=current.filter(f=>f.status==='final'&&Array.isArray(f.score)&&f.score.length===2&&typeof f.day==='string')
    .map(f=>({day:f.day,home:names.get(f.home),away:names.get(f.away),hg:f.score[0],ag:f.score[1],league:1,id:f.id}));
  const known=new Set(finals.map(m=>m.day+'|'+m.home+'|'+m.away));
  const all=[...history.filter(m=>!known.has(m.day+'|'+m.home+'|'+m.away)),...finals].sort((x,y)=>x.day<y.day?-1:x.day>y.day?1:0);
  const order=current.map(f=>({f,day:typeof f.day==='string'?f.day:'9999-12-31'})).sort((x,y)=>x.day<y.day?-1:x.day>y.day?1:0);
  const forecasts={};let i=0;
  for(const {f,day} of order){
    while(i<all.length&&all[i].day<day)update(state,p,all[i++]);
    if(state.season!==null&&seasonOf(day)!==state.season&&day!=='9999-12-31')newSeason(state,p,seasonOf(day));
    const r=predict(state,p,names.get(f.home),names.get(f.away));
    forecasts[f.id]={goals:r.goals.map(v=>+v.toFixed(4)),probs:r.probs.map(v=>+v.toFixed(4)),
      likely:r.likely.map(x=>({score:x.score,p:+x.p.toFixed(4)})),asOf:state.through};
  }
  while(i<all.length)update(state,p,all[i++]);
  const table=clubs.map(c=>{
    const t=state.teams[names.get(c.id)]||fresh(p,1);
    const scale=t.league===2?{att:-p.gapAttack,def:p.gapDefence}:{att:0,def:0};
    const att=t.att+scale.att,def=t.def+scale.def;
    return {club:c.id,attack:+att.toFixed(4),defence:+def.toFixed(4),
      goalsFor:+Math.exp(state.mu+att+state.home/2).toFixed(3),goalsAgainst:+Math.exp(state.mu+def+state.home/2).toFixed(3),
      rating:+((att-def)*100).toFixed(1),games:t.games};
  }).sort((a,b)=>b.rating-a.rating);
  return {version:1,through:state.through,mu:state.mu,home:state.home,forecasts,table};
}
// Engine input for one fixture: the expected goals of each side before kickoff.
function fixture(input){
  const all=season(input),f=all.forecasts[input.fixtureID];
  if(!f)return null;
  return {version:1,goals:f.goals,probs:f.probs,asOf:f.asOf};
}
// Walk-forward evaluation for fitting and tests.
function evaluate(history,p,fromSeason){
  const state=create(p);let n=0,score=0,loss=0,goalLoss=0;const rows=[];
  for(const m of decodeHistory(history)){
    const s=seasonOf(m.day);
    if(m.league===1&&s>=fromSeason){
      newSeason(state,p,s);
      const r=predict(state,p,m.home,m.away,1),res=m.hg>m.ag?0:m.hg===m.ag?1:2;
      score+=rps(r.probs,res);loss-=Math.log(Math.max(1e-9,r.probs[res]));n++;
      goalLoss+=r.goals[0]-m.hg*Math.log(r.goals[0])+r.goals[1]-m.ag*Math.log(r.goals[1]);
      rows.push({day:m.day,probs:r.probs,goals:r.goals,result:res,hg:m.hg,ag:m.ag});
    }
    update(state,p,m);
  }
  return {n,rps:score/n,logLoss:loss/n,goalLoss:goalLoss/n,rows};
}
g.Ratings={configure,season,fixture,predict,evaluate,outcome,calibrate,scoreMatrix,rps,create,update,decodeHistory,seasonOf};
})(globalThis);
