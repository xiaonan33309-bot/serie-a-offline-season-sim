// Replays this season's played Serie A fixtures (Tools/season-replay-2026.json) with the
// real starting elevens and substitutes, the walk-forward forecast (each fixture only sees
// earlier results) and real league minutes before kickoff, and compares with the real results:
// 1X2 accuracy (RPS, log loss), goals, home/draw/away rates, scorelines and the league table.
//   node Tools/replay-season.mjs [--seeds=24] [--auto] [--shape=4-3-3] [--model=path] [--basis=starters] [--json=out.json]
// --auto lets the engine pick both elevens (as the app does for clubs nobody manages). The board of a
// real eleven is read from its players' roles (wing-backs count as defenders); --shape forces one.
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/engine.js';
const arg=k=>process.argv.find(a=>a.startsWith('--'+k+'='))?.split('=')[1];
const flag=k=>process.argv.includes('--'+k);
const read=f=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+f,import.meta.url)));
let model=arg('model')?JSON.parse(fs.readFileSync(arg('model'))):read('model.json');
if(arg('basis'))model={...model,abilityModel:{...model.abilityModel,basis:arg('basis')}};
Engine.configure(model);
const league=read('season.json'),history=read('ratings-history.json'),PR=read('player-ratings.json').players;
const D=JSON.parse(fs.readFileSync(new URL('./season-replay-2026.json',import.meta.url)));
const seeds=+(arg('seeds')||24),auto=flag('auto');
const real=new Map(D.matches.map(m=>[m.id,m]));
// Forecast walk-forward over the real results (fixtures not yet played stay scheduled).
const fixtures=league.fixtures.map(f=>real.has(f.id)?{...f,status:'final',score:real.get(f.id).score}:{...f,status:f.status==='final'?'scheduled':f.status,score:null});
const forecasts=Ratings.season({params:model.ratingModel.params,history,clubs:league.clubs,fixtures}).forecasts;
const clubs=new Map(league.clubs.map(c=>[c.id,c]));
const base=new Map(league.players.map(p=>[p.id,p]));
// Real league minutes before each round (starter kept on 90, starter taken off 65, came on 25).
const minutesBefore=new Map();{const run=new Map();
  for(const r of [...new Set(D.matches.map(m=>m.round))].sort((a,b)=>a-b)){
    minutesBefore.set(r,new Map(run));
    for(const m of D.matches.filter(x=>x.round===r))for(const s of m.lineups){
      for(const id of s.start)if(id)run.set(id,(run.get(id)||0)+(s.off.includes(id)?65:90));
      for(const id of s.on)if(id)run.set(id,(run.get(id)||0)+25);
    }}}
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
  if(arg('shape'))shape=arg('shape');
  else{const c=counts(shape);const n=[lines[0].length,lines[1].length,lines[2].length];
    if(n[0]!==c.DF||n[1]!==c.MF||n[2]!==c.FW){const k=formations.find(s=>{const d=counts(s);return d.DF===n[0]&&d.MF===n[1]&&d.FW===n[2]});if(k)shape=k}}
  if(arg('shape')){const by=r=>ordered.filter(p=>p.role===r);ordered=[gk,...by('DF'),...by('MF'),...by('FW')].filter(Boolean)}
  while(ordered.length<11)ordered.push(null);
  return {shape,ids:ordered.slice(0,11).map(p=>p?.id??null),bench:side.on.filter(Boolean)};
}
function squad(side,other,minutes){
  const taken=new Set([...other.start,...other.on,...other.draft?.ids??[]]),ids=[...new Set([...side.draft?.ids??[],...side.start,...side.on])].filter(Boolean);
  const list=[...ids.map(id=>base.get(id)),...league.players.filter(p=>p.club===side.club&&!ids.includes(p.id)&&!taken.has(p.id))];
  return list.slice(0,60).map((p,i)=>({...p,club:side.club,number:i+1,statsCovered:true,availability:'available',
    stats:{...p.stats,minutes:minutes.get(p.id)||0},...(PR[p.id]?{ratings:PR[p.id]}:{})}));
}
const rows=[],table={};
const res=([h,a])=>h>a?0:h===a?1:2;
const row=c=>table[c]??={club:c,n:0,pts:0,gf:0,ga:0,xpts:0,sgf:0,sga:0,fpts:0};
const t0=Date.now();
for(const m of D.matches){
  const f={...league.fixtures.find(x=>x.id===m.id),kickoff:100000,status:'scheduled'},minutes=minutesBefore.get(m.round);
  const drafts=auto?undefined:m.lineups.map(s=>draftFor(s,minutes));
  const L=m.lineups.map((s,i)=>({...s,draft:drafts?.[i]}));
  const players=[squad(L[0],L[1],minutes),squad(L[1],L[0],minutes)];
  const fc=forecasts[m.id],strength={goals:fc.goals,...Ratings.outcome(fc.goals[0],fc.goals[1],model.ratingModel.params.rho,model.ratingModel.params.sharpen??0,model.ratingModel.params.drawGap??0)};
  const sim={w:[0,0,0],g:[0,0],sc:{}};let planned=null;
  for(let k=0;k<seeds;k++){
    const g=Engine.make({f,clubs:[clubs.get(m.home),clubs.get(m.away)],players,drafts,now:99900,verified:true,
      seed:Math.imul(rows.length+1,0x9e3779b1)^Math.imul(k+1,0x85ebca6b),strength});
    planned??=g.strengthPlan?.goals??null;
    Engine.advance(g,110000);
    const [x,y]=g.score;sim.w[res([x,y])]++;sim.g[0]+=x;sim.g[1]+=y;sim.sc[x+'-'+y]=(sim.sc[x+'-'+y]||0)+1;
  }
  const p=sim.w.map(v=>v/seeds),r=res(m.score),fp=fc.probs;
  rows.push({id:m.id,round:m.round,score:m.score,forecast:fp,goals:fc.goals,plan:planned,shapes:drafts?.map(d=>d.shape),scores:sim.sc,sim:p,simGoals:sim.g.map(v=>v/seeds),
    rpsF:Ratings.rps(fp,r),rpsS:Ratings.rps(p.map(v=>v*.98+.02/3),r),llF:-Math.log(fp[r]),llS:-Math.log(p[r]*.98+.02/3)});
  const H=row(m.home),A=row(m.away),[hg,ag]=m.score;
  H.n++;A.n++;H.gf+=hg;H.ga+=ag;A.gf+=ag;A.ga+=hg;H.pts+=r===0?3:r===1?1:0;A.pts+=r===2?3:r===1?1:0;
  H.xpts+=3*p[0]+p[1];A.xpts+=3*p[2]+p[1];H.fpts+=3*fp[0]+fp[1];A.fpts+=3*fp[2]+fp[1];
  H.sgf+=sim.g[0]/seeds;H.sga+=sim.g[1]/seeds;A.sgf+=sim.g[1]/seeds;A.sga+=sim.g[0]/seeds;
}
const mean=a=>a.reduce((x,y)=>x+y,0)/a.length;
const plan=mean(rows.map(r=>r.plan?r.plan[0]+r.plan[1]:NaN));
const n=rows.length,realG=mean(rows.map(r=>r.score[0]+r.score[1])),simG=mean(rows.map(r=>r.simGoals[0]+r.simGoals[1])),fG=mean(rows.map(r=>r.goals[0]+r.goals[1]));
const rate=(k,src)=>mean(rows.map(r=>src==='real'?+(res(r.score)===k):r[src][k]));
const T=Object.values(table),corr=(x,y)=>{const mx=mean(x),my=mean(y);let a=0,b=0,c=0;x.forEach((v,i)=>{a+=(v-mx)*(y[i]-my);b+=(v-mx)**2;c+=(y[i]-my)**2});return a/Math.sqrt(b*c)};
const summary={matches:n,seeds,mode:auto?'auto XI':'real XI',seconds:Math.round((Date.now()-t0)/1000),
  rps:{forecast:+mean(rows.map(r=>r.rpsF)).toFixed(4),sim:+mean(rows.map(r=>r.rpsS)).toFixed(4)},
  logLoss:{forecast:+mean(rows.map(r=>r.llF)).toFixed(4),sim:+mean(rows.map(r=>r.llS)).toFixed(4)},
  goals:{plan:+plan.toFixed(3),real:+realG.toFixed(3),forecast:+fG.toFixed(3),sim:+simG.toFixed(3),realHome:+mean(rows.map(r=>r.score[0])).toFixed(3),simHome:+mean(rows.map(r=>r.simGoals[0])).toFixed(3)},
  hda:{real:[0,1,2].map(k=>+rate(k,'real').toFixed(3)),forecast:[0,1,2].map(k=>+rate(k,'forecast').toFixed(3)),sim:[0,1,2].map(k=>+rate(k,'sim').toFixed(3))},
  table:{pointsR:{sim:+corr(T.map(t=>t.xpts),T.map(t=>t.pts)).toFixed(3),forecast:+corr(T.map(t=>t.fpts),T.map(t=>t.pts)).toFixed(3)},
    pointsMAE:{sim:+mean(T.map(t=>Math.abs(t.xpts-t.pts))).toFixed(2),forecast:+mean(T.map(t=>Math.abs(t.fpts-t.pts))).toFixed(2)},
    gfR:+corr(T.map(t=>t.sgf),T.map(t=>t.gf)).toFixed(3),gaR:+corr(T.map(t=>t.sga),T.map(t=>t.ga)).toFixed(3)}};
console.log(JSON.stringify(summary,null,1));
console.log('club  real pts / sim xPts / forecast xPts | GF real/sim | GA real/sim');
for(const t of T.sort((a,b)=>b.pts-a.pts))console.log(t.club,String(t.pts).padStart(4),t.xpts.toFixed(1).padStart(6),t.fpts.toFixed(1).padStart(6),'|',String(t.gf).padStart(3),t.sgf.toFixed(1).padStart(5),'|',String(t.ga).padStart(3),t.sga.toFixed(1).padStart(5));
if(arg('json'))fs.writeFileSync(arg('json'),JSON.stringify({summary,rows,table:T},null,1));
