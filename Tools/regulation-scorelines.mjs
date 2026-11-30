// Offline Wyscout comparison. Its 45-minute half and shooting-zone definitions match scoreline-reference.py.
export function instrumentZone(source){
  const marker='holder.stats.shots++;';
  if(source.split(marker).length!==2)throw Error('Shooting location probe must be checked');
  return source.replace(marker,'(s.studyZones ??= []).push(Number(o.x/105*100>=84.29 && o.y/68*100>=36.29 && o.y/68*100<=63.71));'+marker);
}
export const emptyRegulation=()=>Object.fromEntries(['0-0','1-1','2-2','oneGoalMargin','other'].map(k=>
  [k,{seconds:0,shots:0,onTarget:0,dangerZoneShots:0,shotGoals:0,allGoals:0}]));
export const emptyChase=()=>{
  const counts=()=>({shots:0,shotGoals:0,allGoals:0});
  return {seconds:0,leading:counts(),trailing:counts()};
};
export function recordRegulation(out,game,chase){
  const score=[0,0],zones=game.studyZones??[];
  let start=0,previous=0,halves=0,index=0,exposure=0;
  for(const e of game.events){
    if(e.kind==='second'){start=e.time;previous=0}
    const t=e.time-start,clock=Math.min(t,2700);
    const [h,a]=score,key=h===a&&h<=2?h+'-'+a:Math.abs(h-a)===1?'oneGoalMargin':'other';
    const row=out[key];
    const dt=clock-previous;
    row.seconds+=dt;exposure+=dt;previous=clock;
    const shot=e.kind==='goal'||e.kind==='save'||e.kind==='miss',goal=e.kind==='goal'||e.kind==='ownGoal';
    if(chase&&Math.min(h,a)===1&&Math.max(h,a)===2){
      chase.seconds+=dt;
      if(t<2700&&(shot||goal)){
        const team=e.kind==='ownGoal'?1-e.side:e.side;
        const side=score[team]===2?chase.leading:chase.trailing;
        side.shots+=Number(shot);side.shotGoals+=Number(e.kind==='goal');side.allGoals+=Number(goal);
      }
    }
    if(t<2700){
      if(shot){row.shots++;row.onTarget+=Number(e.kind!=='miss');row.dangerZoneShots+=zones[index]}
      row.shotGoals+=Number(e.kind==='goal');row.allGoals+=Number(goal);
    }
    if(shot)index++;
    if(goal)score[e.kind==='ownGoal'?1-e.side:e.side]++;
    if(e.kind==='half'||e.kind==='full')halves++;
  }
  if(index!==zones.length||exposure!==5400||halves!==2||score[0]!==game.score[0]||score[1]!==game.score[1])
    throw Error('Invalid regulation-time exposure or shot locations');
}
