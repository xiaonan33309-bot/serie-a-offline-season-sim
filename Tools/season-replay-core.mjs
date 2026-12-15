// This season's played Serie A fixtures (Tools/season-replay-2026.json) set up for the engine
// with the real starting elevens and substitutes, the walk-forward forecast (each fixture only
// sees earlier results) and real league minutes before kickoff. Used by Tools/replay-season.mjs
// (the report) and Tools/card-core.mjs (the trainer's season rows).
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
let forcedShape=null;
export const setShape=s=>{forcedShape=s||null};
const league=read('season.json'),history=read('ratings-history.json'),PR=read('player-ratings.json').players;
const D=JSON.parse(fs.readFileSync(new URL('./season-replay-2026.json',import.meta.url)));
const real=new Map(D.matches.map(m=>[m.id,m]));
// Forecast walk-forward over the real results (fixtures not yet played stay scheduled).
const fixtures=league.fixtures.map(f=>real.has(f.id)?{...f,status:'final',score:real.get(f.id).score}:{...f,status:f.status==='final'?'scheduled':f.status,score:null});
const clubs=new Map(league.clubs.map(c=>[c.id,c]));
const base=new Map(league.players.map(p=>[p.id,p]));
// Real league minutes before each round (starter kept on 90, starter taken off 65, came on 25).
// decay < 1 weights a round played k rounds ago by decay^k (recent minutes; 1 = season totals).
const minutesBefore=new Map();
export function setMinutesDecay(decay=1){
  minutesBefore.clear();const run=new Map();
  for(const r of [...new Set(D.matches.map(m=>m.round))].sort((a,b)=>a-b)){
    minutesBefore.set(r,new Map(run));
    for(const [id,v] of run)run.set(id,v*decay);
    for(const m of D.matches.filter(x=>x.round===r))for(const s of m.lineups){
      for(const id of s.start)if(id)run.set(id,(run.get(id)||0)+(s.off.includes(id)?65:90));
      for(const id of s.on)if(id)run.set(id,(run.get(id)||0)+25);
    }}
}
setMinutesDecay(1);
const formations=['4-3-3','4-4-2','3-5-2','4-2-3-1','3-4-3','5-3-2','4-1-4-1','4-3-1-2','4-4-1-1','4-5-1','4-2-4','3-4-1-2','3-4-2-1','5-4-1','5-2-3'];
const counts=s=>s.split('-').map(Number).reduce((a,v,i,arr)=>{const k=arr.length===3?['DF','MF','FW'][i]:i===0?'DF':i===arr.length-1?'FW':'MF';a[k]+=v;return a},{DF:0,MF:0,FW:0});
// The board of a real eleven, read from its players' roles and rating groups (player-ratings.json):
// two or four centre-backs make a back four (full-backs on its ends), three make a back three whose
// wide defenders play as wing-backs in midfield; strikers (ST) make the forward line, with wide or
// attacking forwards beside a lone striker; two defensive midfielders behind three attackers make a
// 4-2-3-1. Each line is ordered left to right as well as the data allows (full-backs and wingers on
// the ends). --shape forces one board with the same players in role order.
const group=p=>PR[p.id]?.group??p.role;
function draftFor(side,minutes){
  // A starter missing from our roster is replaced by the club's most used player in that role.
  const used=new Set([...side.start,...side.on]),fill=r=>league.players.filter(p=>p.club===side.club&&p.role===r&&!used.has(p.id)).sort((a,b)=>(minutes.get(b.id)||0)-(minutes.get(a.id)||0))[0];
  const ps=side.start.filter(Boolean).map(id=>base.get(id));
  for(const r of ['GK','DF','MF']){if(ps.length<11&&(r!=='GK'||!ps.some(p=>p.role==='GK'))){const p=fill(r);if(p){used.add(p.id);ps.push(p)}}}
  while(ps.length<11){const p=fill('MF')||fill('FW')||fill('DF');if(!p)break;used.add(p.id);ps.push(p)}
  const gk=ps.find(p=>p.role==='GK'),out=ps.filter(p=>p!==gk);
  const wide=p=>['FB','W'].includes(group(p)),centreBack=p=>p.role==='DF'&&!wide(p);
  const cbs=out.filter(centreBack),fbs=out.filter(p=>p.role==='DF'&&wide(p));
  const strikers=out.filter(p=>p.role==='FW'&&['ST','FW'].includes(group(p)));
  const attackers=out.filter(p=>p.role==='FW'&&!strikers.includes(p));
  const mids=out.filter(p=>p.role==='MF');
  let shape,lines;
  if(cbs.length===3||cbs.length>=5){
    // Back three: wide defenders become wing-backs on the ends of the midfield.
    const back=cbs.slice(0,3),extra=cbs.slice(3),wbs=[...fbs,...extra];
    const fw=strikers.length>=2?strikers.slice(0,strikers.length>=3?3:2):strikers.length===1&&attackers.length>=2?[attackers[0],strikers[0],attackers[1]]:[...strikers,...attackers].slice(0,3);
    const rest=out.filter(p=>!back.includes(p)&&!wbs.includes(p)&&!fw.includes(p));
    const mid=[wbs[0],...rest,wbs[1],...wbs.slice(2)].filter(Boolean);
    if(strikers.length===1&&attackers.length>=2&&mid.length===4){shape='3-4-2-1';lines=[back,[...mid,fw[0],fw[2]],[fw[1]]]}
    else{shape=fw.length===2?'3-5-2':'3-4-3';lines=[back,mid,fw]}
  }else{
    const back=[fbs[0],...cbs.slice(0,4-Math.min(2,fbs.length)),fbs[1]].filter(Boolean).slice(0,4);
    const leftover=out.filter(p=>!back.includes(p));
    const st=strikers.filter(p=>leftover.includes(p)),at=attackers.filter(p=>leftover.includes(p));
    const dms=leftover.filter(p=>p.role==='MF'&&group(p)==='DM');
    let fw;
    if(st.length>=2){fw=st.slice(0,2);shape='4-4-2'}
    else if(st.length===1&&at.length>=2){fw=[at[0],st[0],at[1]];shape='4-3-3'}
    else if(st.length===1&&dms.length>=2){fw=[st[0]];shape='4-2-3-1'}
    else{fw=[...st,...at].slice(0,3);shape=fw.length===3?'4-3-3':fw.length===2?'4-4-2':'4-5-1'}
    let mid=leftover.filter(p=>!fw.includes(p)).sort((a,b)=>Number(wide(a))-Number(wide(b)));
    if(mid.length>=2&&wide(mid.at(-1)))mid.unshift(mid.pop());
    if(shape==='4-2-3-1'){const two=dms.slice(0,2),three=mid.filter(p=>!two.includes(p));if(three.length>=2&&!wide(three[0])){const w=three.findIndex(wide);if(w>0)three.unshift(three.splice(w,1)[0])}mid=[...two,...three]}
    lines=[back,mid,fw];
  }
  // Fit the lines to the board (spill-over keeps every player): 4-2-3-1 splits midfield 2+3.
  let ordered=[gk,...lines.flat()].filter(Boolean);
  if(forcedShape)shape=forcedShape;
  else{const c=counts(shape);const n=[lines[0].length,lines[1].length,lines[2].length];
    if(n[0]!==c.DF||n[1]!==c.MF||n[2]!==c.FW){const k=formations.find(s=>{const d=counts(s);return d.DF===n[0]&&d.MF===n[1]&&d.FW===n[2]});if(k)shape=k}}
  if(forcedShape){const by=r=>ordered.filter(p=>p.role===r);ordered=[gk,...by('DF'),...by('MF'),...by('FW')].filter(Boolean)}
  while(ordered.length<11)ordered.push(null);
  return {shape,ids:ordered.slice(0,11).map(p=>p?.id??null),bench:side.on.filter(Boolean)};
}
function squad(side,other,minutes){
  const taken=new Set([...other.start,...other.on,...other.draft?.ids??[]]),ids=[...new Set([...side.draft?.ids??[],...side.start,...side.on])].filter(Boolean);
  const list=[...ids.map(id=>base.get(id)),...league.players.filter(p=>p.club===side.club&&!ids.includes(p.id)&&!taken.has(p.id))];
  return list.slice(0,60).map((p,i)=>({...p,club:side.club,number:i+1,statsCovered:true,availability:'available',
    stats:{...p.stats,minutes:minutes.get(p.id)||0},...(PR[p.id]?{ratings:PR[p.id]}:{})}));
}
export const matches=D.matches;
export const ratingsTable=PR;
export const res=([h,a])=>h>a?0:h===a?1:2;
const forecastCache=new Map();
// Walk-forward forecasts for a rating model's parameters (cached: training keeps them fixed).
export function forecastsFor(params){
  const key=JSON.stringify(params);
  if(!forecastCache.has(key))forecastCache.set(key,Ratings.season({params,history,clubs:league.clubs,fixtures}).forecasts);
  return forecastCache.get(key);
}
// Engine.make input for one replayed match (auto: the engine picks both elevens).
export function matchInput(m,params,{auto=false}={}){
  const f={...league.fixtures.find(x=>x.id===m.id),kickoff:100000,status:'scheduled'},minutes=minutesBefore.get(m.round);
  const drafts=auto?undefined:m.lineups.map(s=>draftFor(s,minutes));
  const L=m.lineups.map((s,i)=>({...s,draft:drafts?.[i]}));
  const players=[squad(L[0],L[1],minutes),squad(L[1],L[0],minutes)];
  const fc=forecastsFor(params)[m.id],strength={goals:fc.goals,...Ratings.outcome(fc.goals[0],fc.goals[1],params.rho,params.sharpen??0,params.drawGap??0)};
  return {f,clubs:[clubs.get(m.home),clubs.get(m.away)],players,drafts,strength,forecast:fc};
}
// 1X2 probabilities from two expected goals (independent Poisson): turns a few simulated
// scores per match into a smooth probability, far less noisy than counting results.
const fact=[1,1,2,6,24,120,720,5040,40320,362880,3628800,39916800,479001600];
export function poisson1X2(a,b){
  const p=[0,0,0],pa=fact.map((f,k)=>Math.exp(-a)*a**k/f),pb=fact.map((f,k)=>Math.exp(-b)*b**k/f);
  for(let i=0;i<fact.length;i++)for(let j=0;j<fact.length;j++)p[i>j?0:i===j?1:2]+=pa[i]*pb[j];
  const s=p[0]+p[1]+p[2];return p.map(v=>v/s);
}
