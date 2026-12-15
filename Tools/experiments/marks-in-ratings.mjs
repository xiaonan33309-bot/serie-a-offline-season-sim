// walk-forward recent-form test from per-round fantacalcio marks
import fs from 'node:fs';
const R=new URL('../../',import.meta.url).pathname;
import {planSeason} from '../../Tools/plan-season.mjs';
import {setMinutesDecay,ratingsTable,matches} from '../../Tools/season-replay-core.mjs';
const base=JSON.parse(fs.readFileSync(R+'Touchline/Resources/model.json'));
const W=JSON.parse(fs.readFileSync(process.argv[2]||R+'Tools/web-evidence.json')).players;
const marks=Object.fromEntries(Object.entries(W).filter(([,v])=>v.marks).map(([k,v])=>[k,v.marks]));
console.log('players with marks',Object.keys(marks).length);
const orig=Object.fromEntries(Object.entries(ratingsTable).map(([k,v])=>[k,v.overall]));
const params=base.ratingModel.params;
const st=(a,b,k)=>{const d=a.map((r,i)=>r[k]-b[i][k]),m=d.reduce((x,y)=>x+y,0)/d.length,s=Math.sqrt(d.reduce((x,y)=>x+(y-m)**2,0)/(d.length-1)/d.length);return (m>=0?'+':'')+m.toFixed(4)+'±'+s.toFixed(4)};
// player form before round r: shrunk decayed mean of marks - 6
function form(id,r,decay,k){const ms=(marks[id]||[]).filter(([rr])=>rr<r);let s=0,w=0;for(const [rr,m] of ms){const ww=decay**(r-1-rr);s+=ww*(m-6);w+=ww}return s/(w+k)}
function run(beta,decay,k,minDecay=1){
  setMinutesDecay(minDecay);const rows=[];
  for(const r of [...new Set(matches.map(m=>m.round))].sort((a,b)=>a-b)){
    for(const [id,v] of Object.entries(ratingsTable))if(v.group!=='GK'||true)v.overall=orig[id]+beta*form(id,r,decay,k);
    rows.push(...planSeason(base,{list:matches.filter(m=>m.round===r)}));
  }
  for(const [id,v] of Object.entries(ratingsTable))v.overall=orig[id];
  const byId=new Map(rows.map(x=>[x.id,x]));return matches.map(m=>byId.get(m.id));
}
const ref=run(0,1,1);
const mean=(a,k)=>a.reduce((x,y)=>x+y[k],0)/a.length;
console.log('ref rps',mean(ref,'rps').toFixed(4),'ll',mean(ref,'ll').toFixed(4));
for(const decay of [1,.8,.6])for(const k of [1,3])for(const beta of [2,4,8]){const rows=run(beta,decay,k);console.log('beta',beta,'decay',decay,'k',k,'rps',st(rows,ref,'rps'),'ll',st(rows,ref,'ll'))}
