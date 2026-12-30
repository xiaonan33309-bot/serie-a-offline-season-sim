// Season odds: how often each club finishes where, from thousands of played-out seasons.
//
// Every remaining fixture is drawn from the pre-match forecast's expected goals and
// the final table is ranked by the league's own rules. Clubs are not exactly as strong
// as their ratings say, and they get better or worse before May, so each run first
// draws a lasting error for every attack and defence (`spread`). Without it the same
// small rating error counts in every match of the run-in and the odds come out too
// sure. `spread` and its check on past seasons: Tools/check-season-odds.mjs.
(function(g){
'use strict';
const defaults={runs:4000,spread:.11};
function random(seed){
  let s=(seed>>>0)||1;
  return ()=>{s^=s<<13;s>>>=0;s^=s>>>17;s^=s<<5;s>>>=0;return s/4294967296};
}
// Box-Muller with the clamp keeping the logarithm finite.
function normal(rand){return Math.sqrt(-2*Math.log(Math.max(1e-12,rand())))*Math.cos(2*Math.PI*rand())}
function goals(limit,rand){let k=0,p=rand();while(p>limit&&k<15){k++;p*=rand()}return k}
// input: {clubs:[{id,goalsFor,goalsAgainst}], played:[{home,away,score}],
//         left:[{id,home,away,goals}], runs, spread, seed, watch: fixture id}
function simulate(input){
  const clubs=input.clubs,n=clubs.length,index=new Map(clubs.map((c,i)=>[c.id,i]));
  const runs=input.runs??defaults.runs,spread=input.spread??defaults.spread,rand=random(input.seed??20260822);
  // Goals of every pairing, [home*n+away], for the head-to-head rules.
  const hg=new Int8Array(n*n),ag=new Int8Array(n*n);
  const base={pts:new Int32Array(n),gd:new Int32Array(n),gf:new Int32Array(n)};
  const add=(t,h,a,x,y)=>{
    t.gf[h]+=x;t.gf[a]+=y;t.gd[h]+=x-y;t.gd[a]+=y-x;
    if(x>y)t.pts[h]+=3;else if(x<y)t.pts[a]+=3;else{t.pts[h]++;t.pts[a]++}
  };
  for(const m of input.played){
    const h=index.get(m.home),a=index.get(m.away);if(h===undefined||a===undefined)continue;
    hg[h*n+a]=m.score[0];ag[h*n+a]=m.score[1];add(base,h,a,m.score[0],m.score[1]);
  }
  const left=input.left.map(f=>({id:f.id,h:index.get(f.home),a:index.get(f.away),x:f.goals[0],y:f.goals[1]})).filter(f=>f.h!==undefined&&f.a!==undefined);
  const watch=left.findIndex(f=>f.id===input.watch);
  const places=clubs.map(()=>new Array(n).fill(0)),points=clubs.map(()=>[]);
  const swing=watch<0?null:[0,1,2].map(()=>({runs:0,places:[left[watch].h,left[watch].a].map(()=>new Array(n).fill(0))}));
  const attack=new Float64Array(n),defence=new Float64Array(n);
  const average=clubs.reduce((s,c)=>s+(c.goalsFor??1.3),0)/n;
  // Expected goals of i against j on neutral ground, for the play-offs.
  const neutral=(i,j)=>(clubs[i].goalsFor??1.3)*(clubs[j].goalsAgainst??1.3)/average*Math.exp(attack[i]+defence[j]);
  const t={pts:new Int32Array(n),gd:new Int32Array(n),gf:new Int32Array(n)};
  // FIGC decree 244 (2026/27): head-to-head points, head-to-head goal difference,
  // goal difference, goals scored, then lots.
  function separate(group){
    const p=new Map(),d=new Map(),lot=new Map();
    for(const i of group){
      let x=0,y=0;
      for(const j of group)if(j!==i){
        const home=hg[i*n+j]-ag[i*n+j],away=ag[j*n+i]-hg[j*n+i];
        x+=(home>0?3:home===0?1:0)+(away>0?3:away===0?1:0);y+=home+away;
      }
      p.set(i,x);d.set(i,y);lot.set(i,rand());
    }
    return group.sort((a,b)=>p.get(b)-p.get(a)||d.get(b)-d.get(a)||t.gd[b]-t.gd[a]||t.gf[b]-t.gf[a]||lot.get(a)-lot.get(b));
  }
  // Level on points for the title: one match at the better-placed club, then penalties.
  // Level on points for the last safe place: two legs, then penalties.
  const edge=.07;
  function playoff(order,at,legs){
    const i=order[at],j=order[at+1];let d=0;
    if(legs===1)d=goals(Math.exp(-neutral(i,j)*Math.exp(edge)),rand)-goals(Math.exp(-neutral(j,i)*Math.exp(-edge)),rand);
    else d=goals(Math.exp(-2*neutral(i,j)),rand)-goals(Math.exp(-2*neutral(j,i)),rand);
    if(d<0||(d===0&&rand()<.5)){order[at]=j;order[at+1]=i}
  }
  const order=Array.from({length:n},(_,i)=>i);
  for(let run=0;run<runs;run++){
    t.pts.set(base.pts);t.gd.set(base.gd);t.gf.set(base.gf);
    // The mean of exp(error) is above 1; taking half the variance off keeps goals level.
    if(spread>0)for(let i=0;i<n;i++){attack[i]=spread*normal(rand)-spread*spread/2;defence[i]=spread*normal(rand)-spread*spread/2}
    let seen=-1;
    for(let k=0;k<left.length;k++){
      const f=left[k],x=goals(Math.exp(-f.x*Math.exp(attack[f.h]+defence[f.a])),rand),y=goals(Math.exp(-f.y*Math.exp(attack[f.a]+defence[f.h])),rand);
      hg[f.h*n+f.a]=x;ag[f.h*n+f.a]=y;add(t,f.h,f.a,x,y);
      if(k===watch)seen=x>y?0:x===y?1:2;
    }
    order.sort((a,b)=>t.pts[b]-t.pts[a]);
    for(let i=0;i<n;){
      let j=i+1;while(j<n&&t.pts[order[j]]===t.pts[order[i]])j++;
      if(j-i>1){const group=separate(order.slice(i,j));for(let k=0;k<group.length;k++)order[i+k]=group[k]}
      i=j;
    }
    if(n>1&&t.pts[order[0]]===t.pts[order[1]])playoff(order,0,1);
    const last=n-4;
    if(n>=8&&t.pts[order[last]]===t.pts[order[last+1]])playoff(order,last,2);
    for(let i=0;i<n;i++){places[order[i]][i]++;points[order[i]].push(t.pts[order[i]])}
    if(seen>=0){
      const s=swing[seen];s.runs++;
      s.places[0][order.indexOf(left[watch].h)]++;s.places[1][order.indexOf(left[watch].a)]++;
    }
  }
  const share=(row,total)=>row.map(v=>total?v/total:0);
  return {version:1,runs,left:left.length,clubs:clubs.map((c,i)=>{
    const p=points[i].sort((a,b)=>a-b),at=q=>p[Math.min(p.length-1,Math.floor(q*p.length))];
    return {club:c.id,places:share(places[i],runs),points:p.reduce((s,v)=>s+v,0)/runs,low:at(.1),high:at(.9)};
  }),swing:swing&&{fixture:left[watch].id,home:clubs[left[watch].h].id,away:clubs[left[watch].a].id,
    results:swing.map(s=>({share:s.runs/runs,home:share(s.places[0],s.runs),away:share(s.places[1],s.runs)}))}};
}
// The app calls this from a background context and passes text both ways.
function run(text){return JSON.stringify(simulate(JSON.parse(text)))}
g.SeasonOdds={simulate,run,defaults};
})(globalThis);
