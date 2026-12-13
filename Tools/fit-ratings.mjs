// Fit the dynamic rating parameters by walk-forward ranked probability score.
// Tunes on Serie A 2019/20-2023/24 and reports the untouched 2024/25 and 2025/26
// seasons. Usage: node Tools/fit-ratings.mjs [--write]
import fs from 'node:fs';
import '../Touchline/Resources/ratings.js';
const R=globalThis.Ratings;
const history=JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/ratings-history.json',import.meta.url)));
const modelURL=new URL('../Touchline/Resources/model.json',import.meta.url);
const model=JSON.parse(fs.readFileSync(modelURL));
let p={heritage:0,baseRate:.2,kTeamHome:0,homeRegress:.3,streak:0,mu:.27,home:.2,mu2:.1,home2:.2,k:.06,kNew:1,kNewGames:8,kMu:.002,kHome:.002,attackShare:.5,regress:.2,
  gapAttack:.25,gapDefence:.2,newAttack:-.2,newDefence:.2,cap:5,rho:-.05,spread:1,shotWeight:0,shotGoal:.29,kSeasonMu:0,...(model.ratingModel?.params||{})};
const split=(rows,lo,hi)=>rows.filter(r=>{const s=R.seasonOf(r.day);return s>=lo&&s<=hi});
// Objective: ranked probability score of 1X2 plus the Poisson deviance of each
// side's goals, so the expected goals that drive the match engine stay calibrated.
const score=(q,lo=2019,hi=2023)=>{const r=split(R.evaluate(history,q,2019).rows,lo,hi);
  return r.reduce((a,x)=>a+R.rps(x.probs,x.result)+.25*(x.goals[0]-x.hg*Math.log(x.goals[0])+x.goals[1]-x.ag*Math.log(x.goals[1])),0)/r.length};
const ranges={k:[.01,.2],kNew:[0,4],kNewGames:[2,30],kMu:[0,.08],mu2:[-.2,.4],home2:[0,.4],kHome:[0,.02],attackShare:[.2,.8],regress:[0,.6],
  gapAttack:[0,.8],gapDefence:[0,.8],newAttack:[-.6,.2],newDefence:[-.2,.6],cap:[3,8],rho:[-.2,.05],spread:[.5,1.2],mu:[0,.5],home:[0,.4],
  heritage:[0,1],baseRate:[0,.6],kTeamHome:[0,.03],homeRegress:[0,1],streak:[-.15,.15],shotWeight:[0,.8],shotGoal:[.2,.4],kSeasonMu:[0,.03]};
let best=score(p);
for(let round=0;round<4;round++){
  for(const [key,[lo,hi]] of Object.entries(ranges)){
    let step=(hi-lo)/8;
    for(let it=0;it<10;it++){
      let improved=false;
      for(const dir of [-1,1]){
        const v=Math.min(hi,Math.max(lo,p[key]+dir*step));if(v===p[key])continue;
        const q={...p,[key]:v},s=score(q);
        if(s<best-1e-7){best=s;p=q;improved=true;break}
      }
      if(!improved)step/=2;
    }
  }
  console.error('round',round,best.toFixed(5));
}
for(const k of Object.keys(p))p[k]=+(+p[k]).toFixed(5);
const evalRows=R.evaluate(history,p,2019).rows;
const report=(lo,hi)=>{const r=split(evalRows,lo,hi),n=r.length;
  const base=[0,1,2].map(i=>split(evalRows,2017,lo-1).concat(split(R.evaluate(history,p,2017).rows,2017,lo-1)).filter(x=>x.result===i).length);
  const tot=base.reduce((a,b)=>a+b,0),clim=base.map(v=>v/tot);
  return {matches:n,rps:+(r.reduce((a,x)=>a+R.rps(x.probs,x.result),0)/n).toFixed(5),
    logLoss:+(-r.reduce((a,x)=>a+Math.log(x.probs[x.result]),0)/n).toFixed(5),
    climatologyRps:+(r.reduce((a,x)=>a+R.rps(clim,x.result),0)/n).toFixed(5),
    climatologyLogLoss:+(-r.reduce((a,x)=>a+Math.log(clim[x.result]),0)/n).toFixed(5),
    accuracy:+(r.filter(x=>x.probs.indexOf(Math.max(...x.probs))===x.result).length/n).toFixed(4),
    meanGoals:+(r.reduce((a,x)=>a+x.goals[0]+x.goals[1],0)/n).toFixed(3),actualGoals:+(r.reduce((a,x)=>a+x.hg+x.ag,0)/n).toFixed(3)};
};
// The shipped static Dixon-Coles ratings on 2025/26 (held out when they were fitted).
const tm=model.teamModel;delete model.ratingModel;
const r25=split(evalRows,2025,2025);let sRps=0,sLL=0,n=0;
for(const x of R.evaluate(history,p,2025).rows.filter(x=>R.seasonOf(x.day)===2025)){}
const hist=R.decodeHistory(history).filter(m=>m.league===1&&R.seasonOf(m.day)===2025);
for(const m of hist){const h=tm.teams[m.home]||[0,0],a=tm.teams[m.away]||[0,0];
  const o=R.outcome(Math.exp(tm.base+tm.home+h[0]+a[1]),Math.exp(tm.base+a[0]+h[1]),tm.rho);
  const res=m.hg>m.ag?0:m.hg===m.ag?1:2;sRps+=R.rps(o.probs,res);sLL-=Math.log(o.probs[res]);n++}
const result={params:p,validation:{tuning:'Serie A 2019/20-2023/24 walk-forward',tuningObjective:+best.toFixed(5),
  heldOut2024:report(2024,2024),heldOut2025:report(2025,2025),
  shippedStaticRatings2025InSample:{note:'teamModel was refitted including 2025/26; its documented held-out log loss is '+model.teamValidation.dcLogLoss,matches:n,rps:+(sRps/n).toFixed(5),logLoss:+(sLL/n).toFixed(5)}}};
console.log(JSON.stringify(result,null,1));
if(process.argv.includes('--write')){model.ratingModel=result;fs.writeFileSync(modelURL,JSON.stringify(model)+'\n')}
