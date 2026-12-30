// Checks the season odds (Touchline/Resources/season-odds.js) on past Serie A seasons.
// Each season is stopped at eight points, from the first day to the last weeks. The ratings
// then know only earlier results; the rest is played out and compared with the real final
// table. Prints the log loss (lower is better) of champion, top four and relegation, the
// ranked probability score of whole tables, and how often the final points fell in the
// 10-90% range, for each `spread`; then the spread chosen without the season it is judged on.
// Usage: node Tools/check-season-odds.mjs [--runs=1000]
import fs from 'node:fs';
import {fileURLToPath} from 'node:url';
import '../Touchline/Resources/ratings.js';
import '../Touchline/Resources/season-odds.js';

const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name,import.meta.url),'utf8'));
const stops=[0,50,100,160,210,260,310,350];
const sum=row=>row.reduce((s,v)=>s+v,0),mean=row=>sum(row)/row.length;

export function score(clubs,truth){
  const loss={champion:0,topFour:0,relegated:0};let table=0,covered=0;
  clubs.forEach((c,i)=>{
    const real=truth[i];let p=0,o=0;
    c.places.forEach((v,k)=>{p+=v;o+=real.places[k];table+=(p-o)**2/(c.places.length-1)/clubs.length});
    for(const [name,from,to] of [['champion',0,1],['topFour',0,4],['relegated',17,20]]){
      const q=Math.min(.9995,Math.max(.0005,sum(c.places.slice(from,to)))),y=sum(real.places.slice(from,to));
      loss[name]-=(y*Math.log(q)+(1-y)*Math.log(1-q))/clubs.length;
    }
    covered+=(c.low<=real.points&&real.points<=c.high)/clubs.length;
  });
  return {...loss,total:loss.champion+loss.topFour+loss.relegated,table,covered};
}
// 2019/20 ended in August 2020, so seasons are cut on 10 August. openfootball lacks ten
// matches of 2024/25: that season is judged on the table of the other 370.
export function pastSeason(year,history,params,at){
  const rows=history.matches.filter(m=>m[5]===1&&m[0]>=year+'-08-10'&&m[0]<(year+1)+'-08-10').sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
  const day=at?rows[at][0]:rows[0][0],before={...history,matches:history.matches.filter(m=>m[0]<rows[0][0])};
  const clubs=[...new Set(rows.flatMap(m=>[m[1],m[2]]))].map(i=>({id:'c'+i,official:history.teams[i]}));
  const fixtures=rows.map((m,i)=>({id:'f'+i,home:'c'+m[1],away:'c'+m[2],day:m[0],status:m[0]<day?'final':'scheduled',score:m[0]<day?[m[3],m[4]]:null}));
  const outlook=globalThis.Ratings.season({params,history:before,clubs,fixtures});
  const table=outlook.table.map(r=>({...r,id:r.club}));
  return {
    input:{clubs:table,played:fixtures.filter(f=>f.status==='final'),left:fixtures.filter(f=>f.status!=='final').map(f=>({id:f.id,home:f.home,away:f.away,goals:outlook.forecasts[f.id].goals}))},
    // Play-offs are not in the league results, so a tie for a play-off counts half each way.
    truth:globalThis.SeasonOdds.simulate({clubs:table,played:rows.map(m=>({home:'c'+m[1],away:'c'+m[2],score:[m[3],m[4]]})),left:[],runs:200,spread:0}).clubs
  };
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const runs=Number(process.argv.find(a=>a.startsWith('--runs='))?.slice(7)??1000);
  const history=read('ratings-history.json'),params=read('model.json').ratingModel.params;
  const years=[2018,2019,2020,2021,2022,2023,2024,2025],spreads=[0,.08,.11,.14,.17,.2,.25];
  const all=new Map(spreads.map(s=>[s,new Map(years.map(y=>[y,[]]))]));
  for(const year of years)for(const at of stops){
    const past=pastSeason(year,history,params,at);
    for(const spread of spreads)all.get(spread).get(year).push(score(globalThis.SeasonOdds.simulate({...past.input,runs,spread,seed:7}).clubs,past.truth));
  }
  const of=(spread,list,key)=>mean(list.map(y=>mean(all.get(spread).get(y).map(r=>r[key]))));
  console.log('spread  champion topFour relegated  total  table  in range');
  for(const s of spreads)console.log(String(s).padEnd(7),...['champion','topFour','relegated','total','table','covered'].map(k=>of(s,years,k).toFixed(4)));
  console.log('range at the season start:',spreads.map(s=>s+': '+mean(years.map(y=>all.get(s).get(y)[0].covered)).toFixed(2)).join('  '));
  const base=(1/20),rate=p=>-(p*Math.log(p)+(1-p)*Math.log(1-p));
  console.log('no knowledge at all (1/20, 4/20, 3/20): total',(rate(base)+rate(.2)+rate(.15)).toFixed(4));
  const held=years.map(year=>{
    const others=years.filter(y=>y!==year),spread=spreads.reduce((a,b)=>of(b,others,'total')<of(a,others,'total')?b:a);
    return {year,spread,total:of(spread,[year],'total'),without:of(0,[year],'total')};
  });
  for(const h of held)console.log(h.year,'spread',h.spread,'total',h.total.toFixed(4),'without',h.without.toFixed(4));
  const gain=held.map(h=>h.without-h.total),m=mean(gain),se=Math.sqrt(sum(gain.map(g=>(g-m)**2))/(gain.length-1)/gain.length);
  console.log('held out:',mean(held.map(h=>h.total)).toFixed(4),'without',mean(held.map(h=>h.without)).toFixed(4),'gain',m.toFixed(4),'se',se.toFixed(4));
}
