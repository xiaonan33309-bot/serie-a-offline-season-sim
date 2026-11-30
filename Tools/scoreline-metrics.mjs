// Offline reader only. The probe observes the exact, adjusted probability immediately before the shot RNG.
export function instrumentShots(source) {
  const marker='holder.stats.shots++;';
  if(source.split(marker).length!==2)throw Error('Shot decision changed; inspect the probability probe');
  return source.replace(marker,'(s.studyShots ??= []).push([side,prob]);'+marker);
}
const pair=()=>[0,0];
const shotLine=()=>({shots:pair(),onTarget:pair(),shotGoals:pair(),goals:pair(),xG:pair()});
const group=()=>({matches:0,hda:[0,0,0],ft00:0,ft22:0,...shotLine()});
export const stateKeys=['0-0','1-1','2-2','1-0/0-1','2-1/1-2','other'];
export function emptyScorelines(){
  return {fullTime:Object.fromEntries(['all','0-0','2-2','other'].map(key=>[key,group()])),
    secondHalfAfter:Object.fromEntries(['0-0','1-1','other'].map(key=>[key,group()])),
    preShotState:Object.fromEntries(stateKeys.map(key=>[key,{seconds:0,...shotLine()}]))};
}
function state(h,a){
  if(h===a&&h<=2)return h+'-'+a;
  if(h+a===1)return '1-0/0-1';
  if(h+a===3&&Math.abs(h-a)===1)return '2-1/1-2';
  return 'other';
}
export function addCounts(to,from){
  for(const [key,value] of Object.entries(from)){
    if(typeof value==='number')to[key]+=value;
    else addCounts(to[key],value);
  }
}
export function recordScorelines(out,game){
  const [home,away]=game.score, result=home>away?0:home===away?1:2;
  const ft=home===away&&(home===0||home===2)?home+'-'+away:'other';
  const full=shotLine(),second=shotLine(),score=[0,0],samples=game.studyShots??[];
  let previous=0,half=null,whistle=false,index=0;
  for(const e of game.events){
    const section=out.preShotState[state(...score)];
    if(e.time<previous)throw Error('Play clock went backwards');
    section.seconds+=e.time-previous;previous=e.time;
    if(e.kind==='half'){half=score[0]===score[1]&&score[0]<2?score.join('-'):'other';continue}
    if(e.kind==='full'){whistle=true;continue}
    const groups=half===null?[section,full]:[section,full,second];
    if(e.kind==='ownGoal'){
      score[1-e.side]++;
      for(const g of groups)g.goals[1-e.side]++;
    }else if(e.kind==='goal'||e.kind==='save'||e.kind==='miss'){
      const sample=samples[index++];
      if(!sample||sample[0]!==e.side||!(sample[1]>=0&&sample[1]<=1))throw Error('Shot observation/event mismatch');
      for(const g of groups){
        g.shots[e.side]++;g.xG[e.side]+=sample[1];
        if(e.kind!=='miss')g.onTarget[e.side]++;
        if(e.kind==='goal'){g.shotGoals[e.side]++;g.goals[e.side]++}
      }
      if(e.kind==='goal')score[e.side]++;
    }
  }
  if(half===null||!whistle||score[0]!==home||score[1]!==away||index!==samples.length)
    throw Error('Incomplete scoreline event history');
  for(const [g,counts] of [[out.fullTime.all,full],[out.fullTime[ft],full],[out.secondHalfAfter[half],second]]){
    addCounts(g,counts);
    g.matches++;g.hda[result]++;g.ft00+=Number(ft==='0-0');g.ft22+=Number(ft==='2-2');
  }
}
