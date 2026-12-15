import fs from 'node:fs';
const R=new URL('../../',import.meta.url).pathname;
import {planSeason} from '../../Tools/plan-season.mjs';
import {matches} from '../../Tools/season-replay-core.mjs';
const base=JSON.parse(fs.readFileSync(R+'Touchline/Resources/model.json'));const P=base.ratingModel.params;
const W=JSON.parse(fs.readFileSync(R+'Tools/web-evidence.json')).players;
const marks=id=>W[id]?.marks||[];
console.log('sample',JSON.stringify(Object.values(W).find(v=>v.marks).marks));
const rows=planSeason(base);
// side features (walk-forward)
const feat=(side,r,kind)=>{const ids=side.start.filter(Boolean);const v=ids.map(id=>{const ms=marks(id).filter(([x])=>x<r);if(!ms.length)return null;
  const all=ms.reduce((a,[,m])=>a+m-6,0)/(ms.length+2);const last=ms.slice(-3);const rec=last.reduce((a,[,m])=>a+m-6,0)/(last.length+1);
  return kind==='level'?all:kind==='recent'?rec:rec-all}).filter(x=>x!=null);return v.length?v.reduce((a,b)=>a+b,0)/v.length:0};
const mean=(a)=>a.reduce((x,y)=>x+y,0)/a.length;
for(const kind of ['level','recent','trend']){
  const F=matches.map(m=>[feat(m.lineups[0],m.round,kind),feat(m.lineups[1],m.round,kind)]);
  const score=(k,idx)=>idx.map(i=>{const g=rows[i].goals,d=F[i][0]-F[i][1];const o=Ratings.outcome(g[0]*Math.exp(k*d),g[1]*Math.exp(-k*d),P.rho,P.sharpen??0,P.drawGap??0).probs;return [-Math.log(o[rows[i].r]),Ratings.rps(o,rows[i].r)]});
  const ks=[-2,-1,-.5,-.25,0,.25,.5,1,2,3];const all=[...rows.keys()];
  // leave-one-round-out k
  const out=[];for(const r of new Set(matches.map(m=>m.round))){const tr=all.filter(i=>matches[i].round!==r),te=all.filter(i=>matches[i].round===r);
    const best=ks.reduce((b,k)=>{const l=mean(score(k,tr).map(x=>x[0]));return l<b[1]?[k,l]:b},[0,1e9])[0];out.push(...score(best,te).map((x,j)=>[te[j],...x]))}
  const d=out.map(([i,l,p])=>[l-rows[i].ll,p-rows[i].rps]);const m=mean(d.map(x=>x[0])),s=Math.sqrt(mean(d.map(x=>(x[0]-m)**2))/d.length);
  console.log(kind,'LORO dLL',m.toFixed(4),'±',s.toFixed(4),'dRPS',mean(d.map(x=>x[1])).toFixed(4),'full-fit',ks.map(k=>k+':'+mean(score(k,all).map(x=>x[0])).toFixed(4)).join(' '));
}
