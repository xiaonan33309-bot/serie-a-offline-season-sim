// Club heritage for the match engine's character model: each club's long-run level
// in the dynamic ratings (attack minus defence at the end of every Serie A season
// in the bundled history, recent seasons weighted more, seasons outside Serie A
// counting as a low level), as a z-score across the current clubs.
//   node Tools/fit-heritage.mjs [--write]
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
const R=globalThis.Ratings,root=new URL('../',import.meta.url);
const model=JSON.parse(fs.readFileSync(new URL('Touchline/Resources/model.json',root)));
const history=JSON.parse(fs.readFileSync(new URL('Touchline/Resources/ratings-history.json',root)));
const season=JSON.parse(fs.readFileSync(new URL('Touchline/Resources/season.json',root)));
const p=model.ratingModel.params,state=R.create(p),ends={};let current=null;
const snapshot=s=>{for(const [name,t] of Object.entries(state.teams))(ends[name]??={})[s]=t.league===1?t.att-t.def:-p.gapAttack-p.gapDefence+t.att-t.def};
for(const m of R.decodeHistory(history)){const s=R.seasonOf(m.day);if(current!==null&&s!==current)snapshot(current);current=s;R.update(state,p,m)}
snapshot(current);
const seasons=[...new Set(Object.values(ends).flatMap(e=>Object.keys(e)))].map(Number).sort();
const level=name=>{let w=0,v=0;for(const s of seasons){const weight=.85**(seasons.at(-1)-s);const x=ends[name]?.[s]??-1.2;v+=weight*x;w+=weight}return v/w};
const rows=season.clubs.map(c=>({id:c.id,name:c.official||c.en,level:level(c.official||c.en)}));
const m=rows.reduce((a,r)=>a+r.level,0)/rows.length,sd=Math.sqrt(rows.reduce((a,r)=>a+(r.level-m)**2,0)/rows.length);
const heritage=Object.fromEntries(rows.map(r=>[r.id,+((r.level-m)/sd).toFixed(2)]));
console.log(Object.entries(heritage).sort((a,b)=>b[1]-a[1]).map(([k,v])=>k+' '+v).join(', '));
if(process.argv.includes('--write')){model.clubHeritage={version:1,method:'Tools/fit-heritage.mjs: long-run dynamic rating level, z across current clubs',clubs:heritage};fs.writeFileSync(new URL('Touchline/Resources/model.json',root),JSON.stringify(model)+'\n')}
