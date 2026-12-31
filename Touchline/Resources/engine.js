/* TOUCHLINE · All simulation distances are metres and all times are seconds. */
(function (g) {
'use strict';
let model;
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const formations={
 '4-3-3':[['DF',4,.26],['MF',3,.50],['FW',3,.73]],
 '4-4-2':[['DF',4,.26],['MF',4,.50],['FW',2,.74]],
 '3-5-2':[['DF',3,.25],['MF',5,.50],['FW',2,.74]],
 '4-2-3-1':[['DF',4,.25],['MF',2,.42],['MF',3,.62],['FW',1,.77]],
 '3-4-3':[['DF',3,.25],['MF',4,.49],['FW',3,.74]],
 '5-3-2':[['DF',5,.26],['MF',3,.50],['FW',2,.72]],
 // More boards (each line: role, players, depth as a share of the pitch). Lines of one or two
 // midfielders play centrally. The six above stay the reference for position homes below.
 '4-1-4-1':[['DF',4,.25],['MF',1,.39],['MF',4,.55],['FW',1,.76]],
 '4-1-2-1-2':[['DF',4,.25],['MF',1,.39],['MF',2,.50],['MF',1,.62],['FW',2,.75]],
 '4-3-1-2':[['DF',4,.25],['MF',3,.46],['MF',1,.62],['FW',2,.75]],
 '4-4-1-1':[['DF',4,.25],['MF',4,.49],['MF',1,.64],['FW',1,.77]],
 '4-2-2-2':[['DF',4,.25],['MF',2,.43],['MF',2,.62],['FW',2,.75]],
 '4-3-2-1':[['DF',4,.25],['MF',3,.46],['MF',2,.63],['FW',1,.77]],
 '4-1-3-2':[['DF',4,.25],['MF',1,.39],['MF',3,.55],['FW',2,.75]],
 '4-5-1':[['DF',4,.25],['MF',5,.50],['FW',1,.76]],
 '4-2-4':[['DF',4,.26],['MF',2,.47],['FW',4,.73]],
 '3-4-1-2':[['DF',3,.25],['MF',4,.48],['MF',1,.63],['FW',2,.75]],
 '3-4-2-1':[['DF',3,.25],['MF',4,.48],['MF',2,.64],['FW',1,.77]],
 '3-1-4-2':[['DF',3,.25],['MF',1,.38],['MF',4,.53],['FW',2,.75]],
 '5-4-1':[['DF',5,.25],['MF',4,.48],['FW',1,.74]],
 // A two-man midfield behind a far line sits a little higher than its own depth label suggests: at
 // .44-.46 the pair left a gap the side could not play through (final-third passes 42 a match against
 // 116 for 4-3-3, goals 40% of forecast).
 '5-2-3':[['DF',5,.26],['MF',2,.54],['FW',3,.73]],
 '5-2-1-2':[['DF',5,.25],['MF',2,.52],['MF',1,.60],['FW',2,.73]]
};
const classicShapes=['4-3-3','4-4-2','3-5-2','4-2-3-1','3-4-3','5-3-2'];
function makeSlots(shape){
  const a=[{role:'GK',x:5,y:34}];for(const [role,n,x] of formations[shape]||formations['4-3-3'])
    for(let i=0;i<n;i++)a.push({role,x:x*105,y:(i+1)*68/(n+1)});
  return a;
}
const formationSlots=Object.fromEntries(Object.keys(formations).map(shape=>[shape,makeSlots(shape)]));
const slots=shape=>formationSlots[shape]||formationSlots['4-3-3'];
// The manager's own board (as on FM's tactics screen): every outfield slot may be dragged to any
// spot between the edges of the two boxes. A layout lists eleven [x,y] points in metres from the
// side's own goal line (y from its left touchline); the goalkeeper's slot never moves. Each slot
// plays the line its depth puts it in, so a full-back pushed into midfield behaves as a midfielder.
const layoutBounds={x:[12,90],y:[2,66]};
const layoutRole=x=>x<36?'DF':x<70?'MF':'FW';
const boards=new WeakMap();
function customSlots(layout){
  let board=boards.get(layout);
  if(board)return board;
  if(!Array.isArray(layout)||layout.length!==11)throw Error('formation');
  board=layout.map((point,i)=>{
    if(!i)return {role:'GK',x:5,y:34};
    const [x,y]=Array.isArray(point)&&point.length===2?point:[NaN,NaN];
    if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('formation');
    const cx=clamp(x,...layoutBounds.x),cy=clamp(y,...layoutBounds.y);
    return {role:layoutRole(cx),x:cx,y:cy};
  });
  boards.set(layout,board);
  return board;
}
// A stored layout: clamped and rounded to 0.1 m, so a saved match reads back the same board.
const normalizeLayout=layout=>customSlots(layout).map(slot=>[Math.round(slot.x*10)/10,Math.round(slot.y*10)/10]);
const teamSlots=t=>t.layout?customSlots(t.layout):slots(t.shape);
// Preferred position codes for a slot placed by hand, judged from its depth and width.
function slotCodes(slot){
  const width=Math.abs(slot.y-34),left=slot.y<34;
  if(slot.role==='GK')return ['GK'];
  if(slot.role==='DF')return width>17?[left?'LB':'RB','FB']:['CB'];
  if(slot.role==='FW')return width>13?[left?'LW':'RW','W']:['CF','SS'];
  if(slot.x<45)return width>20?[left?'LM':'RM','WM']:['DM','CM'];
  if(slot.x>62)return width>17?[left?'LW':'RW',left?'LM':'RM','W','WM']:['AM','SS'];
  return width>19?[left?'LM':'RM',left?'LW':'RW','WM','W']:['CM','DM','AM'];
}
// Minimum-cost assignment among the ten outfield slots. A dismissal remains a vacant slot.
function reshape(oldShape,newShape,ids,players,oldLayout){
  if(!Object.hasOwn(formations,oldShape)||!Object.hasOwn(formations,newShape)||ids.length!==11)throw Error('formation');
  if(oldShape===newShape&&!oldLayout)return ids.slice();
  const previous=oldLayout?customSlots(oldLayout):slots(oldShape),desired=slots(newShape),roles=new Map(players.map(p=>[p.id,p.role]));
  const assignmentCost=previous.slice(1).map((from,i)=>{
    const role=roles.get(ids[i+1])||from.role;
    return desired.slice(1).map(to=>Math.hypot(from.x-to.x,from.y-to.y)+(role===to.role?0:48));
  });
  const options=1024,costs=new Float64Array(options).fill(Infinity),parents=new Int8Array(options);
  costs[0]=0;
  for(let mask=0;mask<options-1;mask++){
    let to=1;
    for(let bits=mask;bits;bits&=bits-1)to++;
    for(let i=0;i<10;i++){
      if(mask&(1<<i))continue;
      const cost=costs[mask]+assignmentCost[i][to-1];
      const next=mask|(1<<i);
      if(cost<costs[next]){costs[next]=cost;parents[next]=i}
    }
  }
  const result=[ids[0]];let mask=options-1;
  for(let to=10;to>0;to--){const i=parents[mask];result[to]=ids[i+1];mask^=1<<i}
  return result;
}
// Any league fixture can be simulated at any time, before or after the real
// match, exactly once. A used attempt (finished, abandoned or saved) closes it.
function windowReason(f,now,used){
  if(used)return 'used';
  if(!f||typeof f.home!=='string'||typeof f.away!=='string'||f.home===f.away)return 'closed';
  return 'open';
}
// The moment the squads are judged at: the real kickoff when it has passed or is
// known, otherwise the start of the simulation.
function referenceTime(f,now){return Number.isFinite(f?.kickoff)?f.kickoff:now}
// Free public statistics stand in for licensed ones. Counts the source records
// (appearances, goals, assists, cards; shots and expected goals where a source
// has them) are used as observed; abilities it does not measure become
// estimates centred on the engine's defaults, so a league-average player plays
// exactly as before. Missing measures keep the defaults.
const goalRate={DF:.04,MF:.1,FW:.32};
function publicEstimate(ps){
  if(!ps||!Number.isFinite(ps.minutes)||ps.minutes<=0)return null;
  const c=v=>Number.isFinite(v)?v:null,inv=c(ps.involvement)??0,build=c(ps.buildUp)??0;
  const out={minutes:ps.minutes,goals:c(ps.goals),shots:c(ps.shots),keyPasses:c(ps.keyPasses),assists:c(ps.assists),
    yellow:c(ps.yellow),red:c(ps.red),estimated:true,
    rating:clamp(6.7+.35*inv,5.9,7.6),passEstimate:clamp(.8+.03*build,.72,.88)};
  // Shot locations already carry the chance quality, so finishing is goals
  // against expected goals, shrunk towards the league norm the engine uses.
  if(Number.isFinite(ps.goals)&&Number.isFinite(ps.npxG)&&Number.isFinite(ps.xG)){
    const nonPenalty=Math.max(0,ps.goals-(ps.xG-ps.npxG));
    out.finishEstimate=clamp(.1*(nonPenalty+6)/(ps.npxG+6),.06,.16);
  }else if(Number.isFinite(ps.goals)&&ps.role&&goalRate[ps.role]){
    // Without shot data, goals against the positional norm for the minutes
    // played; heavily shrunk because goals also reflect chance volume.
    const expected=goalRate[ps.role]*ps.minutes/90;
    out.finishEstimate=clamp(.1*(ps.goals+4)/(expected+4),.08,.13);
  }
  if(out.goals!==null&&out.shots!==null&&out.goals>out.shots)out.goals=out.shots;
  if(Number.isFinite(ps.goalsPrevented)&&Number.isFinite(ps.expectedAgainst))
    out.keeperEstimate=clamp(.7+.6*ps.goalsPrevented/(ps.expectedAgainst+12),.6,.8);
  return out;
}
function statsOf(p){
  // Licensed statistics win; a licensed player without a record falls back to public data.
  if(p?.statsCovered===true&&Number.isFinite(p.stats?.minutes))return p.stats;
  return publicEstimate(p?.publicStats&&{...p.publicStats,role:p.role})||p?.stats||{};
}
function measured(s){
  const m=Math.max(0,s.minutes||0), weight=m/(m+520);
  const shrunk=(count,prior)=>((count??(prior*m/90))*90+prior*480)/(m+480);
  const pass=observedRate(s.completed,s.passes)?clamp((s.completed+48)/(s.passes+60),.5,.96):Number.isFinite(s.passEstimate)?s.passEstimate:.8;
  const finish=Number.isFinite(s.finishEstimate)?s.finishEstimate:observedRate(s.goals,s.shots)?clamp((s.goals+2)/(s.shots+20),.04,.32):.1;
  const rating=clamp(.5+weight*((s.rating||6.7)-6.7)*.18+Math.min(.1,m/15000),.25,.9);
  const keeper=Number.isFinite(s.saves)&&s.saves>=0&&Number.isFinite(s.conceded)&&s.conceded>=0?
    clamp((s.saves+21)/(s.saves+s.conceded+30),.5,.89):Number.isFinite(s.keeperEstimate)?s.keeperEstimate:.7;
  return {pass,finish,work:clamp(.48+.09*shrunk(s.tackles,1.6)+.11*rating,.4,.9),rating,keeper};
}
function observedRate(count,total){
  return Number.isFinite(count)&&count>=0&&Number.isFinite(total)&&total>0&&count<=total;
}
function ability(p){
  const year=measured(statsOf(p)),recent=measured(p.recent||{});
  const weight=.38*(p.recent?.minutes||0)/((p.recent?.minutes||0)+120);
  for(const k of Object.keys(year))year[k]=year[k]*(1-weight)+recent[k]*weight;
  return withRatings(year,p);
}
// Touchline's published player ratings (Tools/player-ratings.mjs) are built from the
// same public sources and more, so they replace the on-device estimates. Licensed
// statistics, when a player has them, still count in proportion to their minutes.
function withRatings(skill,p){
  const r=p?.ratings?.engine;
  if(!r||typeof r!=='object')return skill;
  const m=p.statsCovered===true&&Number.isFinite(p.stats?.minutes)?Math.max(0,p.stats.minutes):0,live=m/(m+900);
  const mix=(k,lo,hi)=>{if(Number.isFinite(r[k]))skill[k]=clamp(r[k],lo,hi)*(1-live)+skill[k]*live};
  mix('pass',.6,.95);mix('finish',.04,.2);mix('keeper',.5,.89);mix('rating',.25,.9);
  if(Number.isFinite(r.work))skill.work=clamp(skill.work+clamp(r.work,-.1,.1)*(1-live),.4,.9);
  return skill;
}
// Match behaviour is estimated from this player's own recorded actions. Country and
// biographical descriptions are display fields and never enter the simulation.
function per90(count,minutes){
  return Number.isFinite(count)&&count>=0&&Number.isFinite(minutes)&&minutes>0?90*count/minutes:null;
}
function matchStyle(p){
  const s=p.stats||{},minutes=s.minutes||0,weight=minutes/(minutes+900);
  const typicalShots={GK:.03,DF:.6,MF:1.2,FW:2.5}[p.role]??1.2;
  // Compare with positional baselines so forwards do not get their role bonus twice.
  const response=(count,baseline)=>{
    const rate=per90(count,minutes);
    return rate===null?1:1+weight*clamp((rate-baseline)/(1+baseline),-.40,.40);
  };
  // Level 8 (tactics.foulStyle): a player's own foul rate scales his challenges as a power of
  // his rate against the average (shrunk towards it for short careers), so clubs keep their
  // real foul habits; without it the older bounded response is used.
  // Without counted fouls (current players: the free statistics have none), the same-line
  // percentile of the averaged web evidence stands in (tactics.percentileFouls = its weight): the median
  // fouls at the 1.2 per 90 average, the 84th percentile about 1.65 times as often.
  const T=model?.playTypes?.tactics,fs=T?.foulStyle;let rate=per90(s.fouls,minutes),w=weight;
  const pf=p.ratings?.profile?.percentiles?.fouls;
  if(rate===null&&T?.percentileFouls>0&&Number.isFinite(pf)){rate=1.2*Math.exp(.5*probit(clamp(pf,2,98)/100));w=clamp(T.percentileFouls,0,1)}
  const challenge=Number.isFinite(fs)&&rate!==null?clamp(((w*rate+(1-w)*1.2+.6)/1.8)**fs,.4,2.5):response(s.fouls,1.2);
  return {shoot:response(s.shots,typicalShots),challenge};
}
// Inverse standard normal (Acklam's rational approximation; |error| < 5e-4 for 2-98%).
function probit(q){
  const a=[-39.696830,220.946098,-275.928510,138.357751,-30.664798,2.506628],b=[-54.476098,161.585836,-155.698979,66.801311,-13.280681];
  const r=q-.5,t=r*r;
  if(Math.abs(r)<=.425)return r*(((((a[0]*t+a[1])*t+a[2])*t+a[3])*t+a[4])*t+a[5])/(((((b[0]*t+b[1])*t+b[2])*t+b[3])*t+b[4])*t+1);
  const u=Math.sqrt(-2*Math.log(r<0?q:1-q)),c=[-.007784894,-.322396458,-2.400758277,-2.549732539,4.374664141,2.938163982],d=[.007784695,.322467129,2.445134137,3.754408661];
  const x=(((((c[0]*u+c[1])*u+c[2])*u+c[3])*u+c[4])*u+c[5])/((((d[0]*u+d[1])*u+d[2])*u+d[3])*u+1);
  return r<0?x:-x;
}
const traitFields={
  shotVolume:'shots',passInvolvement:'completed',dribbleFrequency:'dribbleAttempts',
  longDistribution:'longPasses',crossing:'crosses',chanceCreation:'keyPasses',interceptionFrequency:'interceptions'
};
// Compare the same action per 90 within a position. Sparse events and short careers
// need more evidence before modifying a decision. Unknown counts do not enter the model.
function traitCount(stats,field){
  const count=stats[field];
  if(!Number.isInteger(count)||count<0)return null;
  if(['completed','longPasses','crosses','keyPasses'].includes(field)&&
     Number.isFinite(stats.passes)&&count>stats.passes)return null;
  return count;
}
function playingTraits(role,stats,local){
  const reference=model?.traitPriors?.[role],minutes=stats?.minutes;
  if(!reference||!Number.isFinite(minutes)||minutes<450)return [];
  const traits=[];
  for(const [kind,field] of Object.entries(traitFields)){
    const count=traitCount(stats,field),current=local?.[kind];
    const sameSource=Number.isFinite(current)&&current>0;
    // Historical key-pass and interception tags use different event definitions.
    if(!sameSource&&(kind==='chanceCreation'||kind==='interceptionFrequency'))continue;
    const baseline=sameSource?current:reference[kind];
    if(count===null||!(baseline>0))continue;
    if(role==='GK'&&kind!=='longDistribution'&&kind!=='passInvolvement')continue;
    const rate=90*count/minutes;
    const observedAndExpected=count+minutes*baseline/90;
    const strength=(rate-baseline)/(rate+baseline)*minutes/(minutes+450)*observedAndExpected/(observedAndExpected+6);
    const direction=strength>=.12?'high':strength<=-.12?'low':'typical';
    traits.push({kind,rate,baseline,minutes:Math.round(minutes),direction,strength,
      referenceSource:sameSource?'league':'historical'});
  }
  return traits.sort((a,b)=>Math.abs(b.strength)-Math.abs(a.strength));
}
// Build comparable rates from the most recent registered league rosters available on
// this device. A zero is observed only when the provider has explicitly returned it.
function applyTraitReferences(roster,pool=roster){
  const roles=new Map();
  const unique=new Map(pool.filter(p=>p.providerID!=null&&p.statsCovered).map(p=>[p.providerID,p]));
  for(const p of unique.values()){
    const minutes=p.stats?.minutes;
    if(!Number.isFinite(minutes)||minutes<450||!p.club||!model?.traitPriors?.[p.role])continue;
    if(!roles.has(p.role))roles.set(p.role,{minutes:0,fields:{}});
    const group=roles.get(p.role);group.minutes+=minutes;
    for(const [kind,field] of Object.entries(traitFields)){
      const count=traitCount(p.stats,field);
      if(count===null)continue;
      const record=group.fields[kind]??={minutes:0,count:0,players:0,clubs:new Set()};
      record.minutes+=minutes;record.count+=count;record.players++;record.clubs.add(p.club);
    }
  }
  const rates={};
  for(const [role,group] of roles){
    for(const [kind,record] of Object.entries(group.fields)){
      if(record.count===0||record.minutes<group.minutes*.70||record.clubs.size<10||
         record.players<(role==='GK'?10:20)||record.minutes<(role==='GK'?9000:12000))continue;
      (rates[role]??={})[kind]=90*record.count/record.minutes;
    }
  }
  return roster.map(p=>{
    const result={...p,traitReference:p.providerID!=null&&p.statsCovered?rates[p.role]??null:null};
    result.profile=playerProfile(result);
    return result;
  });
}
function playerProfile(p){
  const s=p.stats||{},r=p.recent||{},skill=ability(p),est=p.statsCovered===true&&Number.isFinite(p.stats?.minutes)?null:publicEstimate(p.publicStats&&{...p.publicStats,role:p.role});
  const valid=n=>Number.isFinite(n)&&n>=0;
  const supported=(count,total)=>valid(count)&&Number.isFinite(total)&&total>0;
  const score=value=>Math.round(clamp(value,0,1)*100);
  const style=matchStyle(p);
  const tendency=(count,rate,high,low)=>s.minutes>=450&&valid(count)?
    (rate>1.06?high:rate<.94?low:'balanced'):null;
  return {
    traits:playingTraits(p.role,s,p.traitReference).map(({strength,...observed})=>observed),
    attributes:{
      passing:observedRate(s.completed,s.passes)||est?.passEstimate!=null?score(skill.pass):null,
      finishing:observedRate(s.goals,s.shots)||est?.finishEstimate!=null?score(skill.finish):null,
      ballWinning:supported(s.tackles,s.minutes)?score(skill.work):null,
      goalkeeping:p.role==='GK'&&(valid(s.conceded)&&valid(s.saves)&&s.saves+s.conceded>0||est?.keeperEstimate!=null)?score(skill.keeper):null
    },
    estimatedFrom:est?p.publicStats.source:undefined,
    dynamic:{form:r.minutes>0&&valid(r.rating)&&r.rating<=10?r.rating:null,
      workload:valid(r.workloadMinutes)?r.workloadMinutes:null,availability:p.availability||'unknown'},
    style:{shooting:per90(s.shots,s.minutes),discipline:per90(s.fouls,s.minutes)},
    personality:{shotSelection:tendency(s.shots,style.shoot,'proactive','selective'),
      challenges:tendency(s.fouls,style.challenge,'frequent','restrained')}
  };
}
const leagueDay=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Rome',year:'numeric',month:'2-digit',day:'2-digit'});
function dateInLeague(seconds){
  if(!Number.isFinite(seconds))return null;
  const date=new Date(seconds*1000);
  if(!Number.isFinite(date.getTime()))return null;
  const parts=leagueDay.formatToParts(date);
  return ['year','month','day'].map(key=>parts.find(p=>p.type===key).value).join('-');
}
function ageOn(birth,date){
  if(!date||typeof birth!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(birth)||birth>date)return null;
  const parsed=new Date(birth+'T00:00:00Z');
  if(!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==birth)return null;
  const age=Number(date.slice(0,4))-Number(birth.slice(0,4))-Number(date.slice(5)<birth.slice(5));
  return age<=110?age:null;
}
// Research guides the direction of these bounded game parameters. The input is observed
// match exposure, not medical testing. Freeze it before the first simulated kick.
function fitnessProfile(p,kickoff,observedAt=kickoff,date=dateInLeague(kickoff)){
  const ageYears=ageOn(p.birthDate,date),appearances=new Map();
  const validClock=Number.isFinite(kickoff)&&Number.isFinite(observedAt);
  for(const a of Array.isArray(p.recentAppearances)?p.recentAppearances:[]){
    if(!validClock||!Number.isFinite(a?.kickoff)||a.kickoff<=0||a.kickoff>=Math.min(observedAt,kickoff)
      ||!Number.isFinite(a.minutes)||a.minutes<0||a.minutes>150)continue;
    appearances.set(a.kickoff,Math.max(appearances.get(a.kickoff)??0,a.minutes));
  }
  // Minutes from the manager's own earlier simulated fixtures replace the real ones for
  // those fixtures. They are part of the simulated season, so the observation clock does not cut them.
  for(const a of Array.isArray(p.simulatedAppearances)?p.simulatedAppearances:[]){
    if(!Number.isFinite(kickoff)||!Number.isFinite(a?.kickoff)||a.kickoff<=0||a.kickoff>=kickoff
      ||!Number.isFinite(a.minutes)||a.minutes<0||a.minutes>150)continue;
    appearances.set(a.kickoff,a.minutes);
  }
  let minutes7d=0,hoursSinceKickoff=null,load=0,observedGames=0;
  for(const [at,minutes] of appearances){
    const hours=(kickoff-at)/3600;
    if(!(hours>=0&&hours<=14*24))continue;
    observedGames++;
    if(hours<=7*24)minutes7d+=minutes;
    if(minutes===0)continue;
    hoursSinceKickoff=Math.min(hoursSinceKickoff??Infinity,hours);
    load+=minutes/90*2**(-hours/36);
  }
  const observed=validClock&&(observedGames>0||
    (Array.isArray(p.recentAppearances)&&p.recentAppearances.length===0&&p.recentAppearanceFixtures===0));
  // A bench zero describes that fixture only. Missing minutes elsewhere can hide a full appearance.
  const known=observed&&(hoursSinceKickoff!==null||!(p.recentAppearanceFixtures>observedGames));
  const startLoad=known?clamp(load*(p.role==='GK' ? .09 : .24),0,.28):0;
  return {ageYears,minutes7d:observed?minutes7d:null,hoursSinceKickoff,observedGames,
    estimatedReadiness:known?Math.round(100*(1-startLoad)):null,startLoad};
}
// Consequences that carry from one fixture to the next in the simulated season.
// Suspensions follow the Serie A disciplinary code: one match for a dismissal, and one
// match at the 5th, 10th, 14th, 17th and every yellow card from the 19th. Cautions in a
// match that ended in a dismissal do not count towards the total.
const yellowBan=n=>n===5||n===10||n===14||n===17||n>=19;
// Lay-off after an injury that forced a player off: the severity mix of time-loss
// injuries in the UEFA Elite Club Injury Study (2018/19, all teams): 19% 1-3 days,
// 23% 4-7, 42% 8-28, 16% over 28 (29-143 days, so the mean is about 23 days, the
// study's average match-injury absence). A knock the player played on through causes
// an absence only half the time, and then for 1-7 days (a game-design choice).
const layoffBands=[[.19,1,3],[.23,4,7],[.42,8,28],[.16,29,143]];
function unitHash(text){
  let h=2166136261;
  for(let i=0;i<text.length;i++){h^=text.charCodeAt(i);h=Math.imul(h,16777619)}
  h^=h>>>15;h=Math.imul(h,2246822507);h^=h>>>13;
  return (h>>>0)/4294967296;
}
function layoffDays(fixture,id,kind){
  const u=unitHash(fixture+'|'+id+'|layoff'),v=unitHash(fixture+'|'+id+'|days');
  if(kind!=='withdrawn'){
    if(u<.5)return 0;
    const knock=(u-.5)/.5<.19/(.19+.23)?[1,3]:[4,7];
    return knock[0]+Math.floor(v*(knock[1]-knock[0]+1));
  }
  let acc=0;
  for(const [share,lo,hi] of layoffBands){acc+=share;if(u<acc||share===layoffBands.at(-1)[0])return lo+Math.floor(v*(hi-lo+1))}
  return 0;
}
// input: {club, fixture (id being prepared), fixtures:[{id,home,away,kickoff,status}],
//   simulated:{fixtureID:[report rows]}, bookings:{fixtureID:{events:[{club,playerID,type}]}}}
// Simulated fixtures use their own report; other finished fixtures use the real
// bookings where they are published. Returns absences and simulated minutes per player.
function seasonConsequences(input){
  const {club,fixture}=input||{},out={};
  // A fixture without a confirmed kickoff is placed at noon UTC on its listed day.
  const when=f=>Number.isFinite(f?.kickoff)?f.kickoff:/^\d{4}-\d{2}-\d{2}$/.test(f?.day||'')?Date.parse(f.day+'T12:00:00Z')/1000:NaN;
  const all=(Array.isArray(input?.fixtures)?input.fixtures:[]).filter(f=>f&&(f.home===club||f.away===club)&&Number.isFinite(when(f)))
    .map(f=>({...f,at:when(f)}));
  const target=all.find(f=>f.id===fixture);
  if(!target)return out;
  const squad=Array.isArray(input.squad)?input.squad.filter(id=>typeof id==='string'):[];
  const earlier=all.filter(f=>f.id!==fixture&&f.at<target.at).sort((a,b)=>a.at-b.at||a.id.localeCompare(b.id));
  const yellows=new Map(),bans=new Map(),entry=id=>out[id]??=( {});
  for(const f of earlier){
    const rows=input.simulated?.[f.id];
    // A ban is served by every later league fixture of the club that is played, in the
    // simulation or for real; a postponed fixture serves nothing.
    if(!Array.isArray(rows)&&f.status==='postponed')continue;
    for(const [id,left] of bans){if(left>0)bans.set(id,left-1)}
    const cards=[];
    if(Array.isArray(rows)){
      // Squad members left out of the matchday squad rested too.
      const listed=new Set(rows.filter(r=>r?.club===club).map(r=>r.id));
      for(const id of squad)if(!listed.has(id))(entry(id).simulatedAppearances??=[]).push({kickoff:f.at,minutes:0,fixtureID:f.id,club});
      for(const r of rows){
        if(r?.club!==club||typeof r.id!=='string')continue;
        const red=r.stats?.red||0,yellow=r.stats?.yellow||0;
        cards.push({id:r.id,yellow:red?0:yellow,red});
        // Every player in the report (starters, substitutes used or not) replaces that
        // fixture's real minutes: an unused substitute rested in the simulated season.
        const minutes=r.appeared?Math.max(0,Math.min(150,Number(r.stats?.minutes)||0)):0;
        (entry(r.id).simulatedAppearances??=[]).push({kickoff:f.at,minutes,fixtureID:f.id,club});
        const hurt=r.injury??((r.stats?.injuries||0)>0?(r.exited!=null?'withdrawn':'continues'):null);
        if(hurt){
          const days=layoffDays(f.id,r.id,hurt),until=f.at+days*86400;
          if(days>0&&target.at<until)Object.assign(entry(r.id),{seasonAbsence:'injured',absentUntil:until,absenceFixture:f.id});
        }
      }
    }else if(f.status==='final'){
      // A booking report written for a different score belongs to an older record of the match.
      const report=input.bookings?.[f.id],same=!report?.score||!f.score||
        report.score.length===f.score.length&&report.score.every((v,i)=>v===f.score[i]);
      const byPlayer=new Map();
      for(const e of same?report?.events||[]:[]){
        if(e?.club!==club||typeof e.playerID!=='string')continue;
        const c=byPlayer.get(e.playerID)||{id:e.playerID,yellow:0,red:0};
        if(e.type==='yellow')c.yellow++;else if(e.type==='red'||e.type==='secondYellow')c.red=1;
        byPlayer.set(e.playerID,c);
      }
      for(const c of byPlayer.values()){if(c.red)c.yellow=0;cards.push(c)}
    }
    for(const c of cards){
      let ban=c.red?1:0;
      for(let i=0;i<c.yellow;i++){const n=(yellows.get(c.id)||0)+1;yellows.set(c.id,n);if(yellowBan(n))ban++}
      if(ban)bans.set(c.id,(bans.get(c.id)||0)+ban);
    }
  }
  for(const [id,left] of bans)if(left>0&&!out[id]?.seasonAbsence)Object.assign(entry(id),{seasonAbsence:'suspended',bannedMatches:left});
  for(const [id,n] of yellows)entry(id).seasonYellows=n;
  return out;
}
function concededOnPitch(s,team){
  if(s.defenceStatsVersion!==1)return;
  for(const id of team.ids)if(id)team.squad[id].stats.concededOnPitch++;
}
function fitnessLoss(p){return p.fitness.startLoad+p.fitness.sustained+p.fitness.burst}
function matchFitness(p){return p.fitness?Math.round(100*clamp(1-fitnessLoss(p),0,1)):null}
function movementFactor(p,legacyDuration,legacyFloor,sensitivity){
  const movement=p.fitness?1-sensitivity*fitnessLoss(p):clamp(1-p.played/legacyDuration,legacyFloor,1);
  return p.injury==='continues'?movement*.97:movement;
}
// Charge elapsed *committed* movement exactly once. The motion markers already carry
// actual velocity, including the keeper marker when an outfield player takes over.
function recordExertion(s,dt){
  const smoothing=dt/(110+dt),waiting=s.referee?.waiting;
  for(const marker of s.motion.to){
    const p=s.teams[marker.side].squad[marker.id],f=p.fitness;
    if(!f)continue;
    const squaredSpeed=marker.vx*marker.vx+marker.vy*marker.vy;
    const high=waiting?0:clamp(((squaredSpeed||0)-20.25)/28.75,0,1)*f.ageResponse;
    const ins=s.instructionVersion===1&&s.instructionEffects?s.teams[marker.side].instructions:null;
    const load=ins&&!marker.keeper?1+s.instructionEffects.pressLoad*ins.pressing+s.instructionEffects.tempoLoad*ins.tempo:1;
    if(!waiting)f.sustained=Math.min(.53,f.sustained+dt/5400*((marker.keeper ? .075 : .27)+.24*high)*load);
    f.burst+=smoothing*(.11*high-f.burst);
  }
}
const selectable=p=>p.en&&Number.isInteger(p.number)&&p.number>0&&p.number<=99&&!['out','suspended'].includes(p.availability)&&!p.seasonAbsence;
function preferredPositions(shape){
  const positions=[['GK']];
  for(const [role,n,x] of formations[shape]||formations['4-3-3']){
    for(let i=0;i<n;i++){
      // A line of one or two midfielders is central; four forwards keep two on the wings.
      const wide=(role!=='MF'||n>2)&&(i===0||i===n-1),left=i===0;
      if(role==='DF')positions.push(n>=4&&wide?[left?'LB':'RB','FB']:['CB']);
      else if(role==='FW')positions.push(n>=3&&wide?[left?'LW':'RW','W']:['CF','SS']);
      else if(x<.45)positions.push(['DM','CM']);
      else if((n>=4||x>.60)&&wide)positions.push([left?'LM':'RM',left?'LW':'RW','WM','W']);
      else positions.push(x>.60?['AM','SS']:['CM','DM','AM']);
    }
  }
  return positions;
}
const formationPositions=Object.fromEntries(Object.keys(formations).map(s=>[s,preferredPositions(s)]));
// Out of position (model.positionModel, Tools/fit-position-fit.py). Each position code has a home
// on the formation board: the slots that list it, nearer the front of their list counting more.
// A player's distance from a slot is the shortest from any of his positions, in the units of the
// Wyscout action centres the curve was fitted on; the curve gives how much his pass completion
// and duel win rate drop at that distance.
const positionHomes=(()=>{
  const sum={};
  for(const shape of classicShapes)slots(shape).forEach((slot,i)=>{
    if(!i)return;
    formationPositions[shape][i].forEach((code,rank)=>{
      const w=1/(rank+1),h=(sum[code]??={x:0,width:0,w:0});
      h.x+=w*slot.x;h.width+=w*Math.abs(slot.y-34);h.w+=w;
    });
  });
  const homes=Object.fromEntries(Object.entries(sum).map(([code,h])=>[code,{x:h.x/h.w,width:h.width/h.w}]));
  for(const role of ['DF','MF','FW']){
    const line=classicShapes.flatMap(shape=>slots(shape).filter((slot,i)=>i&&slot.role===role));
    homes[role]={x:line.reduce((a,slot)=>a+slot.x,0)/line.length,width:null};
  }
  homes.ST=homes.CF;
  return homes;
})();
const boardScale=(()=>{
  const outfield=classicShapes.flatMap(shape=>slots(shape).slice(1)),widths=outfield.map(slot=>Math.abs(slot.y-34));
  const mean=widths.reduce((a,b)=>a+b,0)/widths.length;
  return {depth:positionHomes.FW.x-positionHomes.DF.x,width:Math.sqrt(widths.reduce((a,b)=>a+(b-mean)**2,0)/widths.length)};
})();
function positionCodes(p){
  const codes=[p.providerPosition?.slot,...(p.positionEvidence||[]).map(x=>x?.slot),p.ratings?.group].filter(code=>positionHomes[code]);
  return codes.length?[...new Set(codes)]:positionHomes[p.role]?[p.role]:[];
}
function positionFit(P,p,shape,index,layout){
  const slot=(layout?customSlots(layout):slots(shape))[index],codes=positionCodes(p);
  if(!P||!slot||!index||p.role==='GK'||!codes.length)return {distance:0,pass:0,duel:0};
  const A=P.actionCentres,kd=(A.FW-A.DF)/boardScale.depth,kw=A.widthSpread/boardScale.width;
  const distance=Math.min(...codes.map(code=>{
    const h=positionHomes[code];
    return Math.hypot(kd*(slot.x-h.x),h.width===null?0:kw*(Math.abs(slot.y-34)-h.width));
  }));
  const at=curve=>curve[Math.min(curve.length-1,Math.floor(distance/P.step))]??0;
  return {distance,pass:at(P.pass),duel:at(P.duel)};
}
// Each player's working skill is his own skill (baseSkill) moved by the fit of the slot he stands in.
function fitPositions(s,side){
  if(s.positionVersion!==1)return;
  for(const i of side===undefined?[0,1]:[side]){
    const t=s.teams[i];
    for(const [index,id] of t.ids.entries()){
      if(!id)continue;
      const p=t.squad[id];p.baseSkill??={...p.skill};
      const fit=positionFit(s.positionModel,p,t.shape,index,t.layout),b=p.baseSkill;
      p.skill={...b,pass:b.pass+fit.pass,work:b.work+fit.duel,finish:b.finish*(1+fit.pass/.8)};
      if(fit.pass||fit.duel)p.positionFit={pass:fit.pass,duel:fit.duel};else delete p.positionFit;
    }
  }
}
// Selection (model.selectionModel): a manager picks by ability, leans to the players he has
// actually used this season (their share of the club's real league minutes) and, on a short
// turnaround, rests the ones carrying recent load (real appearances, fitnessProfile). In the
// five 2017/18 Wyscout leagues regulars start 75% of matches, 67% after four days' rest or less.
function selectionScore(p,players,kickoff){
  const base=ability(p).rating,sm=model?.selectionModel;
  if(sm?.version!==1)return base;
  const most=Math.max(1,...players.map(x=>statsOf(x).minutes||0));
  const load=Number.isFinite(kickoff)&&Array.isArray(p.recentAppearances)?fitnessProfile(p,kickoff).startLoad:0;
  return base+(sm.share??0)*(statsOf(p).minutes||0)/most-(sm.load??0)*load;
}
function lineup(players,shape,draft,layout,kickoff){
  const available=players.filter(selectable),ratings=new Map(available.map(p=>[p.id,selectionScore(p,players,kickoff)]));
  available.sort((a,b)=>ratings.get(b.id)-ratings.get(a.id)||(statsOf(b).minutes||0)-(statsOf(a).minutes||0)||a.number-b.number);
  const picks=[],seen=new Set(),usedNumbers=new Set();
  const board=layout?customSlots(layout):slots(shape);
  const preferences=layout?board.map(slotCodes):formationPositions[shape]||formationPositions['4-3-3'];
  const positions=new Map();
  if(model?.traitPriors)for(const p of available){
    const codes=p.providerPosition?.slot?[p.providerPosition.slot]:(p.positionEvidence||[]).map(x=>x.slot).filter(Boolean);
    if(codes.length)positions.set(p.id,codes);
  }
  for(const [i,slot] of board.entries()){
    const ok=p=>p&&!seen.has(p.id)&&!usedNumbers.has(p.number)&&(slot.role==='GK'?p.role==='GK':p.role!=='GK');
    const wants=available.find(p=>p.id===draft?.[i]&&ok(p));
    let pick=wants;
    if(!pick&&positions.size){
      let best=-Infinity;
      for(const p of available){
        if(p.role!==slot.role||!ok(p))continue;
        const codes=positions.get(p.id),fits=codes?.some(code=>preferences[i].includes(code));
        const score=ratings.get(p.id)+(fits ? .045 : codes ? -.012 : 0);
        if(score>best){best=score;pick=p}
      }
    }
    pick??=available.find(p=>ok(p)&&p.role===slot.role)||available.find(ok);
    if(pick){picks.push(pick.id);seen.add(pick.id);usedNumbers.add(pick.number)}else picks.push(null);
  }
  return picks;
}
function random(s){let r=s.rng>>>0;r^=r<<13;r^=r>>>17;r^=r<<5;s.rng=r>>>0;return s.rng/4294967296}
function weighted(s,items,weight){
  let weights=items.map(x=>Math.max(.0001,weight(x))),n=random(s)*weights.reduce((a,b)=>a+b,0);
  for(let i=0;i<items.length;i++){n-=weights[i];if(n<=0)return items[i]}return items.at(-1);
}
const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const pos=(x,y)=>({x:clamp(x,.7,104.3),y:clamp(y,.8,67.2)});
const flip=(p,side)=>side?{x:105-p.x,y:68-p.y}:p;
function xT(p,side,fit=model){p=flip(p,side);return fit.xt[clamp(Math.floor(p.y/68*8),0,7)*12+clamp(Math.floor(p.x/105*12),0,11)]}
function xG(p,side,header,fit=model){
  p=flip(p,side);const dx=Math.max(.15,105-p.x),dy=Math.abs(p.y-34),f=[1,Math.hypot(dx,dy)/15,Math.atan2(7.32*dx,dx*dx+dy*dy-3.66**2),header?1:0];
  return 1/(1+Math.exp(-fit.xg.reduce((sum,c,i)=>sum+c*f[i],0)));
}
// Learned match process (model.processModel, Tools/train-match-model.py). Positions are
// in the attacking direction, 105x68 metres. Each function mirrors the training features.
function processAction(P,o,origin,scoreDiff,minute){
  const A=P.action,f=actionFeatures(A,o,origin,scoreDiff,minute);
  const u=A.coef.map(w=>w.reduce((t,v,i)=>t+v*f[i],0)),top=Math.max(...u),z=u.map(v=>Math.exp(v-top)),sum=z[0]+z[1]+z[2];
  return {pass:z[0]/sum,carry:z[1]/sum,shot:z[2]/sum};
}
function actionFeatures(A,o,origin,scoreDiff,minute){
  const c=Math.abs(o.y-34),f=[];let k=0;
  for(let i=0;i<A.xBins.length;i++)if(o.x>=A.xBins[i])k=i;
  for(let i=0;i<A.xBins.length;i++)f.push(i===k?1:0);
  const final=o.x>=70?1:0,inBox=o.x>=88.5&&c<=20.16?1:0;
  f.push(final*(c<9.16),final*(c>=9.16&&c<20.16),inBox,inBox*(c<9.16));
  for(const g of ['loose','long','carry','cross'])f.push(origin===g?1:0);
  const d=clamp(scoreDiff,-2,2);
  f.push(inBox*(origin==='cross'),d,d*clamp((minute-60)/30,0,1),minute/90);
  return f;
}
// Learned decision policy (model.processModel.net, Tools/train-policy-net.py; decision
// version 5): a small network distilled from a teacher trained on the five big leagues.
// Its trunk reads the action features above plus possession context, role and the
// holder's skills; the action head replaces processAction and the destination head
// replaces the linear destination score, evaluated at each teammate's receiving point.
const netRoles=['GK','DF','MF','FW'],netSkills=['passing','finishing','dribbling','crossing'];
function netInput(P,s,holder,o,origin,scoreDiff,minute,side,counter){
  const f=actionFeatures(P.action,o,origin,scoreDiff,minute),r=holder.ratings,poss=s.possession,norm=skillNorms?.[r?.group];
  f.push(o.x/105,Math.abs(o.y-34)/34,s.half===2?1:0,side===0?1:0,Math.min(s.possessionCount?.n??0,10)/10,
    clamp((s.play-(poss?.time??s.play))/30,0,1),counter?1:0);
  for(const role of netRoles)f.push(holder.role===role?1:0);
  for(const k of netSkills){const v=r?.attrs?.[k];f.push(Number.isFinite(v)?clamp((v-(norm?.[k]??65))/10,-3,3):0)}
  const amb=r?.personality?.ambition;f.push(Number.isFinite(amb)?clamp((amb-65)/10,-3,3):0);
  const k=netHistoryLength(P.net);if(k)f.push(...netHistoryInput(s,side,k));
  return f;
}
// Event-sequence context (decision nets with history, as in LEM / EventGPT): the last
// on-ball actions of the half, seen from the acting side: present, same side, pass, carry,
// x and distance from the centre line in the acting side's direction, seconds before.
const netHistoryLength=N=>Math.max(0,(N?.features?.length??37)-37)/7;
function netRecord(s,side,kind,o){
  if(!s.netHistory)return;
  if(s.netHistory.half!==s.half){s.netHistory.items=[];s.netHistory.half=s.half}
  s.netHistory.items.unshift({side,kind,x:o.x,y:o.y,t:s.play});s.netHistory.items.length=Math.min(s.netHistory.items.length,4);
}
function netHistoryInput(s,side,k){
  const f=[],items=s.netHistory?.half===s.half?s.netHistory.items:[];
  for(let j=0;j<k;j++){const h=items[j];
    if(!h){f.push(0,0,0,0,0,0,1);continue}
    const same=h.side===side;
    f.push(1,same?1:0,h.kind==='pass'?1:0,h.kind==='carry'?1:0,(same?h.x:105-h.x)/105,Math.abs(h.y-34)/34,clamp((s.play-h.t)/20,0,1));
  }
  return f;
}
// Adds h times the matrix w to out. Four rows at a time, in the same order as one by one, so the sums are
// the same to the last bit: the app has no JavaScript compiler and every trip round a loop costs time.
function addRows(out,h,w){
  const n=out.length,used=[];let k=0;
  for(let i=0;i<h.length;i++)if(h[i]!==0)used.push(i);
  for(;k+3<used.length;k+=4){
    const a=used[k],b=used[k+1],c=used[k+2],d=used[k+3],va=h[a],vb=h[b],vc=h[c],vd=h[d],wa=w[a],wb=w[b],wc=w[c],wd=w[d];
    for(let j=0;j<n;j++)out[j]=out[j]+va*wa[j]+vb*wb[j]+vc*wc[j]+vd*wd[j];
  }
  for(;k<used.length;k++){const v=h[used[k]],row=w[used[k]];for(let j=0;j<n;j++)out[j]+=v*row[j]}
  return out;
}
function netTrunk(N,x){
  let h=x;
  for(const L of N.trunk){
    const out=addRows(L.b.slice(),h,L.w);
    for(let j=0,n=out.length;j<n;j++)if(out[j]<0)out[j]=0;
    h=out;
  }
  const a=addRows(N.action.b.slice(0,3),h,N.action.w),q=addRows(N.dest.b.slice(),h,N.dest.A);
  const top=Math.max(...a),z=a.map(v=>Math.exp(v-top)),sum=z[0]+z[1]+z[2];
  return {pass:z[0]/sum,carry:z[1]/sum,shot:z[2]/sum,q};
}
// Destination score of one pass (the 12 passFeatures) given the trunk's projection q.
function netDest(N,q,f){
  const B=N.dest.B,v=N.dest.v,lin=N.dest.lin;let u=0;
  for(let i=0;i<f.length;i++)u+=f[i]*lin[i];
  const x=addRows(q.slice(),f,B);
  for(let j=0,n=x.length;j<n;j++)if(x[j]>0)u+=x[j]*v[j];
  return u;
}
function passFeatures(o,d,fit){
  const dx=d.x-o.x,L=Math.hypot(dx,d.y-o.y)/10,oc=Math.abs(o.y-34),dc=Math.abs(d.y-34),ox=o.x/105,back=Math.max(0,-dx)/10;
  const inBox=d.x>=88.5&&dc<=20.16?1:0,cross=o.x>=65&&oc>=18&&d.x>=88.5&&dc<=14?1:0;
  return [dx/10,dx/10*ox,Math.abs(d.y-o.y)/10,L,L*L,L*ox,(xT(d,0,fit)-xT(o,0,fit))*10,inBox,cross,dc/34,back,back*ox];
}
const dot=(w,f)=>w.reduce((t,v,i)=>t+v*f[i],0);
// Possession value (model.processModel.value, Tools/train-value-model.py): the chance
// that the side on the ball at o (attacking direction) scores minus the chance it
// concedes within the next ten actions.
// How open a pass is (model.decisionModel.pass): the receiver's room, how close an opponent stands
// to the lane, and very short passes. Learned from every option real passers had.
function passOpenness(c,from,to,opponents){
  const L=Math.hypot(to.x-from.x,to.y-from.y)+1e-6,ux=(to.x-from.x)/L,uy=(to.y-from.y)/L;
  let room=Infinity,lane=5;
  for(const p of opponents){
    const rx=p.x-from.x,ry=p.y-from.y,along=clamp(rx*ux+ry*uy,0,L);
    const gx=p.x-to.x,gy=p.y-to.y,hx=rx-along*ux,hy=ry-along*uy;
    room=Math.min(room,Math.sqrt(gx*gx+gy*gy));
    if(along>1)lane=Math.min(lane,Math.sqrt(hx*hx+hy*hy)/(1+.25*along));
  }
  return c[0]*Math.min(room,8)/8+c[1]*Math.exp(-room/1.5)+c[2]*Math.min(lane,4)/4+c[3]*Math.exp(-lane/.5)+c[4]*Math.exp(-L/5);
}
// Who runs at defenders (model.decisionModel.dribble): dribblers and flair players, out wide and
// high up, with a defender to beat.
function dribbleUrge(D,p,o,near,ball,contested){
  if(o.x<52.5)return 1;
  const z=clamp(skillZ(p,'dribbling'),-2,3),wide=Math.abs(o.y-34)>14?D.wide:0;
  return Math.exp(D.skill*z+wide+(contested?D.contested:0));
}
function possessionValue(V,o){
  const i=clamp(Math.floor(o.y/68*V.rows),0,V.rows-1)*V.cols+clamp(Math.floor(o.x/105*V.cols),0,V.cols-1);
  return V.scores[i]-V.concedes[i];
}
function sampleSeconds(s,dist){
  let r=random(s);
  for(let i=0;i<dist.length;i++){r-=dist[i];if(r<0)return i+1}
  return dist.length;
}
// Spearman / Friends of Tracking arrival model, evaluated at the receiver and along the passing lane.
function arrival(p,target,travel,vmax=6.2){
  const reaction=.7;const t=reaction+Math.hypot(target.x-p.x-(p.vx||0)*reaction,target.y-p.y-(p.vy||0)*reaction)/vmax;
  return 1/(1+Math.exp(clamp(-Math.PI/(Math.sqrt(3)*.45)*(travel-t),-40,40)));
}
function threatOnPass(from,to,opponents){
  if(!opponents.length)return 0;
  const flight=dist(from,to)/15+.24,mx=(from.x+to.x)/2,my=(from.y+to.y)/2;
  let margin=-Infinity;
  for(const d of opponents){
    const reaction=d.laneDelay??.7,speed=d.speed||6.2;
    const x=d.x+(d.vx||0)*reaction,y=d.y+(d.vy||0)*reaction;
    margin=Math.max(margin,flight*.5-reaction-Math.hypot(mx-x,my-y)/speed,flight-reaction-Math.hypot(to.x-x,to.y-y)/speed);
  }
  return 1/(1+Math.exp(clamp(-Math.PI/(Math.sqrt(3)*.45)*margin,-40,40)));
}
// Express the halfway line, ball and second-last opponent in the attacking direction.
// The receiver's position is tested at the kick, before moving toward the pass target.
function offsideLine(ball,defenders,dir){
  let last=-Infinity,second=-Infinity;
  for(const p of defenders){
    const x=dir?105-p.x:p.x;
    if(x>=last){second=last;last=x}else if(x>second)second=x;
  }
  return Math.max(52.5,dir?105-ball.x:ball.x,second);
}
function nearest(players,to){
  let best=players[0],distance=Infinity;
  for(const p of players){
    const dx=p.x-to.x,dy=p.y-to.y,d=dx*dx+dy*dy;
    if(d<distance){best=p;distance=d}
  }
  return best;
}
// A turnover can happen along the flight. Prefer the earliest reachable sample.
// ownBox (optional): whether a point is in the defending side's penalty area. There each
// defender's arrival shifts by p.boxShift seconds (model.defenceModel.block.box): centre-backs
// attack the ball in their own box and midfielders leave it to them.
function interceptPass(from,to,defenders,zoneOf){
  const shift=(p,pt)=>{const z=zoneOf?.(pt);return z==='box'?p.boxShift||0:z==='screen'?p.screenShift||0:z==='press'?p.pressShift||0:0};
  const dx=to.x-from.x,dy=to.y-from.y,flight=Math.hypot(dx,dy)/15;
  for(const fraction of [.25,.5,.75,1]){
    const seconds=flight*fraction,point={x:from.x+dx*fraction,y:from.y+dy*fraction};
    let first,earliest=Infinity;
    for(const p of defenders){
      const reaction=p.laneDelay??.7,speed=p.speed||6.2;
      const distance=Math.hypot(point.x-p.x-(p.vx||0)*reaction,point.y-p.y-(p.vy||0)*reaction);
      // In front of the box the shift is anticipation: a screening midfielder reads the pass
      // earlier (negative) and a holding defender later, so it also decides who gets there in time.
      const arrivalTime=reaction+distance/speed,claim=arrivalTime+shift(p,point),zone=zoneOf?.(point),screen=zone==='screen'||zone==='press';
      if((screen?claim:arrivalTime)<=seconds && claim<earliest){first=p;earliest=claim}
    }
    if(first)return {player:first,point,travel:seconds,fraction};
  }
  // Nobody cuts the pass out: the ball is picked up where it lands, in the own box by the
  // first to get there after the same shift.
  const player=zoneOf?.(to)?defenders.reduce((b,p)=>{const v=Math.hypot(p.x-to.x,p.y-to.y)/(p.speed||6.2)+shift(p,to);return v<b.v?{p,v}:b},{p:null,v:Infinity}).p:nearest(defenders,to);
  return {player,point:to,travel:flight,fraction:null};
}
const blank=()=>({minutes:0,goals:0,assists:0,shots:0,onTarget:0,passes:0,completed:0,tackles:0,interceptions:0,fouls:0,yellow:0,red:0,saves:0,conceded:0,ownGoals:0});
function makeSide(club,players,shape,draft,kit,benchDraft,layout,kickoff){
  if(!formations[shape])throw Error('formation');
  layout=layout?normalizeLayout(layout):null;
  const ids=lineup(players,shape,draft,layout,kickoff);
  if(ids.includes(null)||new Set(ids).size!==11)throw Error('coverage');
  if(draft?.length&&ids.some((id,i)=>id!==draft[i]))throw Error('lineup');
  const numbers=new Set(ids.map(id=>players.find(p=>p.id===id).number));
  const candidates=players.filter(p=>selectable(p)&&!ids.includes(p.id));
  const ordered=benchDraft ? benchDraft.map(id=>candidates.find(p=>p.id===id)) :candidates.sort((a,b)=>Number(b.role==='GK')-Number(a.role==='GK')||ability(b).rating-ability(a).rating);
  const bench=[];
  for(const p of ordered){if(p&&!numbers.has(p.number)&&bench.length<15){bench.push(p.id);numbers.add(p.number)}}
  if(benchDraft&&bench.length!==benchDraft.length)throw Error('lineup');
  const squad=Object.fromEntries(players.map(p=>[p.id,{...p,pregameStats:statsOf(p),skill:ability(p),played:0,stats:blank(),started:ids.includes(p.id),appeared:ids.includes(p.id),entered:ids.includes(p.id)?0:null,exited:null}]));
  return {club:club.id,official:club.official,shape,...(layout?{layout}:{}),kit,ids,bench,squad,used:[],subs:0,windows:0,autoStep:0};
}
function kitPair(h,a,match){
  const rgb=c=>[0,2,4].map(i=>parseInt(c.slice(i,i+2),16));
  const contrast=(x,y)=>Math.hypot(...rgb(x).map((v,i)=>v-rgb(y)[i]));
  const home=match?.[0]||h.homeKit;
  const alternatives=[a.homeKit,a.awayKit,'EFF2E8','252633'];
  const away=match?.[1]||alternatives.find(c=>contrast(home,c)>125)||alternatives.sort((a,b)=>contrast(home,b)-contrast(home,a))[0];
  return [home,away];
}
function anchors(s,side,ball,elapsed){
  const team=s.teams[side],attack=s.side===side,mirror=(s.half===2?1:0)^side;
  let line=Infinity;
  if(attack && s.decisionVersion>=3 && s.motion){
    const opponent=s.teams[1-side];
    line=offsideLine(ball,s.motion.to.filter(p=>p.side!==side&&opponent.ids.includes(p.id)),mirror);
  }
  const rel=flip(ball,mirror);return teamSlots(team).map((slot,i)=>{
    const id=team.ids[i];if(!id)return null;
    const wave=Math.sin(elapsed/12.5+i*1.9+side);
    let x=slot.x+(rel.x-52.5)*(i===0?.07:.29)+(i===0?0:attack?8:-6);
    let y=slot.y+(rel.y-34)*(i===0?.10:.22)+wave*(i===0?.4:2.6);
    if(s.rulesVersion===2&&i!==0){
      const width=(slot.y-34)/34,nearFlank=width*(rel.y-34)>0;
      const urgency=s.half===2 && s.inHalf>1500 ? clamp(s.score[1-side]-s.score[side],-1,1):0;
      if(attack){
        // The ball-side fullback overlaps; the far fullback and central defenders cover behind.
        if(slot.role==='DF'&&Math.abs(width)>.5)x+=nearFlank?7:-3;
        // Overlaps and inside runs (playTypes.tactics.overlap / wideInside): in the final 55 m the
        // ball-side fullback pushes up the flank and the wide forward comes inside, as in real play,
        // where fullbacks and midfielders deliver three crosses in four.
        const TO=s.playTypeVersion===1?s.playTypes.tactics:null,ov=TO?.overlap??0,inside=TO?.wideInside??0,up=clamp((rel.x-50)/30,0,1);
        // Level 8: a player's own crossing habit (playingTraits.crossing, crosses per 90 against his
        // position) sets how far he goes: crossing fullbacks overlap more, crossing wingers stay wide.
        const habit=(TO?.overlapTrait||TO?.insideTrait)?team.squad[id]?.playingTraits?.crossing??0:0;
        if(ov&&slot.role==='DF'&&Math.abs(width)>.5&&nearFlank)x+=ov*25*up*clamp(1+(TO.overlapTrait??0)*habit,0,2.5);
        if(inside&&slot.role==='FW'&&Math.abs(width)>.3&&nearFlank)y=34+(y-34)*(1-clamp(inside*up*(1-(TO.insideTrait??0)*habit),0,1));
        if(slot.role==='MF'&&slot.x<50)x-=3;
        // Late runs: with the ball in the final third, the advanced midfielders break
        // into the box from deep (model.playTypes.tactics.lateRuns).
        const runs=s.playTypeVersion===1?s.playTypes.tactics?.lateRuns??0:0;
        if(runs&&slot.role==='MF'&&slot.x>=50&&rel.x>=70){
          const push=runs*clamp((rel.x-70)/20,0,1)*(1+.4*wave);
          x+=push*22;y=34+(y-34)*(1-.35*push);
        }
        y+=width*(slot.role==='FW'?6:3);
        x+=urgency*(slot.role==='DF'?3:4);
        // Hold an onside support position before release; the selected receiver may run beyond it.
        if(id!==s.owner)x=Math.min(x,line-1.2+.7*wave);
      }else{
        const B=s.defence?.block;
        // Each line narrows and slides towards the ball's side (block.narrow, block.slide).
        y=34+(y-34)*(B?.narrow?.[slot.role]??.85)+(rel.y-34)*(B?.slide?.[slot.role]??.08);
        if(B){
          // Learned defensive block (model.defenceModel.block, Tools/card-train.mjs): each line
          // follows the ball by its own factor and is pulled towards it, so midfielders track
          // back into their own third and forwards drop in, as real ball-winning shows.
          const r=slot.role,follow=B.follow[r]??.29,pull=B.pull[r]??0;
          x=slot.x+(rel.x-52.5)*follow-6+(slot.role==='FW'&&Math.abs(width)>.4?-6:0);
          // With the ball in the opponents' half each line steps up by its own extra factor
          // (block.push): a high line squeezes up behind the press.
          x+=Math.max(0,rel.x-52.5)*(B.push?.[r]??0);
          // Inside their own box the block holds its shape: defenders clear, midfielders screen.
          x+=(rel.x-x)*pull*(r==='MF'&&Math.abs(slot.y-rel.y)>=12?.6:1)*(r==='DF'?1:clamp((rel.x-16.5)/15,0,1));
          // Wide players track back (block.track): with the ball in their own half on their
          // flank, wingers and wide forwards drop towards it, as real wide forwards win
          // about one ball in fourteen in their own 40 m.
          const track=B.track?.[r]??0;
          if(track&&Math.abs(width)>.4&&nearFlank&&rel.x<52.5)x+=(Math.max(rel.x,r==='FW'?B.track.floor??12:8)-x)*track*clamp((52.5-rel.x)/25,0,1);
          // Lines never collapse: defenders stay off their goal line, midfielders screen at the edge of the box.
          x=Math.max(x,r==='DF'?B.floor?.DF??5:r==='MF'?B.floor?.MF??15:track&&Math.abs(width)>.4?B.track.floor??12:B.floor?.FW??24);
        }else{
          if(slot.role==='FW'&&Math.abs(width)>.4)x-=6;
          if(slot.role==='MF'&&Math.abs(slot.y-rel.y)<12)x+=(rel.x-x)*.14;
        }
      }
    }
    return {id,side,number:team.squad[id].number,keeper:i===0,...flip(pos(x,y),mirror)};
  }).filter(Boolean);
}
// Character and mood (model.personality, personalityVersion 1). Each player's
// published character (Tools/player-ratings.mjs, 65 = typical) becomes z-units;
// a player without one plays neutrally. Mood starts from the side's recent form
// and moves with what happens to the player and the team: composed players swing
// less, and a leader on the pitch softens team-mates' setbacks.
function personaOf(p){
  const r=p.ratings?.personality,z=k=>Number.isFinite(r?.[k])?clamp((r[k]-65)/11,-2.5,2.5):0;
  return {aggression:z('aggression'),composure:z('composure'),flair:z('flair'),ambition:z('ambition'),leadership:z('leadership'),determination:z('determination')};
}
function moodShift(s,side,id,delta){
  const t=s.teams[side],p=id&&t?.squad[id];if(!p?.persona)return;
  const C=s.personality,steady=clamp(p.persona.composure,-1,2);
  if(delta<0){
    const leader=Math.max(0,...t.ids.filter(x=>x&&x!==id).map(x=>t.squad[x].persona?.leadership??0));
    delta*=(1-C.composureSwing*steady)*(1-C.leaderShield*clamp(leader,0,2)/2);
  }else delta*=1-.5*C.composureSwing*steady;
  p.mood=clamp(p.mood+delta,-1,1);
}
function moodTeam(s,side,delta){for(const id of s.teams[side].ids)if(id)moodShift(s,side,id,delta)}
function moodEvent(s,kind,side,a,b){
  const other=1-side;
  if(kind==='goal'){moodTeam(s,side,.12);moodTeam(s,other,-.15);moodShift(s,side,a,.4);if(b&&b!==a)moodShift(s,side,b,.2);moodShift(s,other,s.teams[other].ids[0],-.12)}
  else if(kind==='ownGoal'){moodTeam(s,other,.12);moodTeam(s,side,-.15);moodShift(s,side,a,-.3)}
  else if(kind==='save'){moodShift(s,side,a,-.05);moodShift(s,other,b,.1)}
  else if(kind==='miss')moodShift(s,side,a,-.08);
  else if(kind==='tackle'){moodShift(s,side,a,.05);moodShift(s,other,b,-.06)}
  else if(kind==='intercept'){moodShift(s,side,a,.03);moodShift(s,other,b,-.04)}
  else if(kind==='yellow')moodShift(s,side,a,-.1);
  else if(kind==='red')moodTeam(s,side,-.12);
}
// How the player on the ball acts now: by character, mood and the score late on.
function characterEffects(s,holder,side,minute){
  const C=s.personality,me=holder.persona;
  if(!me)return {shot:1,carry:1,risk:1,finish:1,penalty:1};
  holder.mood+=(holder.moodBase-holder.mood)*C.moodRecovery;
  const gap=s.score[side]-s.score[1-side],late=clamp((minute-55)/35,0,1),feel=holder.mood;
  const behind=gap<0?late*(1+C.determinationPush*clamp(me.determination,-1,2)):0,ahead=gap>0?late:0,tight=Math.abs(gap)<=1?late:0;
  const nerves=1-.5*clamp(me.composure,-1,1);
  return {
    shot:Math.exp(C.ambitionShot*me.ambition+C.behindAmbition*behind*(1+clamp(me.ambition,-1,2)*.5)+C.moodShot*feel),
    carry:Math.exp(C.flairCarry*me.flair+C.behindFlair*behind*(1+clamp(me.flair,-1,2)*.5)+C.moodCarry*feel),
    risk:Math.exp(-C.flairRisk*me.flair+C.aheadSafety*ahead*nerves-C.behindRisk*behind),
    finish:Math.exp(C.composureFinish*me.composure*tight+C.moodFinish*feel-C.nervesFinish*tight*Math.max(0,-me.composure)),
    penalty:Math.exp(C.composurePenalty*me.composure+.5*C.moodFinish*feel)};
}
// A defender's challenge: aggressive players foul more, more still when frustrated
// (behind late or in a bad mood), and are booked more often.
function challengeTemper(s,p,side,minute){
  const C=s.personality,me=p.persona;if(!me)return {foul:1,card:1};
  const gap=s.score[side]-s.score[1-side],late=clamp((minute-55)/35,0,1);
  // Centred so a league of average tempers fouls as often as before.
  const frustration=(gap<0?late:0)+Math.max(0,-p.mood)-C.frustrationMean;
  return {foul:Math.exp(C.aggressionFoul*me.aggression+C.frustration*frustration*(1+.5*clamp(me.aggression,0,2))),
    card:Math.exp(C.aggressionCard*me.aggression+.5*C.frustration*frustration)};
}
function addEvent(s,kind,side,a=null,b=null){
  if(s.personalityVersion===1)moodEvent(s,kind,side,a,b);
  s.events.push({id:s.events.length,kind,side,a,b,time:s.play,half:s.half,minute:s.half===1?Math.min(45,1+Math.floor(s.inHalf/60)):Math.min(90,46+Math.floor(s.inHalf/60)),added:Math.max(0,Math.floor((s.inHalf-2700)/60)+1)});
  if(s.rulesVersion===2&&['half','full','abandoned'].includes(kind))s.events.at(-1).added=Math.max(0,Math.ceil((s.inHalf-2700)/60));
}
// Freeze the share of chances, not a scoreline. Venue changes where chances are
// created. Shot conversion still uses location, player, opponent and goalkeeper.
function venuePlan(teams,fit){
  const p=fit.matchBalance;
  if(!p)return null;
  const [home,away]=teams.map(t=>fit.teamModel.teams[t.official]||[0,0]);
  const matchup=(home[0]+away[1])-(away[0]+home[1]);
  const edge=clamp(p.venueResponse*p.homeShotLogRatio+p.matchupResponse*matchup,-1.15,1.15);
  const share=Math.tanh(edge/2);
  return {shotRate:[1+share,1-share],lateRisk:p.lateRisk};
}
// Turn the pre-match expected goals into the two levers the possession engine
// uses: how often a side shoots and how well its chances are converted. Strong
// sides get more and better chances, as in shot and xG data. The response
// constants are calibrated by simulation (Tools/calibrate-strength.mjs) so that
// a side's simulated goals track its expected goals with slope one.
function strengthPlan(input,config){
  const goals=input?.goals;
  if(!config||!Array.isArray(goals)||goals.length!==2||!goals.every(v=>Number.isFinite(v)&&v>0))return null;
  // vary: this match's tempo and form draws (model.matchVariance); the forecast goals stay as published.
  const vary=Array.isArray(input.vary)&&input.vary.length===2&&input.vary.every(v=>Number.isFinite(v)&&v>0)?input.vary:[1,1];
  const ratio=goals.map((v,i)=>clamp(v*vary[i],.2,4.5)/config.reference);
  return {version:1,goals:goals.map(v=>clamp(v,.2,4.5)),probs:Array.isArray(input.probs)?input.probs.slice(0,3):null,asOf:input.asOf??null,
    shot:ratio.map(r=>config.shotScale*r**config.shotResponse),
    finish:ratio.map(r=>(config.finishScale??1)*r**config.finishResponse),
    // Level 8: the stronger side also controls the game (Wyscout Serie A 2017/18: possession
    // rises 9.5 points and the share of final-third passes 14 points per unit of log
    // expected-goals ratio). edge = log of own over opposing expected goals; dom.* say how
    // much of that edge shows in passing, progression, ball length, carrying and regains.
    ...(config.dominance?{edge:[0,1].map(i=>clamp(Math.log(ratio[i]/ratio[1-i]),-2.5,2.5)),dom:{...config.dominance}}:{})};
}
function freezeMatchContext(config,form){
  const logRate=(side,field)=>{
    const entry=form?.[side];
    return Number.isInteger(entry?.games)&&entry.games>0&&Number.isFinite(entry[field])
      ?clamp(entry[field],-.10,.10):0;
  };
  const shotRates=[0,1].map(side=>Math.exp(clamp(logRate(side,'attack')+logRate(1-side,'defence'),-.18,.18)));
  return {version:1,shotRates,manpower:{...config.manpower},
    shotDelivery:Object.fromEntries(Object.entries(config.shotDelivery).map(([zone,p])=>[zone,{
      header:{...p.header},reception:{...p.reception}
    }]))};
}
function shotOrigin(previous,side,shooter,half,time){
  if(!previous||previous.side!==side||previous.half!==half||previous.time>time||time-previous.time>8)return 'loose';
  if(previous.kind==='carry'&&previous.a===shooter)return 'carry';
  if(previous.kind!=='pass'||previous.b!==shooter)return 'loose';
  return previous.move==='cross'?'cross':previous.move==='long'?'long':'pass';
}
// Pass and shot types (model.playTypes, measured by Tools/fit-play-types.mjs on
// Wyscout's Serie A events). Positions are in the attacking direction, 105x68.
// Crosses: a ground/driven cross, an early cross from the 45-degree channel, a
// high cross from the byline, and a cut-back pulled from the byline. Other passes:
// a through ball behind the line, a long ball from the back on the counter, a
// switch of play, another long ball, or a short pass.
function passTypeOf(o,d,c={}){
  const dx=d.x-o.x,dy=Math.abs(d.y-o.y),len=Math.hypot(dx,dy),dc=Math.abs(d.y-34),box=d.x>=88.5&&dc<=20.16;
  if(c.cross){
    if(o.x>=92&&dx<=1&&box&&!c.high)return 'cutback';
    if(!c.high)return 'lowCross';
    return o.x>=88?'bylineCross':'earlyCross';
  }
  if(c.through&&dx>=5)return 'through';
  if(len>=30&&dx>=20&&o.x<52.5&&c.counter)return 'counterLong';
  if(len>=30&&dy>=30)return 'switch';
  if(len>=30)return 'long';
  return 'short';
}
function shotTypeOf(o,c={}){
  if(c.penalty)return 'penalty';
  if(c.freeKick)return 'freeKick';
  if(c.header)return 'header';
  const inBox=o.x>=88.5&&Math.abs(o.y-34)<=20.16;
  if(c.rebound)return 'rebound';
  if(c.oneOnOne)return 'oneOnOne';
  if(c.aerial)return 'volley';
  return inBox?'box':'longRange';
}
// Which attribute makes a player good at each type (1-100, 65 typical).
const passSkill={lowCross:'crossing',earlyCross:'crossing',bylineCross:'crossing',cutback:'vision',through:'vision',counterLong:'longPassing',switch:'longPassing',long:'longPassing',short:'passing'};
const shotSkill={longRange:'longShots',header:'heading',volley:'technique',rebound:'finishing',oneOnOne:'finishing',placed:'technique',power:'power',freeKick:'freeKicks',penalty:'penalties'};
const passTypeStat={through:'throughBalls',counterLong:'counterBalls',switch:'switches',lowCross:'lowCrosses',earlyCross:'earlyCrosses',bylineCross:'bylineCrosses',cutback:'cutbacks'};
// Skill relative to the player's position (model.playTypes.norms: the league mean
// of each attribute per rating group), so a typical centre-back's tackling or a
// typical striker's finishing is neutral and only real differences change play.
let skillNorms=null;
function skillZ(p,key){
  const r=p?.ratings,v=r?.attrs?.[key];if(!Number.isFinite(v))return 0;
  const m=skillNorms?.[r.group]?.[key]??65;return clamp((v-m)/11,-3,3);
}
// How a dribbler went past his man: a name for the commentary and the film. It is settled after the
// run has succeeded and from the event itself, without random(s), so no result depends on it.
// Skill, flair and the place decide: most players just run past, the rainbow flick is for the few.
function trickOf(s,p,o,gap){
  const flair=personaOf(p).flair,feet=(skillZ(p,'dribbling')+skillZ(p,'technique'))/2;
  const gift=.6*feet+.2*skillZ(p,'agility')+.4*flair-({DF:.8,MF:.2}[p.role]??0);
  let h=2166136261;for(const c of `${p.id}|${s.events.length}|${s.play}`)h=Math.imul(h^c.charCodeAt(0),16777619);
  const next=()=>{h=Math.imul(h^h>>>15,2246822507);h=Math.imul(h^h>>>13,3266489909);h^=h>>>16;return (h>>>0)/4294967296};
  if(next()>=clamp(1/(1+Math.exp(1.9-1.3*gift)),.02,.75))return null;
  const wide=Math.abs(o.y-34)>17,close=gap<2.2;
  const kinds={stepover:wide?1.5:1,roulette:.7*Math.exp(.4*feet)*(close?1.5:.7)*(wide?.7:1),
    elastico:feet>0?.35*Math.exp(.5*gift):0,rainbow:gift>.9&&flair>0&&o.x>52?.1*Math.exp(.5*gift)*(wide?1.6:.8):0};
  let left=next()*Object.values(kinds).reduce((a,b)=>a+b,0);
  for(const kind in kinds)if((left-=kinds[kind])<0)return kind;
  return 'stepover';
}
// Team tactics: route (-1 patient build-up with through balls, +1 direct long balls
// on the counter) and delivery (-1 low crosses and cut-backs, +1 high crosses).
function passTypePreference(type,I,T,holder,receiver,counter){
  let v=(T.skill??.25)*skillZ(holder,passSkill[type]);
  const route=I?.route??0,delivery=I?.delivery??0;
  if(type==='through')v+=-(T.route??.5)*route+(T.counterThrough??.3)*(counter?1:0);
  if(type==='counterLong')v+=(T.route??.5)*route;
  if(type==='long'||type==='switch')v+=.5*(T.route??.5)*route;
  if(type==='short')v+=-.25*(T.route??.5)*route;
  if(type==='lowCross'||type==='cutback')v+=-(T.delivery??.5)*delivery;
  if(type==='earlyCross'||type==='bylineCross')v+=(T.delivery??.5)*delivery;
  // A tall target invites a high cross; a small one a ball on the ground.
  if(type==='earlyCross'||type==='bylineCross')v+=(T.target??.2)*skillZ(receiver,'heading');
  if(type==='lowCross'||type==='cutback')v-=(T.target??.2)*skillZ(receiver,'heading');
  return v;
}
function manpowerRate(difference,params){
  if(!difference)return 1;
  const factor=difference>0?params.oneMore:params.oneFewer;
  // Multiple dismissals are sparse in the reference season. Limit extrapolation.
  return clamp(factor**Math.min(2,Math.abs(difference)),.68,1.48);
}
// Team instructions are FM-style levers with football trade-offs. Each value is
// -1, 0 or 1; all zero reproduces the calibrated engine exactly. Effect sizes live
// in model.instructionEffects and are checked by Tools/calibrate-instructions.mjs.
// route: -1 patient build-up and through balls, +1 direct long balls on the counter.
// delivery: -1 low crosses and cut-backs, +1 high crosses (early or from the byline).
const instructionKeys=['mentality','pressing','tempo','width','route','delivery'];
function neutralInstructions(){return {mentality:0,pressing:0,tempo:0,width:0,route:0,delivery:0}}
function normalizeInstructions(value){
  const out=neutralInstructions();
  if(value&&typeof value==='object')for(const k of instructionKeys){
    const v=value[k];
    if(v!==undefined&&![-1,0,1].includes(v))throw Error('control');
    if(v!==undefined)out[k]=v;
  }
  return out;
}
function instructionPair(s,side){
  if(s.instructionVersion!==1||!s.instructionEffects)return null;
  return {own:s.teams[side].instructions||neutralInstructions(),opp:s.teams[1-side].instructions||neutralInstructions(),e:s.instructionEffects};
}
// The opposing manager reacts to the human manager's match. A clear underdog
// sits deeper, a clear favourite presses, and late on a trailing side goes for
// it while a leading side protects the result. Watch-mode matches keep both
// sides balanced so league-wide results stay calibrated.
// A computer-run club's own style (model.styleModel, Tools/fit-team-styles.py): the
// outfield eleven's same-line percentiles of passes, long balls, crosses, cross
// accuracy, final-third ball wins, fouls and tackles, weighted as they predict
// pressing/tempo/width/route/delivery on real club event data, cut into terciles.
function clubStyle(t,m){
  if(m?.version!==1||!m.weights)return null;
  const ids=(t.ids||[]).slice(1).filter(id=>t.squad[id]),z=(p,k)=>{const v=p?.ratings?.profile?.percentiles?.[k];return Number.isFinite(v)?probit(clamp(v/100,.01,.99)):0};
  if(!ids.length)return null;
  const mean=k=>ids.reduce((a,id)=>a+z(t.squad[id],k),0)/ids.length;
  const raw={passes:mean('passes'),long:mean('longBalls')-mean('passes'),crosses:mean('crosses'),crossAccuracy:mean('crossAccuracy'),
    possessionWonFinalThird:mean('possessionWonFinalThird'),fouls:mean('fouls'),tackles:mean('tackles')};
  const style={};
  for(const k of instructionKeys){
    const w=m.weights[k];if(!w){style[k]=0;continue}
    let v=0;for(const f of Object.keys(w))v+=w[f]*((raw[f]??0)-(m.centre?.[f]??0))/(m.spread?.[f]||1);
    v/=m.scoreSD?.[k]||1;style[k]=v>m.cut?1:v<-m.cut?-1:0;
  }
  style.mentality=0;return style;
}
function aiInstructions(s){
  if(s.instructionVersion!==1||![0,1].includes(s.controlled))return;
  const side=1-s.controlled,t=s.teams[side],probs=s.strengthPlan?.probs;
  const win=probs?probs[side===0?0:2]:null,lose=probs?probs[side===0?2:0]:null;
  const base=t.style,next={mentality:0,pressing:base?.pressing??0,tempo:base?.tempo??0,width:base?.width??t.instructions?.width??0,route:base?.route??t.instructions?.route??0,delivery:base?.delivery??t.instructions?.delivery??0};
  if(win!==null&&lose!==null){
    if(win<.25&&lose>.5){next.mentality=-1}
    else if(win>.55){next.pressing=1}
  }
  const gap=s.score[side]-s.score[1-side],minute=s.half===2?45+s.inHalf/60:s.inHalf/60;
  if(gap<0&&minute>=70){next.mentality=1;next.tempo=1;next.pressing=Math.max(next.pressing,0);if(minute>=80){next.route=1;next.delivery=1}}
  else if(gap>0&&minute>=80){next.mentality=-1;next.tempo=-1;next.pressing=0}
  t.instructions=next;
}
// How much the chosen eleven changes a club's expected goals. A side's attack is
// the sum of its outfield players' goal contributions per 90 (npxG+xA, or goals
// plus assists),
// shrunk towards a positional prior; its defence follows how regularly the
// back line and keeper play. Both compare with the side's strongest available
// eleven, so a full-strength lineup leaves the calibrated forecast unchanged.
const contributionPrior={GK:0,DF:.08,MF:.2,FW:.42};
function contribution(p){
  const ps=p.publicStats,prior=contributionPrior[p.role]??.15,m=Number.isFinite(ps?.minutes)?ps.minutes:0;
  // Expected goal contributions where the source has them, else goals and assists.
  const value=Number.isFinite(ps?.npxG)&&Number.isFinite(ps?.xA)?ps.npxG+ps.xA:(ps?.goals||0)+(ps?.assists||0);
  return (value*90+prior*600)/(m+600);
}
function lineupProfile(players,ids){
  const byID=new Map(players.map(p=>[p.id,p])),xi=ids.map(id=>byID.get(id)).filter(Boolean);
  const top=Math.max(1,...players.map(p=>p.publicStats?.minutes||0));
  const attack=xi.filter(p=>p.role!=='GK').reduce((a,p)=>a+contribution(p),0);
  const defence=xi.reduce((a,p)=>a+(p.role==='GK'||p.role==='DF'?1:p.role==='MF'?.5:0)*((p.publicStats?.minutes||0)/top),0);
  const covered=xi.filter(p=>Number.isFinite(p.publicStats?.minutes)).length;
  return {attack,defence,covered};
}
function lineupEffect(players,ids,shape){
  if(!Array.isArray(players)||!players.some(p=>p.publicStats))return null;
  const chosen=lineupProfile(players,ids),best=lineupProfile(players,lineup(players,shape||'4-3-3'));
  if(chosen.covered<8||best.attack<=0)return null;
  return {attack:clamp(Math.sqrt(chosen.attack/best.attack),.85,1.05),
    conceding:clamp(((best.defence+.5)/(chosen.defence+.5))**.25,.97,1.1)};
}
// Rated line-ups (model.lineupModel): an eleven weaker than the club's best, in rating
// standard deviations of its own outfield squad, scores less and concedes more. Fitted on
// Serie A 2017/18 replayed with the real elevens (Tools/fit-lineup.py): log goals move about
// .29 per sd of the eleven's mean against the opponent's. Symmetric, so two full-strength
// sides keep the forecast.
function ratedLineup(players,ids,shape){
  const overall=p=>p?.ratings?.overall,byID=new Map(players.map(p=>[p.id,p]));
  const xi=ids.map(id=>overall(byID.get(id))).filter(Number.isFinite);
  const best=lineup(players,shape||'4-3-3').map(id=>overall(byID.get(id))).filter(Number.isFinite);
  const outfield=players.filter(p=>p.role!=='GK').map(overall).filter(Number.isFinite);
  if(xi.length<10||best.length<10||outfield.length<10)return null;
  const mean=v=>v.reduce((a,b)=>a+b,0)/v.length,m=mean(outfield),sd=Math.sqrt(mean(outfield.map(v=>(v-m)**2)));
  return sd>0?(mean(xi)-mean(best))/sd:null;
}
// Missing regulars (model.availabilityModel): the club's regular eleven are its eleven players
// with the most real league minutes this season; each carries his share of the club's minutes
// (x 11, so an ever-present player counts 1). The share of regulars not in the starting eleven,
// whether injured, suspended or rested, lowers the side's goals and raises its opponent's,
// measured from the typical real side (centre: about 2.25 regulars' worth missing per match).
// Fitted walk-forward (minutes before kickoff only, as here) on the five 2017/18 Wyscout leagues
// with leave-one-league-out validation (Tools/fit-availability.py): a small effect, log loss
// .9690 -> .9684. The larger policy-15 values came from whole-season minutes (future matches).
function missingRegulars(players,ids){
  const minutes=p=>Math.max(0,(p.pregameStats??p.stats)?.minutes??0);
  const total=players.reduce((a,p)=>a+minutes(p),0);
  if(total<=0)return null;
  const chosen=new Set(ids);
  return [...players].sort((a,b)=>minutes(b)-minutes(a)).slice(0,11)
    .reduce((a,p)=>a+(chosen.has(p.id)?0:11*minutes(p)/total),0);
}
function make(input){
  const {f,clubs,players,drafts,now,seed,kits}=input;
  if(windowReason(f,now,false)!=='open')throw Error('window');
  if(!input.verified||!Array.isArray(players)||players.length!==2||!players.every(list=>list.length>=11))throw Error('coverage');
  if(input.dataMode==='open'||input.dataMode==='mixed'){
    const published=Date.parse(input.rosterAsOf)/1000;
    const valid=p=>p.source?.includes('2026-2027')&&/^\d+$/.test(p.revision||'')&&p.availability==='unknown'&&p.statsCovered===false;
    const paid=p=>input.dataMode==='mixed'&&p.statsCovered===true&&p.availability!=='unknown'&&
      Number.isInteger(p.providerID)&&Number.isFinite(p.availabilityUpdatedAt)&&p.availabilityUpdatedAt<=now;
    if(!Number.isFinite(published)||!Number.isFinite(input.verifiedAt)||published>input.verifiedAt||
       input.verifiedAt>now||clubs[0].id!==f.home||clubs[1].id!==f.away||
       players.some((list,i)=>list.some(p=>p.club!==clubs[i].id||!p.en||!p.id||!valid(p)&&!paid(p)))||
       new Set(players.flat().map(p=>p.id)).size!==players.flat().length)throw Error('roster');
  }else if(!players.every(list=>list.every(p=>p.availability!=='unknown'&&p.statsCovered===true)))throw Error('coverage');
  const colors=kitPair(...clubs,kits);
  const teams=clubs.map((c,i)=>makeSide(c,players[i],drafts?.[i]?.shape||'4-3-3',drafts?.[i]?.ids,colors[i],drafts?.[i]?.bench,drafts?.[i]?.layout,f.kickoff));
  for(const team of teams)for(const p of Object.values(team.squad))p.stats.offsides=0;
  const s={version:1,rulesVersion:2,referee:{lost:0,delay:0,waiting:false},model:model.version,coefficients:{xg:model.xg,xt:model.xt,teamModel:model.teamModel},fixture:f.id,realKickoff:f.kickoff,start:now,verifiedAt:input.verifiedAt??now,seed:(seed>>>0)||1,rng:(seed>>>0)||1,
    decisionVersion:model.processModel?(model.processModel.net&&model.playTypes?.version===1?5:4):3,reportNameVersion:2,controlled:input.controlled??-1,kitConfirmed:!!(kits?.[0]&&kits?.[1]),teams,score:[0,0],side:0,owner:teams[0].ids[9],assist:null,half:1,phase:'playing',play:0,inHalf:0,elapsed:0,next:0,stoppages:0,added:null,events:[],pending:[null,null],lastAction:'kickoff'};
  if(input.dataMode)Object.assign(s,{dataMode:input.dataMode,dataChannel:input.dataChannel,rosterAsOf:input.rosterAsOf,availabilityAsOf:input.availabilityAsOf,usedCachedData:input.usedCachedData});
  if(input.incidentVersion===1 || input.dataMode){
    // Independent draws keep the calibrated football action sequence unchanged until an incident occurs.
    const stream={version:1,rng:((s.seed^0x9e3779b9)>>>0)||1,seconds:0};
    stream.threshold=-Math.log(1-random(stream));
    s.incidents=stream;
    for(const t of teams){
      t.injuryVacancies={};
      for(const p of Object.values(t.squad))Object.assign(p.stats,{injuries:0,injuryWithdrawals:0});
    }
  }
  const plan=venuePlan(teams,model);
  if(plan)s.venuePlan=plan;
  // The learned process is frozen with the match so a later model refit cannot change it.
  if(model.processModel){const {action,destination,success,tempo,header,engine,value}=model.processModel;s.process={action,destination,success,tempo,header,engine};if(value&&engine.valueWeight!==undefined)s.process.value=value;if(s.decisionVersion===5){s.process.net=model.processModel.net;if(netHistoryLength(s.process.net))s.netHistory={half:1,items:[]}}}
  let strengthInput=input.strength;
  if(Array.isArray(strengthInput?.goals)&&strengthInput.goals.length===2){
    const effects=teams.map(t=>lineupEffect(Object.values(t.squad),t.ids,t.shape));
    if(effects.every(Boolean)){
      const goals=strengthInput.goals.map((g,i)=>g*effects[i].attack*effects[1-i].conceding);
      strengthInput={...strengthInput,goals,lineup:effects};
    }else if(model.lineupModel?.version===1){
      const dev=teams.map(t=>ratedLineup(Object.values(t.squad),t.ids,t.shape));
      if(dev.every(Number.isFinite)&&dev.some(d=>Math.abs(d)>1e-9)){
        const k=model.lineupModel.k??0,cap=model.lineupModel.cap??.3;
        const goals=strengthInput.goals.map((g,i)=>g*Math.exp(clamp(k*(dev[i]-dev[1-i]),-cap,cap)));
        strengthInput={...strengthInput,goals,lineup:dev.map(d=>({rated:+d.toFixed(3)}))};
      }
      const am=model.availabilityModel;
      if(am?.version===1){
        const miss=teams.map(t=>missingRegulars(Object.values(t.squad),t.ids));
        if(miss.every(Number.isFinite)&&miss.some(m=>m>1e-9)){
          const cap=am.cap??.35,c=am.centre??0;
          const goals=strengthInput.goals.map((g,i)=>g*Math.exp(clamp(am.own*(miss[i]-c)+am.opponent*(miss[1-i]-c),-cap,cap)));
          const lineup=(strengthInput.lineup??[{},{}]).map((x,i)=>({...x,missing:+miss[i].toFixed(3)}));
          strengthInput={...strengthInput,goals,lineup};
        }
      }
    }
  }
  // Match-day variance (model.matchVariance): real matches vary more than one fixed forecast.
  // A shared tempo draw moves both sides' expected goals together (slow, cagey games; open ones)
  // and a form draw moves each side alone; both are mean-preserving lognormals drawn from their
  // own stream, so the action sequence of the match keeps its seed.
  const mv=model.matchVariance;
  if(mv?.version===1&&Array.isArray(strengthInput?.goals)&&strengthInput.goals.length===2){
    const stream={rng:((s.seed^0x85ebca6b)>>>0)||1},normal=()=>Math.sqrt(-2*Math.log(1-random(stream)))*Math.cos(2*Math.PI*random(stream));
    const tempo=mv.tempo??0,form=mv.form??0,zt=normal(),z=[normal(),normal()];
    const vary=[0,1].map(i=>Math.exp(tempo*zt-tempo*tempo/2+form*z[i]-form*form/2));
    strengthInput={...strengthInput,vary,variance:{tempo:+zt.toFixed(3),form:z.map(v=>+v.toFixed(3))}};
  }
  // Clubs nobody set instructions for play to their own style (clubStyle). The forecast
  // already holds what that style does to results, so its simulated goal effect
  // (styleModel.goals, Tools/fit-style-offsets.mjs) is divided back out of the plan.
  const styles=model.instructionEffects?teams.map((t,i)=>(input.instructions?.[i]??drafts?.[i]?.instructions)==null?clubStyle(t,model.styleModel):null):[null,null];
  const sg=model.styleModel?.goals;
  if(sg&&styles.some(Boolean)&&Array.isArray(strengthInput?.goals)&&strengthInput.goals.length===2){
    const effect=(w,st)=>st?Object.keys(w||{}).reduce((a,k)=>a+(w[k]||0)*(st[k]||0),0):0;
    const comp=[0,1].map(i=>Math.exp(-clamp((sg.base||0)+effect(sg.own,styles[i])+effect(sg.opponent,styles[1-i]),-.5,.5)));
    const vary=(strengthInput.vary??[1,1]).map((v,i)=>v*comp[i]);
    strengthInput={...strengthInput,vary,style:styles.map(x=>x&&{...x})};
  }
  // Shape offsets (model.shapeModel.goals, Tools/fit-shape-offsets.mjs). Real sides score and
  // concede about the same whatever their board (Serie A 2017/18 replayed: every common shape
  // within 7% of the forecast), but the simulated boards did not: against a 4-3-3, a 4-2-3-1
  // scored two thirds of its forecast and a 3-4-2-1 two fifths more. Each board's measured log
  // effect on its own goals (own) and on its opponent's (opponent), against a 4-3-3, is divided
  // back out of the plan. A hand-made layout counts as the board it was made from.
  // Fitted over random pairs of boards (half against 4-3-3), not only against 4-3-3.
  const shapeGoals=model.shapeModel?.version===1?model.shapeModel.goals:null;
  if(shapeGoals&&Array.isArray(strengthInput?.goals)&&strengthInput.goals.length===2){
    const off=(t,k)=>Number.isFinite(shapeGoals[t.shape]?.[k])?shapeGoals[t.shape][k]:0;
    // pair: when neither side plays 4-3-3 the offsets, measured with a 4-3-3 opponent, leave games a
    // little high; both sides share one further offset.
    const pair=teams.every(t=>t.shape!=='4-3-3')&&Number.isFinite(model.shapeModel.pair)?model.shapeModel.pair:0;
    const comp=[0,1].map(i=>Math.exp(-clamp(off(teams[i],'own')+off(teams[1-i],'opponent')+pair,-2.3,2.3)));
    if(comp.some(c=>c!==1)){
      const vary=(strengthInput.vary??[1,1]).map((v,i)=>v*comp[i]);
      strengthInput={...strengthInput,vary,shapeOffset:comp.map(c=>+c.toFixed(3))};
    }
    // Frozen with the match, so a board changed during play moves the plan by the change in offsets.
    s.shapeOffsets={goals:JSON.parse(JSON.stringify(shapeGoals)),pair:Number.isFinite(model.shapeModel.pair)?model.shapeModel.pair:0,comp};
  }
  const strength=plan&&strengthPlan(strengthInput,model.strengthResponse);
  if(strength&&strengthInput.lineup)strength.lineup=strengthInput.lineup;
  if(strength&&strengthInput.shapeOffset)strength.shapeOffset=strengthInput.shapeOffset;
  if(s.shapeOffsets&&strength&&model.strengthResponse)Object.assign(s.shapeOffsets,{shotResponse:model.strengthResponse.shotResponse,finishResponse:model.strengthResponse.finishResponse});
  else delete s.shapeOffsets;
  if(strength)s.strengthPlan=strength;
  if(strength&&model.instructionEffects){
    s.instructionVersion=1;s.instructionEffects={...model.instructionEffects};delete s.instructionEffects.calibration;
    teams.forEach((t,i)=>{
      t.instructions=normalizeInstructions(input.instructions?.[i]??drafts?.[i]?.instructions);
      if(styles[i]){t.style=styles[i];t.instructions={...t.instructions,...styles[i]}}
    });
    aiInstructions(s);
  }
  if(model.matchContext?.version===1){
    s.matchContext=freezeMatchContext(model.matchContext,input.teamForm);
    for(const team of teams)for(const p of Object.values(team.squad)){
      Object.assign(p.stats,{headedShots:0,headedGoals:0,shotsAfterCross:0,simXG:0});
    }
  }
  if(model.fitnessVersion===1){
    s.fitnessVersion=1;
    const reference=referenceTime(f,now),date=dateInLeague(reference);
    for(const team of teams)for(const p of Object.values(team.squad)){
      const profile=fitnessProfile(p,reference,Math.min(now,s.verifiedAt),date);
      const ageResponse=1+.012*clamp((profile.ageYears??27)-27,-4,12);
      p.fitness={startLoad:profile.startLoad,sustained:0,burst:0,ageResponse,historyKnown:profile.estimatedReadiness!==null};
    }
  }
  if(plan&&model.shotProfile){
    s.shotProfile={...model.shotProfile};
    for(const team of teams)for(const p of Object.values(team.squad)){
      p.matchStyle=matchStyle({...p,stats:p.pregameStats});
    }
  }
  if(model.traitPriors){
    s.traitVersion=1;
    for(const team of teams)for(const p of Object.values(team.squad)){
      const traits=playingTraits(p.role,p.pregameStats,p.traitReference);
      if(traits.length)p.playingTraits=Object.fromEntries(traits.map(t=>[t.kind,t.strength]));
      // Crossing habit from the same-line percentile when no crosses were counted (current players).
      const ph=model.playTypes?.tactics?.percentileHabit,pc=p.ratings?.profile?.percentiles?.crosses;
      if(ph>0&&p.role!=='GK'&&p.playingTraits?.crossing===undefined&&Number.isFinite(pc))(p.playingTraits??={}).crossing=ph*(pc-50)/50;
      if(p.matchStyle)p.matchStyle.shoot=1+.36*(p.playingTraits?.shotVolume??0);
      Object.assign(p.stats,{dribbleAttempts:0,longPasses:0,crosses:0,keyPasses:0});
    }
    // Position-specific totals for the player pages. Pure bookkeeping: no random draws.
    // Crosses and long balls only exist with the trait model, so these follow it.
    s.defenceStatsVersion=1;
    for(const team of teams)for(const p of Object.values(team.squad))
      Object.assign(p.stats,{clearances:0,aerialWon:0,claims:0,concededOnPitch:0,finalThirdPasses:0});
  }
  // Player abilities inside the team (model.abilityModel, abilityVersion 1). The team
  // ratings already say how strong a club is, so a squad's average ability is moved to
  // the league average for each role and attribute; the abilities then decide which
  // player does what, without counting the club's strength a second time.
  if(model.abilityModel?.version===1&&model.playTypes?.version===1){
    const A=model.abilityModel,norms=model.playTypes.norms||{};s.abilityVersion=1;
    for(const team of teams){
      // basis 'starters': the starting eleven sets the shift (the forecast already prices
      // in who plays), so a thin bench no longer lifts a strong eleven above its rating.
      const ps=Object.values(team.squad),dev={},eng={},xi=new Set(A.basis==='starters'?(team.ids||[]).filter(Boolean):[]);
      for(const p of xi.size?ps.filter(p=>xi.has(p.id)):ps){
        const r=p.ratings;
        if(r?.attrs)for(const [k,v] of Object.entries(r.attrs)){const m=norms[r.group]?.[k];if(Number.isFinite(v)&&Number.isFinite(m)){const d=(dev[k]??={t:0,n:0});d.t+=v-m;d.n++}}
        for(const k of ['pass','finish','keeper','rating','work']){const m=A.skill?.[p.role]?.[k];if(Number.isFinite(m)&&Number.isFinite(p.skill[k])){const e=(eng[p.role+k]??={t:0,n:0});e.t+=p.skill[k]-m;e.n++}}
      }
      const c=clamp(A.centre??1,0,1),ce=clamp(A.centreSkill??A.centre??1,0,1);
      for(const p of ps){
        if(p.ratings?.attrs){const attrs={...p.ratings.attrs};for(const k of Object.keys(attrs)){const d=dev[k];if(d?.n&&norms[p.ratings.group]?.[k]!==undefined)attrs[k]=attrs[k]-c*d.t/d.n}p.ratings={...p.ratings,attrs}}
        for(const k of ['pass','finish','keeper','rating','work']){const e=eng[p.role+k];if(e?.n)p.skill[k]-=ce*e.t/e.n}
      }
    }
  }
  // Pass and shot types (model.playTypes) with the trained process model.
  if(model.playTypes?.version===1&&model.processModel){s.playTypeVersion=1;s.playTypes=model.playTypes}
  if(model.defenceModel?.version===1&&s.playTypeVersion===1&&s.rulesVersion===2){s.defenceVersion=1;s.defence=model.defenceModel}
  if(model.setPieces?.version===1&&s.playTypeVersion===1&&model.processModel?.engine?.cornerWin!==undefined){s.setPieceVersion=1;s.setPieces=model.setPieces}
  if(model.personality?.version===1){
    s.personalityVersion=1;s.personality={...model.personality};
    // Morale before kickoff: recent form, the current run of wins or losses, and the
    // crowd (home lifts, away weighs a little). A club's heritage (model.clubHeritage,
    // its long-run level) steadies its players under pressure. Home and away morale
    // are symmetric, so the forecast's home edge is not counted twice on average.
    const C=s.personality,heritage=model.clubHeritage?.clubs||{};
    teams.forEach((team,i)=>{
      const f=input.teamForm?.[i],form=Number.isInteger(f?.games)&&f.games>0?clamp(((f.attack||0)-(f.defence||0))*2.5,-.35,.35):0;
      const run=Number.isInteger(f?.run)?clamp(f.run,-5,5)/5:0,crowd=s.neutral?0:(i===0?1:-1)*(C.crowdMood??0);
      const base=clamp(form+(C.streakMood??0)*run+crowd,-.6,.6),pedigree=clamp(heritage[team.club]??0,-2,2)*(C.heritageComposure??0);
      team.heritage=heritage[team.club]??0;
      for(const p of Object.values(team.squad)){p.persona=personaOf(p);p.persona.composure+=pedigree;
          // The captain leads: more leadership on the pitch and a steadier head.
          if(p.ratings?.captain){p.persona.leadership+=C.captainLeadership??.6;p.persona.composure+=C.captainComposure??.2}
          p.moodBase=base;p.mood=base}
    });
  }
  if(model.decisionModel?.version===1&&s.decisionVersion>=4){
    s.decisionModel=model.decisionModel;
    if(model.decisionModel.live){
      s.movementModel=model.movementModel;
      // The weights stay with the engine; the match remembers which nets it began with.
      const names=Object.entries(model.playerNets??{}).filter(([kind,file])=>loadNet(kind,file)).map(([kind,file])=>[kind,file.id]);
      if(names.length)s.playerNets=Object.fromEntries(names);
    }
  }
  if(model.positionModel?.version===1){s.positionVersion=1;s.positionModel=model.positionModel;fitPositions(s)}
  const b=pos(52.5,34);const points=teams.flatMap((t,i)=>anchors(s,i,b,0));Object.assign(points.find(p=>p.id===s.owner),b);
  s.motion={begin:0,end:0,from:points,to:points,ballFrom:b,ballTo:b,travel:1,delay:0};
  addEvent(s,'kickoff',s.side,s.owner);return s;
}
function onPitch(s,side){return s.teams[side].ids.filter(Boolean)}
function replacementSlot(team,id){
  if(typeof id!=='string')return -1;
  const active=team.ids.indexOf(id);
  if(active>=0)return active;
  const vacant=team.injuryVacancies?.[id];
  return Number.isInteger(vacant)&&team.ids[vacant]===null?vacant:-1;
}
function validatePairs(s,side,pairs){
  const t=s.teams[side];if(!Array.isArray(pairs)||!pairs.length||pairs.length+t.subs>5)throw Error('subs');
  if(s.phase!=='break'&&t.windows>=3)throw Error('windows');
  const ins=new Set(),outs=new Set(),numbers=new Set(t.ids.filter(id=>id&&!pairs.some(p=>p.out===id)).map(id=>t.squad[id].number));
  for(const pair of pairs){
    const p=t.squad[pair.in],index=replacementSlot(t,pair.out);
    if(index<0||!p||!t.bench.includes(pair.in)||p.appeared||!selectable(p)||ins.has(p.id)||outs.has(pair.out)||numbers.has(p.number)||(index===0)!==(p.role==='GK'))throw Error('subChoice');
    ins.add(p.id);outs.add(pair.out);numbers.add(p.number);
  }
}
function applySubs(s,side,pairs,interval){
  const t=s.teams[side];for(const p of pairs){
    const idx=replacementSlot(t,p.out);if(idx<0)continue;
    const vacant=t.ids[idx]===null;
    t.ids[idx]=p.in;t.squad[p.in].appeared=true;t.squad[p.in].entered=s.play;
    t.squad[p.out].exited??=s.play;t.used.push(p.out);t.subs++;
    if(t.injuryVacancies)delete t.injuryVacancies[p.out];
    if(s.owner===p.out)s.owner=p.in;if(s.assist===p.out)s.assist=null;addEvent(s,'sub',side,p.out,p.in);
    if(s.referee){
      const replacement=marker=>marker.id===p.out?{...marker,id:p.in,number:t.squad[p.in].number}:marker;
      s.motion={...s.motion,from:s.motion.from.map(replacement),to:s.motion.to.map(replacement)};
      if(vacant){
        const marker=anchors(s,side,s.motion.ballTo,s.elapsed).find(m=>m.id===p.in);
        s.motion.from.push({...marker,y:1});s.motion.to.push({...marker,y:1});
      }
    }
  }
  if(!interval)t.windows++;
  fitPositions(s,side);
  if(!s.referee)s.stoppages+=20;
  else if(!interval)delayRestart(s,18+12*(pairs.length-1));
}
// A board changed during play (model.shapeModel, frozen in s.shapeOffsets at kickoff): the plan's
// shot and finishing rates and the dominance edge move by the change in both sides' offsets, as if
// the match had kicked off on the new boards.
function replanShapes(s){
  const so=s.shapeOffsets,sp=s.strengthPlan;
  if(!so||!sp?.shot||!sp?.finish)return;
  const off=(t,k)=>Number.isFinite(so.goals[t.shape]?.[k])?so.goals[t.shape][k]:0;
  const pair=s.teams.every(t=>t.shape!=='4-3-3')?so.pair:0;
  const comp=[0,1].map(i=>Math.exp(-clamp(off(s.teams[i],'own')+off(s.teams[1-i],'opponent')+pair,-2.3,2.3)));
  const step=comp.map((c,i)=>c/so.comp[i]);
  if(step.every(x=>Math.abs(x-1)<1e-12))return;
  sp.shot=sp.shot.map((v,i)=>v*step[i]**so.shotResponse);
  sp.finish=sp.finish.map((v,i)=>v*step[i]**so.finishResponse);
  if(sp.edge)sp.edge=sp.edge.map((e,i)=>clamp(e+Math.log(step[i]/step[1-i]),-2.5,2.5));
  sp.shapeOffset=comp.map(c=>+c.toFixed(3));so.comp=comp;
}
function tactics(s,side,kind,value,now=s.start+s.elapsed){
  if(!['playing','break'].includes(s.phase)||![0,1].includes(side)||s.controlled!==side)throw Error('control');const t=s.teams[side];
  if(kind==='shape'&&Object.hasOwn(formations,value)){
    if(s.rulesVersion===2){
      const ids=t.ids.slice();
      for(const [id,index] of Object.entries(t.injuryVacancies||{}))ids[index]=id;
      t.ids=reshape(t.shape,value,ids,Object.values(t.squad),t.layout);
      for(const id of Object.keys(t.injuryVacancies||{})){
        const index=t.ids.indexOf(id);t.injuryVacancies[id]=index;t.ids[index]=null;
      }
    }
    t.shape=value;delete t.layout;fitPositions(s,side);replanShapes(s);return;
  }
  if(kind==='lineup'){
    // The manager moves players between slots (and may change the shape) without a substitution.
    // The value lists all eleven slots; an injury vacancy is written as the injured player's id,
    // as the formation editor sees it, and stays vacant at its new slot.
    // value.layout places the slots by hand (null returns to the plain shape); without it a
    // hand-placed board is kept unless the shape changes.
    const shape=value?.shape??t.shape,next=value?.ids;
    if(!Object.hasOwn(formations,shape)||!Array.isArray(next)||next.length!==11)throw Error('formation');
    const layout=value&&Object.hasOwn(value,'layout')?value.layout&&normalizeLayout(value.layout):shape===t.shape?t.layout:null;
    const ids=t.ids.slice(),vacancies=t.injuryVacancies||{},vacant=[];
    for(const [id,index] of Object.entries(vacancies))if(ids[index]===null){ids[index]=id;vacant.push(id)}
    const key=list=>list.map(id=>id??'').sort().join('|');
    if(next.some(id=>id!==null&&typeof id!=='string')||new Set(next.filter(Boolean)).size!==next.filter(Boolean).length||
       key(next)!==key(ids)||next[0]!==ids[0])throw Error('formation');
    t.shape=shape;t.ids=next.slice();
    if(layout)t.layout=layout;else delete t.layout;
    for(const id of vacant){const index=t.ids.indexOf(id);vacancies[id]=index;t.ids[index]=null}
    fitPositions(s,side);replanShapes(s);return;
  }
  if(kind==='instructions'){
    if(s.instructionVersion!==1)throw Error('control');
    normalizeInstructions(value);
    const next={...(t.instructions||neutralInstructions())};
    for(const k of instructionKeys)if(Object.hasOwn(value,k))next[k]=value[k];
    t.instructions=next;return;
  }
  if(kind!=='sub')throw Error('control');validatePairs(s,side,value);
  if(s.rulesVersion===2&&s.pending[side]&&s.phase!=='break')throw Error('windows');
  if(s.phase==='break'){
    applySubs(s,side,value,true);s.pending[side]=null;
    if(s.replayPitch)recordPitch(s,Math.max(s.elapsed,Math.floor(now-s.start)),s.next,true);
  }else s.pending[side]=value;
}
function stoppage(s){
  for(let i=0;i<2;i++){const t=s.teams[i];let pairs=s.pending[i];
    if(!pairs&&(s.controlled!==i||s.autoManage)&&s.incidents?.subSide!==i&&t.autoStep<3&&s.play>=[3500,4100,4750][t.autoStep]){
      t.autoStep++;
      const priority=id=>{
        const p=t.squad[id];
        if(s.rulesVersion!==2)return p.played;
        const role=s.score[i]<s.score[1-i]?'FW':'MF';
        return p.played*(1.14-.28*p.skill.work)+p.stats.yellow*620+(p.role===role?240:0)+(p.fitness?2200*fitnessLoss(p):0);
      };
      const out=t.ids.slice(1).filter(Boolean).sort((a,b)=>priority(b)-priority(a));
      const group=[];
      const margin=s.score[i]-s.score[1-i];
      const doubleChange=t.autoStep===2||(t.autoStep===1&&margin<0)||(t.autoStep===3&&Math.abs(margin)<=1);
      const targetCount=s.rulesVersion===2&&doubleChange?2:1;
      for(const id of out){
        const choices=t.bench.map(k=>t.squad[k]).filter(p=>selectable(p)&&!p.appeared&&!group.some(pair=>pair.in===p.id)&&p.role===t.squad[id].role&&!t.ids.some(x=>x&&t.squad[x].number===p.number));
        if(s.rulesVersion===2){
          const compareLoad=choices.every(p=>p.fitness?.historyKnown);
          choices.sort((a,b)=>b.skill.rating-a.skill.rating+
            (compareLoad ? .24*(fitnessLoss(a)-fitnessLoss(b)) : 0)||b.skill.work-a.skill.work);
        }
        if(choices.length)group.push({out:id,in:choices[0].id});
        if(group.length>=Math.min(5-t.subs,targetCount))break;
      }
      if(group.length)pairs=group;
    }
    if(pairs){try{validatePairs(s,i,pairs);applySubs(s,i,pairs,s.phase==='break')}catch{}s.pending[i]=null}
  }
  if(s.incidents)delete s.incidents.subSide;
}
function setMotion(s,points,ball,start,end,travel=1,sourceID=null){
  const old=s.motion;const prev=new Map(old.to.map(p=>[p.id,p]));
  const from=points.map(p=>prev.get(p.id)||p), dt=Math.max(1,end-start);
  const to=points.map((p,i)=>{
    const a=from[i],player=s.teams[p.side].squad[p.id];
    const vmax=(5.6+player.skill.work*2.4)*movementFactor(player,33000,.8,.28);
    const reach=Math.min(1,vmax*dt/Math.max(.01,dist(a,p)));
    const x=a.x+(p.x-a.x)*reach,y=a.y+(p.y-a.y)*reach;return {...p,x,y,vx:(x-a.x)/dt,vy:(y-a.y)/dt};
  });
  const receiver=s.restart?null:to.find(p=>p.id===s.owner);
  s.motion={begin:start,end,from,to,ballFrom:old.ballTo,ballTo:receiver?pos(receiver.x,receiver.y):ball,travel:clamp(travel,.4,dt),delay:Math.max(0,(dt-travel)*.45),sourceID,receiverID:receiver?.id??null};
}
// The live pitch and the replay draw their own movement (s.replayPitch.view). The engine keeps
// s.motion for every decision, so nothing here can change a result, and calibration runs (no
// replayPitch) skip it. The ball, its carrier, the receiver and the keepers follow the engine;
// everyone else runs by model.movementModel, learned from real tracking data
// (Tools/fit-movement.py): second by second, a player's next velocity follows from his slot, the
// ball, how long his side has had it, his own speed, the nearest opponent and team-mate and the
// offside line. What the model cannot explain in real players is drawn as individual variation.
const movementGroup=slot=>{
  const w=Math.abs(slot.y-34)/34;
  return slot.role==='DF'?w>.5?'FB':'CB':slot.role==='MF'?w>.45?'WM':'CM':w>.3?'WF':'ST';
};
// A player's next velocity by the learned weights: man and mate are the nearest opponent and
// team-mate (offset and distance), everything seen in his own direction of play.
function movementStep(row,slot,q,bx,by,ball,fresh,man,mate,line){
  const w=(slot.y-34)/34,X=row.x,Y=row.y,qx=(q.x-slot.x)/10,qy=(q.y-slot.y)/10,ex=ball.x-q.x,ey=ball.y-q.y;
  const draw=Math.exp(-Math.sqrt(ex*ex+ey*ey)/8)/5,gap=line-q.x,pm=Math.exp(-man.d/6)/3,pt=Math.exp(-mate.d/6)/3;
  return {
    vx:X[0]+X[1]*bx+X[2]*bx*bx+X[3]*bx*bx*bx+X[4]*by*by+X[5]*w*by+X[6]*w*by*bx+X[7]*w*w+X[8]*qx+X[9]*q.vx+X[10]*fresh+X[11]*fresh*bx
      +X[12]*draw*ex+X[13]*man.x*pm+X[14]*man.d*pm+X[15]*mate.x*pt+X[16]*clamp(gap,0,15)/15+X[17]*clamp(-gap,0,8)/8,
    vy:Y[0]*w+Y[1]*by+Y[2]*w*bx+Y[3]*by*bx+Y[4]*w*by*by+Y[5]*by*by*by+Y[6]*w*bx*bx+Y[7]*by*bx*bx+Y[8]*qy+Y[9]*q.vy+Y[10]*fresh*w+Y[11]*fresh*by
      +Y[12]*draw*ey+Y[13]*man.y*pm+Y[14]*mate.y*pt,
  };
}
function pitchMotion(s){
  const track=s.replayPitch,m=s.motion,M=model?.movementModel;
  // The learned decisions already play on these positions: what is drawn is what was decided on.
  if(s.decisionModel?.live||!track||M?.version!==1)return m;
  const last=track.view;
  if(last&&last.begin===m.begin&&last.end===m.end&&last.to.length===m.to.length&&
    last.to.every((p,i)=>p.id===m.to[i].id&&p.keeper===m.to[i].keeper))return last;
  const dt=m.end-m.begin,marker=(p,q)=>({id:p.id,side:p.side,number:p.number,keeper:p.keeper,x:q.x,y:q.y});
  const ball={ballFrom:m.ballFrom,ballTo:m.ballTo,travel:m.travel,delay:m.delay,sourceID:m.sourceID??null,receiverID:m.receiverID??null};
  // Kick-offs place everyone afresh. state: velocity and variation per player, possession side and age.
  if(!last||dt<=0)return track.view={begin:m.begin,end:m.end,from:m.from.map(p=>marker(p,p)),to:m.to.map(p=>marker(p,p)),...ball,state:{side:s.side,since:0,run:{}}};
  // A substitution inside a movement rebuilds it from the same starting points.
  const again=last.begin===m.begin,memory=again?last.origin??last.state:last.state;
  const before=new Map((again?last.from:last.to).map(p=>[p.id,p]));
  const from=m.from.map(p=>marker(p,p.keeper?p:before.get(p.id)||p));
  if(m.from===m.to)return track.view={begin:m.begin,end:m.end,from,to:from,...ball,state:{...memory,run:{}},origin:memory};
  const {to,state}=rollMotion(s,m,from,memory,M);
  return track.view={begin:m.begin,end:m.end,from,to:to.map(p=>marker(p,p)),...ball,state,origin:memory};
}
// Trained networks that came with a policy (policy level 11, run by Film/net.js): `movement` says where
// everybody goes next, `choice` whom the man on the ball looks for and whether he shoots or takes his man
// on. A match keeps the names of the nets it began with; if one is no longer there, or gives a number that
// cannot be used, the linear models it stands in for carry on. Nothing here calls random(s).
const nets=new Map();
const netRows={movement:22,choice:22},netOutputs={movement:'move',choice:'pass'};
function loadNet(kind,file){
  if(!g.Net||!file||typeof file.id!=='string'||!file.id||file.id.length>40)return null;
  const known=nets.get(file.id);if(known)return known.kind===kind?known:null;
  try{
    const sight=file.sight,use=file.use??{},catalogue=kind==='movement'?movementSight:choiceSight;
    if(!Array.isArray(sight)||!sight.length||sight.length>120||!sight.every(k=>Object.hasOwn(catalogue,k))||file.inputs?.player!==sight.length)return null;
    if(!Object.keys(file.inputs).every(k=>k==='player'||k==='near'&&file.inputs.near===6))return null;
    if(!Object.values(use).every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=5))return null;
    const net=g.Net.compile(file,200000),n=netRows[kind],probe=k=>{const x=g.Net.value(k==='near'?n*n:n,file.inputs[k]);x.a.forEach((_,i)=>{x.a[i]=Math.sin(i*1.7)});return x};
    const out=net.run(Object.fromEntries(Object.keys(file.inputs).map(k=>[k,probe(k)]))),main=out[netOutputs[kind]];
    if(!g.Net.sound(out)||main?.n!==n||!(kind==='movement'?main.d===2||main.d===4:main.d===1)||kind==='choice'&&(out.act?.n!==1||out.act.d!==2))return null;
    const made={kind,id:file.id,run:net.run,sight:sight.map(k=>catalogue[k]),near:!!file.inputs.near,use};nets.set(file.id,made);return made;
  }catch{return null}
}
// Nets of an earlier policy, for the matches that began with them.
function remember(policy){for(const [kind,file] of Object.entries(policy?.nets??{}))if(Object.hasOwn(netRows,kind))loadNet(kind,file)}
function playerNet(s,kind){const id=s.playerNets?.[kind];return id?nets.get(id)??null:null}
const netSeen=(net,list,c)=>{const x=g.Net.value(list.length,net.sight.length);list.forEach((p,i)=>net.sight.forEach((f,j)=>{x.a[i*net.sight.length+j]=f(p,c)}));return x};
// How every two of them stand to each other, seen by the first in his own direction of play.
function netNear(list){
  const n=list.length,x=g.Net.value(n*n,6);
  for(let i=0;i<n;i++)for(let j=0;j<n;j++){
    const a=list[i],b=list[j],same=a.side===b.side,q=same?b.at:{x:105-b.at.x,y:68-b.at.y,vx:-b.at.vx,vy:-b.at.vy},dx=q.x-a.at.x,dy=q.y-a.at.y,o=(i*n+j)*6;
    x.a[o]=dx/10;x.a[o+1]=dy/10;x.a[o+2]=Math.exp(-Math.sqrt(dx*dx+dy*dy)/5);x.a[o+3]=(q.vx-a.at.vx)/5;x.a[o+4]=(q.vy-a.at.vy)/5;x.a[o+5]=same?1:0;
  }
  return x;
}
// What a player can see, by name; a net lists the names it reads. Lengths in tens of metres, speeds in fives
// of metres a second, always in the player's own direction of play.
const neighbour=(list,k,f)=>(p,c)=>{const n=p[list][k];return n?f(n,p):list==='men'||list==='mates'?f({x:p.at.x+40,y:p.at.y,vx:0,vy:0,d:40},p):0};
const beside=Object.fromEntries([['man','men'],['mate','mates']].flatMap(([name,list])=>[0,1,2].flatMap(k=>[
  [name+(k+1)+'X',neighbour(list,k,(n,p)=>(n.x-p.at.x)/10)],[name+(k+1)+'Y',neighbour(list,k,(n,p)=>(n.y-p.at.y)/10)],[name+(k+1)+'D',neighbour(list,k,n=>Math.exp(-n.d/6))],
  [name+(k+1)+'VX',neighbour(list,k,n=>n.vx/5)],[name+(k+1)+'VY',neighbour(list,k,n=>n.vy/5)]])));
const personal={
  x:p=>(p.at.x-52.5)/52.5,y:p=>(p.at.y-34)/34,vx:p=>p.at.vx/5,vy:p=>p.at.vy/5,
  GK:p=>p.keeper?1:0,...Object.fromEntries(['CB','FB','CM','WM','ST','WF'].map(k=>[k,p=>!p.keeper&&p.group===k?1:0])),
  ...Object.fromEntries(['passing','finishing','dribbling','crossing','pace','technique','positioning','tackling','interceptions','heading','longShots'].map(k=>[k,p=>p.man?skillZ(p.man,k):0])),
  work:p=>p.man?(p.man.skill.work-.7)*3:0,tired:p=>p.man?1-movementFactor(p.man,33000,.8,.28):0,
  mentality:(p,c)=>c.orders[p.side].mentality,pressing:(p,c)=>c.orders[p.side].pressing,tempo:(p,c)=>c.orders[p.side].tempo,width:(p,c)=>c.orders[p.side].width,
  theirMentality:(p,c)=>c.orders[1-p.side].mentality,theirPressing:(p,c)=>c.orders[1-p.side].pressing,theirTempo:(p,c)=>c.orders[1-p.side].tempo,theirWidth:(p,c)=>c.orders[1-p.side].width,
  lead:(p,c)=>clamp(c.score[p.side]-c.score[1-p.side],-2,2)/2,minute:(p,c)=>c.minute/90,...beside,
};
const movementSight={...personal,
  slotX:p=>(p.slot.x-p.at.x)/10,slotY:p=>(p.slot.y-p.at.y)/10,homeX:p=>(p.slot.x-52.5)/52.5,homeY:p=>(p.slot.y-34)/34,
  ballX:(p,c)=>(c.balls[p.side].x-52.5)/52.5,ballY:(p,c)=>(c.balls[p.side].y-34)/34,toBallX:(p,c)=>(c.balls[p.side].x-p.at.x)/10,toBallY:(p,c)=>(c.balls[p.side].y-p.at.y)/10,
  ballNear:(p,c)=>Math.exp(-Math.hypot(c.balls[p.side].x-p.at.x,c.balls[p.side].y-p.at.y)/8),ballVX:(p,c)=>c.speed[p.side].x/10,ballVY:(p,c)=>c.speed[p.side].y/10,
  landX:(p,c)=>(c.land[p.side].x-p.at.x)/10,landY:(p,c)=>(c.land[p.side].y-p.at.y)/10,landIn:(p,c)=>c.left/3,
  attack:(p,c)=>p.side===c.side?1:0,fresh:(p,c)=>Math.exp(-c.since/4),settled:(p,c)=>Math.exp(-c.since/20),
  line:(p,c)=>clamp(c.line[p.side]-p.at.x,-15,30)/10,rank:p=>1/(1+p.rank),carrier:p=>p.led&&!p.keeper?1:0,passer:p=>p.passer?1:0,driftX:p=>p.ex,driftY:p=>p.ey,
};
const orders=s=>[0,1].map(side=>({mentality:0,pressing:0,tempo:0,width:0,...(s.instructionVersion===1?s.teams[side].instructions:null)}));
function sortNear(list){
  for(const p of list){p.men=[];p.mates=[]}
  for(const p of list)for(const o of list)if(o!==p&&!o.keeper){
    const same=p.side===o.side,q=same?o.at:{x:105-o.at.x,y:68-o.at.y,vx:-o.at.vx,vy:-o.at.vy},into=same?p.mates:p.men;
    const dx=q.x-p.at.x,dy=q.y-p.at.y,d=Math.sqrt(dx*dx+dy*dy);if(into.length===3&&d>=into[2].d)continue;
    // The three nearest, in order.
    let i=into.length<3?into.length:2;for(;i>0&&into[i-1].d>d;i--)into[i]=into[i-1];
    into[i]={x:q.x,y:q.y,vx:q.vx,vy:q.vy,d};
  }
}
const minuteOf=s=>(s.half===1?0:45)+s.inHalf/60;
function learnedMoves(s,net,players,{balls,line,side,since,lands,second,m,mirrors}){
  const flying=second>m.delay&&second<=lands,v={x:flying?(m.ballTo.x-m.ballFrom.x)/m.travel:0,y:flying?(m.ballTo.y-m.ballFrom.y)/m.travel:0};
  sortNear(players);
  for(const p of players){p.man??=s.teams[p.side].squad[p.id];p.group??=movementGroup(p.slot)}
  for(const own of [0,1]){const b=balls[own];players.filter(p=>p.side===own&&!p.keeper).map(p=>[(p.at.x-b.x)**2+(p.at.y-b.y)**2,p]).sort((a,b)=>a[0]-b[0]).forEach(([,p],i)=>{p.rank=i})}
  for(const p of players)p.rank??=11;
  const c={balls,line,side,since,left:Math.max(0,lands-second),land:mirrors.map(k=>flip(m.ballTo,k)),speed:mirrors.map(k=>k?{x:-v.x,y:-v.y}:v),orders:orders(s),score:s.score,minute:minuteOf(s)};
  try{
    const out=net.run({player:netSeen(net,players,c),...(net.near?{near:netNear(players)}:{})}),y=out.move;if(!g.Net.sound(out))return null;
    const k=net.use.weight??1,limit=v=>clamp(v,-9,9);
    return {added:!!net.use.linear||k!==1,of:(i,row)=>{const o=i*y.d,vx=y.a[o]*k+(net.use.linear?row.vx:row?(1-k)*row.vx:0),vy=y.a[o+1]*k+(net.use.linear?row.vy:row?(1-k)*row.vy:0);
      return {vx:limit(vx),vy:limit(vy),sd:y.d===4?[clamp(y.a[o+2],0,2),clamp(y.a[o+3],0,2)]:undefined}}};
  }catch{return null}
}
const choiceSight={...personal,
  dX:(p,c)=>(p.seen.x-c.ball.x)/10,dY:(p,c)=>(p.seen.y-c.ball.y)/10,d:(p,c)=>p.d/10,near:(p,c)=>Math.exp(-p.d/5),seenX:p=>(p.seen.x-52.5)/52.5,seenY:p=>(p.seen.y-34)/34,wide:p=>Math.abs(p.seen.y-34)/34,seenVX:p=>p.seen.vx/5,seenVY:p=>p.seen.vy/5,
  holder:p=>p.role===0?1:0,mate:p=>p.role===1?1:0,man:p=>p.role===2?1:0,
  room:p=>Math.min(p.men[0]?.d??15,15)/5,lane:p=>Math.min(p.lane,5)/2,laneNear:p=>Math.exp(-p.lane/.5),beyond:p=>p.beyond?1:0,line:(p,c)=>clamp(c.line-p.seen.x,-15,30)/10,
  goal:p=>Math.hypot(105-p.seen.x,34-p.seen.y)/20,chance:p=>Math.log(p.chance/.12),box:p=>p.seen.x>=88.5&&Math.abs(p.seen.y-34)<=20.16?1:0,threat:p=>p.threat*10,
  pressure:(p,c)=>Math.exp(-c.gap/3),counter:(p,c)=>c.counter?1:0,passes:(p,c)=>Math.min(c.passes,10)/10,held:(p,c)=>clamp(c.held/30,0,1),
  ...Object.fromEntries(['loose','long','carry','cross'].map(k=>['from'+k,(p,c)=>c.origin===k?1:0])),
};
// The man on the ball and everybody he can see, in his direction of play.
function learnedChoice(s,net,{side,dir,ball,holder,mates,opponents,places,line,gap,counter,origin,fit}){
  const now=new Map(places.map(p=>[p.id,p])),run=s.movement?.run??{},other=1-side,o=flip(ball,dir);
  const token=(id,own,role)=>{
    const q=now.get(id),at=flip(q,own===side?dir:1-dir),v=run[id]??[0,0],man=s.teams[own].squad[id],seen=flip(q,dir),turn=own===side?1:-1;
    return {id,side:own,role,man,keeper:s.teams[own].ids[0]===id,group:q.group,at:{x:at.x,y:at.y,vx:v[0],vy:v[1]},seen:{x:seen.x,y:seen.y,vx:v[0]*turn,vy:v[1]*turn}};
  };
  try{
    const list=[token(holder.id,side,0),...mates.filter(id=>now.has(id)).map(id=>token(id,side,1)),...opponents.filter(p=>now.has(p.id)).map(p=>token(p.id,other,2))];
    for(const own of [0,1]){const at=new Map(teamSlots(s.teams[own]).map((slot,i)=>[s.teams[own].ids[i],movementGroup(slot)]));for(const p of list)if(p.side===own)p.group=at.get(p.id)??'CM'}
    sortNear(list);const men=list.filter(p=>p.role===2);
    for(const p of list){
      p.d=Math.hypot(p.seen.x-o.x,p.seen.y-o.y);p.chance=clamp(xG(p.seen,0,false,fit),.002,.95);p.threat=xT(p.seen,0,fit);p.beyond=p.role===1&&p.seen.x>line;p.lane=5;
      if(p.role===1&&p.d>1){const ux=(p.seen.x-o.x)/p.d,uy=(p.seen.y-o.y)/p.d;for(const e of men){const rx=e.seen.x-o.x,ry=e.seen.y-o.y,t=clamp(rx*ux+ry*uy,0,p.d);if(t>1)p.lane=Math.min(p.lane,Math.hypot(rx-t*ux,ry-t*uy)/(1+.25*t))}}
    }
    const c={ball:o,line,gap,counter,origin,passes:s.possessionCount?.n??0,held:s.play-(s.possession?.time??s.play),orders:orders(s),score:s.score,minute:minuteOf(s)};
    const out=net.run({player:netSeen(net,list,c),...(net.near?{near:netNear(list)}:{})});if(!g.Net.sound(out))return null;
    return {use:net.use,pass:new Map(list.map((p,i)=>[p.id,clamp(out.pass.a[i],-12,12)])),shot:clamp(out.act.a[0],-12,12),carry:clamp(out.act.a[1],-4,4)};
  }catch{return null}
}
// The nearest opponent and team-mate of everybody but the keepers: offset in his own direction of play, and
// distance. Runs for every second of a match, so it works on plain lists.
function nearestOf(players){
  const n=players.length,xs=[],ys=[],who=[[],[]],man=[],mate=[];
  for(let i=0;i<n;i++){
    const p=players[i];xs.push(p.at.x);ys.push(p.at.y);if(!p.keeper)who[p.side].push(i);
    man.push({x:0,y:0,d:0});mate.push({x:0,y:0,d:0});
  }
  const best=new Array(n).fill(Infinity),at=new Array(n).fill(-1);
  for(const own of who)for(let k=1;k<own.length;k++){
    const i=own[k],x=xs[i],y=ys[i];let near=best[i],found=at[i];
    for(let l=0;l<k;l++){
      const j=own[l],dx=xs[j]-x,dy=ys[j]-y,d=dx*dx+dy*dy;
      if(d<near){near=d;found=j}
      if(d<best[j]){best[j]=d;at[j]=i}
    }
    best[i]=near;at[i]=found;
  }
  for(let i=0;i<n;i++){const j=at[i];if(j>=0){const m=mate[i];m.x=xs[j]-xs[i];m.y=ys[j]-ys[i];m.d=Math.sqrt(best[i]);best[i]=Infinity;at[i]=-1}}
  // Opponents: the later of the two in the list is the one the offset is taken from, as rounding depends on it.
  const dxs=new Array(n).fill(0),dys=new Array(n).fill(0),[home,away]=who;
  for(let k=0;k<away.length;k++){
    const i=away[k],x=xs[i],y=ys[i];let near=best[i],nx=0,ny=0;
    for(let l=0;l<home.length;l++){
      const j=home[l],dx=i>j?105-xs[j]-x:105-x-xs[j],dy=i>j?68-ys[j]-y:68-y-ys[j],d=dx*dx+dy*dy;
      if(d<near){near=d;nx=dx;ny=dy}
      if(d<best[j]){best[j]=d;dxs[j]=dx;dys[j]=dy}
    }
    best[i]=near;dxs[i]=nx;dys[i]=ny;
  }
  for(let i=0;i<n;i++)if(best[i]!==Infinity){const m=man[i];m.x=dxs[i];m.y=dys[i];m.d=Math.sqrt(best[i])}
  return [man,mate];
}
// Every player's learned movement over one engine movement, second by second. The ball's path, the
// passer, the receiver and the keepers are given by m; everybody else reads the game for himself.
function rollMotion(s,m,from,memory,M){
  const dt=m.end-m.begin;
  const mirrors=[0,1].map(side=>(s.half===2?1:0)^side);
  const slotOf=s.teams.map(team=>new Map(teamSlots(team).map((slot,i)=>[team.ids[i],slot])));
  const lands=m.delay+m.travel,to=new Map(m.to.map(p=>[p.id,p]));
  const sideOf=id=>to.get(id)?.side,ends=sideOf(m.receiverID)??s.side,starts=sideOf(m.sourceID)??ends;
  const players=from.map(p=>{
    const mirror=mirrors[p.side],q=flip(p,mirror),run=memory.run[p.id]||[0,0,0,0],index=p.side*20+s.teams[p.side].ids.indexOf(p.id)+1;
    return {id:p.id,side:p.side,keeper:p.keeper,index,slot:slotOf[p.side].get(p.id)||{role:'MF',x:52.5,y:34},
      at:{x:q.x,y:q.y,vx:run[0],vy:run[1]},ex:run[2],ey:run[3],goal:flip(to.get(p.id),mirror),
      led:p.keeper||p.id===m.receiverID||(!m.receiverID&&p.id===s.owner),passer:p.id===m.sourceID&&p.id!==m.receiverID};
  });
  // A take-on: the beaten defender comes across to the ball and is left behind it.
  const event=s.events.at(-1),beaten=event?.kind==='carry'&&event.b&&m.sourceID===event.a&&m.receiverID===event.a?players.find(p=>p.id===event.b):null;
  if(beaten&&!beaten.keeper){
    const mirror=mirrors[beaten.side],a=flip(m.ballFrom,mirror),b=flip(m.ballTo,mirror),side=beaten.at.y>=a.y+(b.y-a.y)*.5?1:-1;
    beaten.led=true;beaten.goal=pos(a.x+(b.x-a.x)*.5,a.y+(b.y-a.y)*.5+side*2.6);
  }
  // Repeatable variation: the same match always draws the same runs.
  const seed=Math.imul((s.seed>>>0)^0x9e3779b9,0x85ebca6b);
  const uniform=(index,second,k)=>{
    let h=seed^Math.imul(index,0x27d4eb2d)^Math.imul(second,0x165667b1)^Math.imul(k+1,0x9e3779b1);
    h=Math.imul(h^h>>>15,0x85ebca6b);h=Math.imul(h^h>>>13,0xc2b2ae35);return ((h^h>>>16)>>>0)/4294967296;
  };
  const normals=(index,second)=>{
    const size=Math.sqrt(-2*Math.log(1-uniform(index,second,0))),turn=2*Math.PI*uniform(index,second,1);
    return [size*Math.cos(turn),size*Math.sin(turn)];
  };
  const N=M.variation,own=Math.sqrt(1-N.shared),all=Math.sqrt(N.shared),blend=Math.sqrt(1-N.persist**2);
  const rows=[0,1].map(attacking=>players.map(p=>M[attacking?'attack':'defence'][movementGroup(p.slot)]));
  const learned=playerNet(s,'movement'),T=M.tune??{},cap=T.cap??8;
  let side=memory.side,since=memory.since;
  for(let second=1;second<=dt;second++){
    const part=clamp((second-m.delay)/m.travel,0,1),spot={x:m.ballFrom.x+(m.ballTo.x-m.ballFrom.x)*part,y:m.ballFrom.y+(m.ballTo.y-m.ballFrom.y)*part};
    const holding=second>=lands?ends:starts;
    if(holding===side)since++;else{side=holding;since=0}
    // The nearest opponent and team-mate of everybody, and each side's offside line.
    const line=[0,0];
    for(const attack of [0,1]){
      let first=0,second=0;
      for(const o of players)if(o.side!==attack){const x=105-o.at.x;if(x>first){second=first;first=x}else if(x>second)second=x}
      line[attack]=Math.max(52.5,flip(spot,mirrors[attack]).x,second);
    }
    const [man,mate]=nearestOf(players);
    const balls=mirrors.map(mirror=>flip(spot,mirror)),fresh=Math.exp(-since/4),clock=m.begin+second,waves=[normals(900,clock),normals(901,clock)];
    let presser=null;
    if(M.space?.press){let nearest=16;for(const p of players)if(p.side!==side&&!p.keeper&&!p.led){const b=balls[p.side],d=Math.sqrt((b.x-p.at.x)**2+(b.y-p.at.y)**2);if(d<nearest){nearest=d;presser=p}}}
    const moves=learned?learnedMoves(s,learned,players,{balls,line,side,since,lands,second,m,mirrors}):null;
    const next=players.map((p,i)=>{
      const q=p.at,mirror=mirrors[p.side];
      if(p.led){
        // The receiver meets the ball where it lands; a keeper moves with the engine.
        const left=Math.max(1,(p.keeper||p===beaten||m.sourceID===p.id?dt:Math.min(dt,Math.max(1,Math.ceil(lands))))-second+1);
        const dx=p.goal.x-q.x,dy=p.goal.y-q.y,way=Math.sqrt(dx*dx+dy*dy),step=Math.min(1/left,8.8/Math.max(.01,way));
        return {x:q.x+dx*step,y:q.y+dy*step,vx:dx*step,vy:dy*step};
      }
      if(p.passer&&second<=m.delay)return {...q,vx:0,vy:0};
      const near=balls[p.side],row=rows[p.side===side?1:0][i],limit=line[p.side];
      const own1=moves&&!moves.added?null:movementStep(row,p.slot,q,(near.x-52.5)/52.5,(near.y-34)/34,near,fresh,man[i],mate[i],limit);
      const v=moves?moves.of(i,own1):own1,sd=v.sd??row.sd;
      const noise=normals(p.index,clock);
      p.ex=N.persist*p.ex+blend*(own*noise[0]+all*waves[p.side][0]);
      p.ey=N.persist*p.ey+blend*(own*noise[1]+all*waves[p.side][1]);
      let vx=v.vx+p.ex*sd[0]*N.scale,vy=v.vy+p.ey*sd[1]*N.scale;
      // With the ball a side spreads: nobody crowds the man on the ball or a team-mate, and the
      // wide men hold their width (movementModel.space, fitted to the distances in tracking data).
      if(M.space&&p.side===side){
        const G=M.space,bx=q.x-near.x,by=q.y-near.y,b=Math.sqrt(bx*bx+by*by)||.01,crowd=G.ball*Math.max(0,1-b/G.reach),mx=mate[i].x,my=mate[i].y,d=mate[i].d||.01,close=G.mate*Math.max(0,1-d/G.reach);
        vx+=(bx/b)*crowd-(mx/d)*close;vy+=(by/b)*crowd-(my/d)*close+G.wide*(p.slot.y-34)/34;
      }
      // Without it the nearest man closes the ball down goal-side, the harder the nearer his own goal.
      if(p===presser){
        const G=M.space,bx=near.x-1.6-q.x,by=near.y-q.y,b=Math.sqrt(bx*bx+by*by)||.01,go=G.press*Math.min(1,b/5)*clamp(1.15-near.x/75,.15,1);
        vx+=bx/b*go;vy+=by/b*go;
      }
      const pace=Math.min(1,cap/Math.max(.01,Math.sqrt(vx*vx+vy*vy)));vx*=pace;vy*=pace;
      // Beyond the last defender he turns back; nobody waits there.
      if(q.x+vx>limit)vx=Math.max(limit-q.x-.3,-3);
      const at={x:clamp(q.x+vx,2.5,102.5),y:clamp(q.y+vy,1.5,66.5)};
      return {...at,vx:at.x-q.x,vy:at.y-q.y};
    });
    players.forEach((p,i)=>{p.at=next[i]});
  }
  // Shirts keep apart enough to be read.
  const mates=T.mates??4.5,men=T.men??2.2;
  for(let pass=0;pass<3;pass++)for(let i=0;i<players.length;i++)for(let j=0;j<i;j++){
    const a=players[i],b=players[j],same=a.side===b.side,room=same?mates:men,dx=a.at.x-(same?b.at.x:105-b.at.x);
    // Most pairs are far apart: no need to work out more about them.
    if(dx>=room||dx<=-room||a.led&&b.led)continue;
    const dy=a.at.y-(same?b.at.y:68-b.at.y),d=Math.sqrt(dx*dx+dy*dy);
    if(d>=room)continue;
    const push=(room-d)/(a.led||b.led?1:2),ux=d>.01?dx/d:0,uy=d>.01?dy/d:1,sign=same?-1:1;
    if(!a.led){a.at.x+=ux*push;a.at.y+=uy*push}
    if(!b.led){b.at.x+=sign*ux*push;b.at.y+=sign*uy*push}
  }
  const round=v=>Math.round(v*100)/100,run={};
  const drawn=players.map((p,i)=>{
    if(!p.keeper)run[p.id]=[round(p.at.vx),round(p.at.vy),round(p.ex),round(p.ey)];
    // The pace he really ran at: fitness and passing lanes are read from it.
    const at=flip(pos(p.at.x,p.at.y),mirrors[p.side]),start=from[i],time=Math.max(1,dt);
    return {...m.to[i],...at,vx:(at.x-start.x)/time,vy:(at.y-start.y)/time};
  });
  return {to:drawn,state:{side,since,run}};
}
// Where everyone is heading when a decision is made on live positions: his last speed carried on.
// Keepers hold the position the block gives them.
function headings(s,ball,elapsed){
  const lead=s.movementModel?.tune?.lead??1.2,at=new Map(s.motion.to.map(p=>[p.id,p]));
  return [0,1].flatMap(side=>{
    const mirror=(s.half===2?1:0)^side;
    return anchors(s,side,ball,elapsed).map(p=>{
      const now=at.get(p.id),v=s.movement?.run[p.id];if(p.keeper||!now)return p;
      const q=flip(now,mirror);
      return {...p,...flip(pos(clamp(q.x+(v?.[0]??0)*lead,2.5,102.5),clamp(q.y+(v?.[1]??0)*lead,1.5,66.5)),mirror)};
    });
  });
}
// Concurrent delays at a single restart overlap (e.g. both teams making substitutions).
function delayRestart(s,seconds){s.referee.delay=Math.max(s.referee.delay,seconds)}
function holdForRestart(s){
  const clock=s.referee;
  const seconds=Math.min(clock.delay,s.inHalf<2700?2700-s.inHalf:Infinity);
  const ids=new Set(s.teams.flatMap(t=>t.ids).filter(Boolean));
  const markers=s.motion.to.filter(p=>ids.has(p.id)).map(p=>({...p,keeper:s.teams[p.side].ids[0]===p.id,vx:0,vy:0}));
  const ball=s.motion.ballTo;
  s.motion={begin:s.elapsed,end:s.elapsed+seconds,from:markers,to:markers,ballFrom:ball,ballTo:ball,travel:1,delay:0,sourceID:null,receiverID:null};
  if(s.decisionModel?.live){
    s.movement={side:s.side,since:0,run:{}};
    if(s.restart==='centre'){
      // Everybody walks back to his own half for the kick-off while play is stopped.
      const spot=pos(52.5,34),home=new Map(s.teams.flatMap((_,side)=>anchors(s,side,spot,s.elapsed)).map(p=>[p.id,p]));
      s.motion.to=markers.map(p=>{
        const q=home.get(p.id);if(!q)return p;
        const mirror=(s.half===2?1:0)^p.side,rel=flip(q,mirror);
        return {...p,...(p.id===s.owner?spot:flip(pos(Math.min(rel.x,p.side===s.side?51:46),rel.y),mirror))};
      });
      s.motion.ballTo=spot;
    }else if(s.restart==='penalty'){
      // The taker walks to the spot and the keeper to his line.
      const dir=s.side^(s.half===2?1:0),spot=flip(pos(94,34),dir),line=flip(pos(104.3,34),dir),keeper=s.teams[1-s.side].ids[0];
      s.motion.to=markers.map(p=>p.id===s.owner?{...p,...spot}:p.id===keeper?{...p,...line}:p);
      s.motion.ballTo=spot;
    }
  }
  clock.waiting=true;s.next=s.elapsed+seconds;
  pitchMotion(s);
}
function finishCard(s){
  const card=s.pendingCard;
  if(!card)return;
  const team=s.teams[card.side],player=team.squad[card.player];
  if(card.caution)player.stats.yellow++;
  if(card.dismissal){
    player.stats.red=1;player.exited=s.play;
    const index=team.ids.indexOf(player.id);
    team.ids[index]=null;
    if(index===0){
      const emergency=team.ids.slice(1).filter(Boolean).sort((a,b)=>team.squad[b].skill.keeper-team.squad[a].skill.keeper)[0];
      if(emergency){team.ids[team.ids.indexOf(emergency)]=null;team.ids[0]=emergency}
    }
    // A waiting swap involving a dismissed player is no longer a valid substitution.
    if(s.pending[card.side]?.some(pair=>pair.out===player.id))s.pending[card.side]=null;
    if(team.ids.filter(Boolean).length<7){
      const stillOn=marker=>marker.id!==player.id;
      s.motion={...s.motion,from:s.motion.from.filter(stillOn),to:s.motion.to.filter(stillOn)};
      s.phase='abandoned';addEvent(s,'abandoned',card.side);
    }
  }
  delete s.pendingCard;
}
function injuryStop(s,side,id,withdraw){
  const team=s.teams[side],p=team.squad[id],slot=team.ids.indexOf(id);
  if(slot<0)return;
  p.injury=withdraw?'withdrawn':'continues';p.stats.injuries++;
  addEvent(s,'injury',side,id);
  const event=s.events.at(-1);event.reason=p.injury;
  delayRestart(s,withdraw?60+Math.floor(random(s.incidents)*45):18+Math.floor(random(s.incidents)*28));
  s.deadAfter=true;
  if(!s.restart)s.restart='dropBall';
  if(!withdraw)return;
  p.stats.injuryWithdrawals++;p.exited=s.play;team.ids[slot]=null;
  team.injuryVacancies[id]=slot;
  s.motion={...s.motion,from:s.motion.from.filter(m=>m.id!==id),to:s.motion.to.filter(m=>m.id!==id)};
  if(s.owner===id)s.owner=team.ids.find(Boolean);
  if(s.assist===id)s.assist=null;
  const available=team.bench.map(k=>team.squad[k]).filter(sub=>
    !sub.appeared&&selectable(sub)&&!team.ids.some(k=>k&&team.squad[k].number===sub.number));
  if(slot===0&&(team.subs>=5||team.windows>=3||!available.some(sub=>sub.role==='GK'))){
    const emergency=team.ids.filter(Boolean).sort((a,b)=>team.squad[b].skill.keeper-team.squad[a].skill.keeper)[0];
    if(emergency){
      const index=team.ids.indexOf(emergency);team.ids[index]=null;team.ids[0]=emergency;team.injuryVacancies[id]=index;
      for(const frame of [s.motion.from,s.motion.to]){
        const marker=frame.find(m=>m.id===emergency);if(marker)marker.keeper=true;
      }
    }
  }
  const replacementIsKeeper=team.injuryVacancies[id]===0;
  const candidates=available.filter(sub=>(sub.role==='GK')===replacementIsKeeper);
  candidates.sort((a,b)=>Number(b.role===p.role)-Number(a.role===p.role)||b.skill.rating-a.skill.rating||a.number-b.number);
  if(team.subs>=5)event.reason='noSubstitutions';
  else if(team.windows>=3)event.reason='noWindow';
  else if(!candidates.length)event.reason='noReplacement';
  else if(side!==s.controlled||slot===0||team.ids.filter(Boolean).length<7){
    const group=Array.from(s.pending[side]||[]);
    if(!group.some(pair=>pair.out===id))group.push({out:id,in:candidates[0].id});
    try{validatePairs(s,side,group);applySubs(s,side,group,false)}
    catch{applySubs(s,side,[{out:id,in:candidates[0].id}],false)}
    s.pending[side]=null;s.incidents.subSide=side;
  }
  if(team.ids.filter(Boolean).length<7){s.phase='abandoned';addEvent(s,'abandoned',side)}
}
function sampleInjuries(s,dt){
  const stream=s.incidents;
  if(stream?.version!==1||s.referee.lastKick)return;
  stream.seconds+=dt;
  if(stream.seconds<60)return;
  const seconds=stream.seconds;stream.seconds=0;
  const pool=[],weights=[];
  for(let side=0;side<2;side++){
    const team=s.teams[side];
    for(const id of team.ids){
      if(!id)continue;
      const p=team.squad[id],loss=p.fitness?fitnessLoss(p):Math.min(.45,p.played/16000);
      const weight=(id===team.ids[0] ? .70 : 1)*
        (1+clamp(loss,0,.65)*.9);
      pool.push({side,id});weights.push(weight);
    }
  }
  const sum=weights.reduce((a,b)=>a+b,0);
  // A game-design rate per active player-hour, including brief treatment. Withdrawal
  // is a separate conditional outcome, not a diagnosis or a measured Serie A rate.
  stream.threshold-=seconds*sum*.034/3600;
  if(stream.threshold>0||!pool.length)return;
  stream.threshold=-Math.log(1-random(stream));
  let draw=random(stream)*sum,i=0;
  while(i<weights.length-1&&draw>=weights[i]){draw-=weights[i];i++}
  const {side,id}=pool[i],p=s.teams[side].squad[id];
  const withdraw=random(stream)<(p.injury==='continues'?.55:.32);
  injuryStop(s,side,id,withdraw);
}
function awardCorner(s,side,y){
  const t=s.teams[side],ids=t.ids.slice(1).filter(Boolean);
  // The best crosser takes it: published crossing where known, otherwise passing skill.
  const score=id=>{const p=t.squad[id];return (p.ratings?.attrs?.crossing??65)/100+p.skill.pass};
  s.side=side;s.owner=ids.sort((a,b)=>score(b)-score(a))[0];s.assist=null;s.restart='corner';
  s.cornerSide=y<34?0:1;
  addEvent(s,'corner',side,s.owner);
}
// Who attacks a delivery: centre-backs and strikers go up, weighted by aerial ability.
function aerialWeight(p,P){
  const role=p.role==='DF'?P.engine.cornerDF:p.role==='FW'?1.4:p.role==='GK'?0:.7;
  return role*((p.ratings?.attrs?.aerial??65)/65)**2;
}
function setPieceDelivery(s,side,ball,dir,points,op,P){
  const t=s.teams[side],other=1-side,taker=t.squad[s.owner],corner=s.restart==='corner';
  const loc=id=>points.find(p=>p.id===id);
  const start=corner?flip(pos(104.3,s.cornerSide?67.2:.8),dir):ball;
  Object.assign(loc(taker.id)||{},start);
  const spot=flip(pos(94+random(s)*6,28+random(s)*12),dir);
  const runners=t.ids.slice(1).filter(id=>id&&id!==taker.id);
  // Learned set pieces (model.setPieces): who attacks the ball follows real corner shots by role.
  const SP=corner?s.setPieces?.corner:null;
  const attackWeight=id=>SP?(SP.roles[t.squad[id].role]??0)*((t.squad[id].ratings?.attrs?.aerial??65)/65)**2:aerialWeight(t.squad[id],P);
  const receiver=weighted(s,runners.map(id=>({id,w:attackWeight(id)})),x=>x.w).id;
  taker.stats.passes++;if('crosses' in taker.stats)taker.stats.crosses++;
  s.restart=null;delete s.cornerSide;
  const skill=(taker.ratings?.attrs?.crossing??65)/65;
  if(random(s)<clamp(P.engine.cornerWin*skill*Math.sqrt(aerialWeight(t.squad[receiver],P)/1.4),.05,.8)){
    // The attacker wins the first contact; the next action is a header or shot from a cross.
    taker.stats.completed++;
    Object.assign(loc(receiver)||{},spot);
    s.owner=receiver;s.assist=taker.id;addEvent(s,'pass',side,taker.id,receiver);s.events.at(-1).move='cross';
    // First contact from a corner: often an attempt straight away, mostly with the head.
    if(SP&&random(s)<SP.firstShot)s.firstContact={id:receiver,header:random(s)<SP.header};
    if(s.defenceStatsVersion===1)t.squad[receiver].stats.aerialWon=(t.squad[receiver].stats.aerialWon||0)+1;
  }else{
    // Defenders or the keeper deal with it and the ball is cleared to the edge of the box.
    const defenders=op.ids.filter(Boolean),claim=random(s)<.18&&op.ids[0];
    const winner=claim?op.ids[0]:weighted(s,defenders.slice(1).map(id=>({id,w:aerialWeight(op.squad[id],P)})),x=>x.w).id;
    const stats=op.squad[winner].stats;
    if(s.defenceStatsVersion===1){if(claim)stats.claims++;else{stats.clearances++;stats.aerialWon++}}
    else stats.interceptions++;
    Object.assign(loc(winner)||{},spot);
    s.side=other;s.owner=winner;s.assist=null;addEvent(s,'intercept',other,winner,taker.id);
  }
  return {target:spot,travel:Math.max(.8,dist(start,spot)/18)};
}
function action(s){
  const start=s.elapsed,indirectSetup=s.restart==='indirect';
  aiInstructions(s);
  const P=s.decisionVersion>=4?s.process:null,N=s.decisionVersion===5?s.process.net:null;
  // Seconds on the ball follow the observed time between on-ball actions.
  let duration=P?Math.max(2,Math.floor(P.engine.tempoOffset+sampleSeconds(s,P.tempo.pass)+random(s))):3+Math.floor(random(s)*5);
  const tp=instructionPair(s,s.side);
  // A higher tempo releases the ball sooner; a patient side keeps it longer.
  if(tp&&tp.own.tempo)duration=Math.max(2,Math.round(duration*(1-tp.e.tempoTime*tp.own.tempo)));
  if(indirectSetup){
    const taker=s.teams[s.side].squad[s.owner],marker=s.motion.to.find(p=>p.id===s.owner);
    const speed=(5.6+taker.skill.work*2.4)*movementFactor(taker,33000,.8,.28);
    duration=Math.max(duration,Math.ceil(dist(marker,s.motion.ballTo)/speed));
  }
  const dt=Math.min(duration,s.halfEnd-s.inHalf);
  if(dt<=0)return;
  const side=s.side,other=1-side,t=s.teams[side],op=s.teams[other],dir=side^(s.half===2?1:0);
  const penalty=s.restart==='penalty';
  if(penalty){
    const spot=flip(pos(94,34),dir);
    const line=flip(pos(104.3,34),dir);
    const ready=s.motion.to.map(p=>p.id===s.owner?{...p,...spot}:p.id===op.ids[0]?{...p,...line}:p);
    s.motion={...s.motion,to:ready,ballTo:spot};s.restart=null;s.assist=null;
    // The drawn taker also steps up to the spot.
    const taker=s.replayPitch?.view?.to.find(p=>p.id===s.owner);if(taker)Object.assign(taker,spot);
  }
  const beforeEvents=s.events.length,beforeScore=s.score.slice(),firstOwner=s.restart?null:s.owner;
  const live=s.decisionModel?.live&&s.motion.to.length;
  let ball=s.motion.ballTo,points=live&&s.restart!=='centre'?headings(s,ball,start):[...anchors(s,0,ball,start),...anchors(s,1,ball,start)];
  const old=new Map(s.motion.to.map(p=>[p.id,p]));
  const loc=id=>points.find(p=>p.id===id),holder=t.squad[s.owner]||t.squad[onPitch(s,side)[0]];
  s.owner=holder.id;let carrier=loc(holder.id);
  if(!carrier){s.owner=t.ids.find(Boolean);carrier=loc(s.owner)}
  const typed=s.playTypeVersion===1;skillNorms=typed?s.playTypes.norms||null:null;
  const receiverIDs=onPitch(s,side).filter(id=>id!==s.owner),opponents=onPitch(s,other).map(id=>{
    const defender=op.squad[id],lane=defender.playingTraits?.interceptionFrequency;
    // Reading passes cuts reaction time; recovery pace adds speed.
    const read=typed?.05*skillZ(defender,'interceptions'):0,recover=typed?1+.03*skillZ(defender,'recovery'):1;
    return {...old.get(id)||loc(id),speed:(4.6+2.4*defender.skill.work)*movementFactor(defender,32000,.8,.32)*recover,
      laneDelay:.7-.20*(lane??0)-read+(s.decisionModel?.live?s.decisionModel.pass.lane??0:0),boxShift:s.defence?.block?.box?.[defender.role]??0,screenShift:s.defence?.block?.screen?.[defender.role]??0,pressShift:s.defence?.block?.press?.[defender.role]??0};
  });
  const near=nearest(opponents,ball);
  const tackler=op.squad[near.id];
  const style=holder.playingTraits;
  const contested=s.traitVersion===1&&(dir?ball.x-near.x:near.x-ball.x)>=-1&&
    Math.abs(near.y-ball.y)<=5&&dist(near,ball)<=8;
  const fit=s.coefficients||model,o=flip(ball,dir),tm=fit.teamModel;
  const isKeeper=s.rulesVersion===2?s.owner===t.ids[0]:holder.role==='GK';
  const plan=s.decisionVersion>=3?s.venuePlan:null;
  // A frozen strength plan carries the pre-match expected goals of both sides from
  // the dynamic ratings. It replaces the static team model, venue share and form.
  const sp=s.strengthPlan;
  const h=tm.teams[t.official]||[0,0],a=tm.teams[op.official]||[0,0];const strength=sp?1:Math.exp(clamp(h[0]+a[1]+(side||plan?0:tm.home),-.9,.9));
  const run=movementFactor(holder,23500,.72,.42);let target=ball,travel=1,dead=false,offsideReceiver=null,flag=null;
  const urgency=s.play>4200 ? clamp(1+.09*(s.score[other]-s.score[side]),.85,1.23):1;
  const closeChance=s.decisionVersion>=3?1+.15*clamp((o.x-67)/26,0,1):1;
  // Level teams can push for a winner from 60' on. The lead obtained from a shot
  // ends that phase immediately. Stoppage time and penalties follow the same rules.
  const levelRisk=plan && s.half===2 && s.score[0]===s.score[1]
    ? plan.lateRisk*clamp((s.inHalf-900)/900,0,1) : 0;
  const ip=instructionPair(s,side),I=ip?.own,J=ip?.opp,E=ip?.e;
  // Pass and shot types: a move started by winning the ball in the own half within
  // the last ten seconds is a counter-attack.
  const PT=s.playTypeVersion===1?s.playTypes:null,TT=PT?.tactics||{};
  if(PT&&s.possession?.side!==side)s.possession={side,time:s.play,x:o.x};
  const counter=PT?s.play-s.possession.time<=10&&s.possession.x<52.5:false;
  if(N){const pc=s.possessionCount;s.possessionCount=pc&&pc.side===side?{side,n:pc.n+1}:{side,n:0}}
  // Attacking sides create more but also leave more space; the opponent's mentality
  // opens or closes the game for this side.
  const instructionShots=ip?Math.exp(E.shotOwn*I.mentality+E.shotAllowed*J.mentality+E.tempoShots*I.tempo+E.pressShots*J.pressing):1;
  const opportunity=(sp?sp.shot[side]*(1+levelRisk):plan?plan.shotRate[side]*(1+levelRisk):1)*instructionShots;
  const profile=plan&&s.shotProfile;
  // A one-goal deficit changes the willingness to shoot as time runs down.
  // Both clubs use the same rule. Shooting skill, penalties and level play keep their own rules.
  const goalGap=s.score[other]-s.score[side];
  const chase=profile?.chaseShare&&Math.abs(goalGap)===1
    ?goalGap*profile.chaseShare*clamp(s.play/3300,.25,1):0;
  const shotRate=profile?profile.attemptRate*(holder.matchStyle?.shoot??1)*(1+chase):1;
  const inBox=o.x>=88.5&&Math.abs(o.y-34)<=20.16;
  const context=s.matchContext;
  const origin=context||P?shotOrigin(s.events.at(-1),side,holder.id,s.half,s.play):null;
  const minute=(s.half===1?0:45)+s.inHalf/60;
  const choice=N?netTrunk(N,netInput(P,s,holder,o,origin,s.score[side]-s.score[other],minute,side,counter)):P?processAction(P,o,origin,s.score[side]-s.score[other],minute):null;
  const mind=s.personalityVersion===1?characterEffects(s,holder,side,minute):null;
  const deliveryZone=context?.shotDelivery[inBox?'box':'outside'];
  // receiverIDs excludes the ball holder; sending-offs already remove passing options.
  const contextRate=context?(sp?1:context.shotRates[side])*manpowerRate(receiverIDs.length+1-opponents.length,context.manpower)
    *(P?1:deliveryZone.reception[origin]??1):1;
  // In the box the shooter weighs his own chance against a teammate's: forwards look
  // for goal first, a better angle and an unmarked shooter tilt the odds towards the
  // shot, and a free teammate in a clearly better spot (the striker in the middle when
  // the ball is out by the byline) is found instead (model.playTypes.tactics box*).
  // The learned action model sees where the ball is but not who has it or the space.
  let boxLean=0;
  if(PT&&inBox&&!isKeeper&&TT.boxQuality){
    const here=xG(o,0,false,fit),free=p=>nearest(opponents,p)&&dist(nearest(opponents,p),p)>2.5;
    const mate=Math.max(0,...receiverIDs.map(id=>{const p=loc(id),rel=flip(p,dir);
      return rel.x>=88.5&&Math.abs(rel.y-34)<=20.16&&free(p)?xG(rel,0,false,fit):0}));
    boxLean=(holder.role==='FW'?TT.boxForward??0:holder.role==='MF'?TT.boxMidfield??0:0)+TT.boxQuality*clamp(Math.log(here/.12),-2.5,1.2)
      +(dist(near,ball)>3?TT.boxFree??0:0)-(mate>.12&&mate>1.6*here?TT.boxSquare??0:0);
  }
  const lean=p=>{if(!boxLean)return p;p=clamp(p,0,.99);const e=Math.exp(boxLean);return p*e/(1-p+p*e)};
  // The learned model already knows how location and delivery change the shot rate.
  let shotChance=P?Math.min(.95,lean(choice.shot*(inBox?P.engine.boxShotScale??1:P.engine.shotScale)*(holder.role==='DF'?P.engine.shotDF??1:holder.role==='MF'?P.engine.shotMF??1:1)*Math.sqrt(strength)*urgency*opportunity*(holder.matchStyle?.shoot??1)*(1+chase)*contextRate*(mind?mind.shot:1)*(PT?1+(TT.lateShots??0)*clamp((minute-60)/30,0,1.2):1)*(PT&&!inBox?(TT.outsideShot??1)*Math.exp((TT.longShotAppetite??.12)*skillZ(holder,'longShots')):1)*(PT&&dist(near,ball)<=5?Math.exp(-(TT.marking??.08)*skillZ(tackler,'marking')):1)))
    :(mind?mind.shot:1)*clamp((o.x-57)/30,0,1)*(.0105+.028*Math.sqrt(strength))*urgency*(s.rulesVersion===2?1.12:1)*closeChance*opportunity*shotRate*contextRate;
  // Defenders contest the ball more cautiously inside the penalty area. Calibrated
  // against 9,994 fouls and 126 penalty kicks in Wyscout's 380-match Italian sample.
  const challengeRate=op.squad[near.id].stats.yellow>0 ? .50 : 1;
  // With a trained policy, fouls in the box follow the attack's chance rate too: sides
  // that create more get more penalties, so penalties do not flatten the forecast.
  const challenge=s.decisionVersion>=3 ? (inBox ? (P?.engine.foulBoxRate!==undefined?P.engine.foulBoxRate*opportunity:.0025) : P?.engine.foulRate??.0325) : (inBox ? .00122 : .035);
  const temper=s.personalityVersion===1?challengeTemper(s,op.squad[near.id],other,minute):null;
  const foulChance=(typed?Math.exp(.1*skillZ(tackler,'sliding')-.1*skillZ(tackler,'tackling')):1)*(temper?temper.foul:1)*(s.rulesVersion!==2 ? .022 : challenge*challengeRate*(profile?(op.squad[near.id].matchStyle?.challenge??1):1))*(ip?1+E.pressFouls*J.pressing:1)*(sp?.dom?Math.exp((sp.dom.foul??0)*sp.edge[other]):1);
  // Learned decisions (model.decisionModel, Tools/fit-decisions.py): real players' choice between
  // shooting and passing from their chance and the room they have. The match factors above
  // (strength, instructions, mood, score) shift those odds; q is the share left to a pass.
  const DM=s.decisionModel,choiceNet=live&&DM&&!s.restart?playerNet(s,'choice'):null;
  const eye=choiceNet?learnedChoice(s,choiceNet,{side,dir,ball,holder,mates:receiverIDs,opponents,places:[...old.values()].map(p=>p.id===holder.id?{...p,...ball}:p),line:offsideLine(ball,opponents,dir),gap:dist(near,ball),counter,origin,fit}):null;
  const carryShare=P?clamp(P.engine.carryScale*choice.carry/(choice.pass+choice.carry)*(contested?1+.65*(style?.dribbleFrequency??0):1)*(mind?mind.carry:1)*(DM?dribbleUrge(DM.dribble,holder,o,near,ball,contested):1)*(eye?Math.exp((eye.use.carry??0)*eye.carry):1),0,.9):0;
  if(DM&&P&&!isKeeper&&o.x>=70){
    const here=xG(o,0,false,fit),L=Math.log(here/.12),c=DM.shot.coef,room=Math.min(6,dist(near,ball));
    const given=c[0]+c[1]*L+c[2]*L*L+c[3]*Math.exp(-room/2)+(inBox?c[4]:DM.shot.outside)+(DM.shot.role[holder.role]??0),k=eye?.use.shot??0;
    const u=(k?given*(1-k)+eye.shot*k:given)+DM.shot.shift
      +DM.shot.context*Math.log(clamp(Math.sqrt(strength)*urgency*opportunity*(holder.matchStyle?.shoot??1)*(1+chase)*contextRate*(mind?mind.shot:1),.2,5));
    const p=1/(1+Math.exp(-u)),q=1-carryShare;
    shotChance=p*q/(1-p+p*q);
  }
  const shot=random(s);const last=s.owner,delivery=s.passRestart;
  // The first touch after a parried save (see below) is a rebound.
  const spilled=s.spill===holder.id&&inBox;if(s.spill)delete s.spill;
  if(delivery)delete s.passRestart;
  // Set pieces (trained policies with cornerWin): a free kick within shooting range can be struck directly.
  const setPieces=P?.engine.cornerWin!==undefined;
  const FK=s.setPieces?.freeKick,inRange=o.x>=74&&Math.abs(o.y-34)<=20;
  // Direct free kicks: how often a free kick in range is struck at goal (model.setPieces, by distance band), or the self-played rate.
  const directFreeKick=setPieces&&s.restart==='freeKick'&&inRange&&!isKeeper&&random(s)<(FK?FK.direct[FK.bands.filter(v=>o.x>=v).length-1]??FK.direct.at(-1):P.engine.freeKickShot*clamp((o.x-74)/14,.35,1));
  const firstContact=s.firstContact?.id===holder.id?s.firstContact:null;if(s.firstContact)delete s.firstContact;
  if(penalty||directFreeKick||firstContact&&!isKeeper||(!s.restart&&!delivery&&shot<shotChance&&!isKeeper)){netRecord(s,side,'shot',o);
    // Conditional on taking an open-play shot, shot/shotChance is uniform on [0,1).
    // A player in controlled ground possession cannot head their own dribble.
    const prevPass=PT&&s.events.at(-1)?.kind==='pass'&&s.events.at(-1).side===side&&s.events.at(-1).b===holder.id?s.events.at(-1).passType:null;
    // A ball on the ground is rarely headed (a cut-back is pulled back along the grass);
    // a high cross more often than the average cross.
    const heightScale=prevPass==='cutback'?(TT.cutbackHeader??.4):prevPass==='lowCross'?(TT.lowHeader??.4):prevPass==='earlyCross'||prevPass==='bylineCross'?(TT.highHeader??1.43):1;
    const header=firstContact?firstContact.header:P?!penalty&&!directFreeKick&&shot/shotChance<(P.header[inBox?'box':'outside'][origin]??0)*heightScale
      :context?!penalty&&shot/shotChance<(deliveryZone.header[origin]??0)
      :Math.abs(o.y-34)>12&&random(s)<.28;
    const keeper=op.squad[op.ids[0]];
    const keeperAbility=keeper.skill.keeper*(s.rulesVersion===2&&keeper.role!=='GK' ? .65 : 1);
    // Wyscout's Italy 2017/18 event file has 89 goals among 126 tagged penalty kicks.
    // Penalties: Wyscout 2017/18 had 89 of 126 scored; recent Serie A seasons about 77%
    // (model.playTypes.tactics.penaltyBase).
    const baseProb=penalty?clamp((PT?TT.penaltyBase??89/126:89/126)+.42*(holder.skill.finish-.1)-.20*(keeperAbility-.68),.5,.92)
      :clamp(xG(ball,dir,header,fit)*(.94+holder.skill.finish*2.0)*Math.sqrt(strength)*(sp?sp.finish[side]:1)*(ip?Math.exp(-E.finishOwn*I.mentality+E.finishAllowed*J.mentality+E.pressSpace*J.pressing):1)*(1.7-keeperAbility),.009,.69);
    // Space to set the ball and a central sight of goal reward a better chance.
    // A ball served into a crowd is never a clear look, wherever the nearest man was a moment ago.
    const clearLook=profile&&!penalty?(DM?.live&&origin==='cross'?.2:1)*clamp(dist(near,ball)/6,0,1)*clamp(1-Math.abs(o.y-34)/20,0,1):0;
    const oddsScale=profile&&!penalty?profile.openPlayOdds+profile.clearLookBonus*clearLook:1;
    // Shot type: data odds against location xG (rebounds and one-on-ones beat it,
    // volleys fall short), then the shooter's own skill at that kind of shot.
    let shotType=null,typeOdds=1;
    if(PT){
      const rebound=!penalty&&!directFreeKick&&(spilled||s.lastShot?.side===side&&s.play-s.lastShot.time<=6&&inBox);
      const oneOnOne=(prevPass==='through'||origin==='carry'&&counter)&&inBox&&Math.abs(o.y-34)<=11&&dist(near,ball)>3;
      const aerial=['earlyCross','bylineCross','long','switch','counterLong'].includes(prevPass);
      shotType=shotTypeOf(o,{penalty,freeKick:directFreeKick,header,rebound,oneOnOne,aerial});
      if(shotType==='box'){
        // Power or placement: the shooter's taste, and power from further out.
        const power=skillZ(holder,'power')-skillZ(holder,'technique')+(105-o.x>12?.6:-.4);
        shotType=random(s)<1/(1+Math.exp(-power))?'power':'placed';
      }
      const data=PT.shots?.[shotType==='power'||shotType==='placed'?'box':shotType];
      typeOdds=(data?(data.odds??1)*(TT.oddsNorm??1):1)*Math.exp((TT.shotSkill??.08)*skillZ(holder,shotSkill[shotType]));
      // A close defender who blocks well, and the keeper's reach and one-on-one skill.
      if(!penalty&&!directFreeKick&&dist(near,ball)<=4)typeOdds*=Math.exp(-(TT.blocking??.06)*skillZ(tackler,'blocking'));
      typeOdds*=Math.exp(-(TT.keeperDiving??.04)*skillZ(keeper,'diving')-(shotType==='oneOnOne'?(TT.keeperOneOnOne??.1)*skillZ(keeper,'oneOnOne'):0));
      s.lastShot={side,time:s.play};
    }
    // A direct free kick's chance comes from its distance (Wyscout, five leagues: 126 of 2,038
    // scored, falling with distance), the taker's free-kick skill and the keeper.
    const fkProb=directFreeKick&&FK?1/(1+Math.exp(-(FK.xg.intercept+FK.xg.dist*Math.hypot(105-o.x,o.y-34)))):null;
    // freeKickOdds: engine free kicks come from closer in than the data's, so their odds are scaled.
    if(fkProb!==null)typeOdds=(TT.freeKickOdds??1)*Math.exp((TT.shotSkill??.08)*skillZ(holder,'freeKicks')-(TT.keeperDiving??.04)*skillZ(keeper,'diving'));
    // Attempts from a corner's first contact: defenders, the usual aerial targets, convert more (model.setPieces.corner.finish).
    if(firstContact)typeOdds*=s.setPieces.corner.finish?.[holder.role]??1;
    // Tiring defences late on (tactics.lateOpen): open-play chances are a little better after the hour.
    const late=PT&&!penalty&&fkProb===null?1+(TT.lateOpen??0)*clamp((minute-60)/30,0,1.2):1;
    const odds=(fkProb!==null?1:oddsScale)*(mind?penalty?mind.penalty:mind.finish:1)*typeOdds*late;
    const base=fkProb??baseProb,prob=odds===1?base:base*odds/(1+base*(odds-1));
    holder.stats.shots++;const goal=random(s)<prob, on=goal||random(s)<(profile&&!penalty?P?.engine.savedMissRate??profile.savedMissRate:s.referee ? .285 : .31);
    if(s.traitVersion===1&&!goal&&!penalty){
      const previous=s.events.at(-1);
      if(previous?.kind==='pass'&&previous.side===side&&previous.b===last)t.squad[previous.a].stats.keyPasses++;
    }
    if(on)holder.stats.onTarget++;
    target=flip(pos(104.3,34+(random(s)-.5)*(on?6:17)),dir);
    if(goal){holder.stats.goals++;keeper.stats.conceded++;concededOnPitch(s,op);s.score[side]++;if(s.assist&&s.assist!==last)t.squad[s.assist].stats.assists++;addEvent(s,'goal',side,last,s.assist);if(s.referee)delayRestart(s,36+Math.floor(random(s)*20));else s.stoppages+=36}
    else if(on){keeper.stats.saves++;addEvent(s,'save',side,last,keeper.id)}else addEvent(s,'miss',side,last);
    // A parried save or a blocked or deflected shot goes behind for a corner.
    const corner=setPieces&&!goal&&!penalty&&random(s)<(on?P.engine.cornerSave:P.engine.cornerMiss);
    if(context){
      if(shotType)s.events.at(-1).shotType=shotType;
      Object.assign(s.events.at(-1),{shotBody:header?'head':'foot',shotOrigin:penalty?'penalty':directFreeKick?'freeKick':origin,expectedGoals:prob,shotZone:inBox?'box':'outside'});
      holder.stats.simXG+=prob;
      if(header){holder.stats.headedShots++;if(goal)holder.stats.headedGoals++;if(s.defenceStatsVersion===1)holder.stats.aerialWon++}
      if(!penalty&&origin==='cross')holder.stats.shotsAfterCross++;
    }
    s.side=other;s.owner=goal?op.ids.filter(Boolean).at(-1):keeper.id;s.assist=null;
    const heldSave=s.rulesVersion===2&&on&&!goal&&!corner;
    s.restart=heldSave?null:goal?'centre':'keeper';
    if(corner)awardCorner(s,side,o.y);
    dead=!heldSave;travel=Math.max(.6,dist(ball,target)/23);
    // A save that is parried rather than held spills loose in the box; whoever is
    // closer gets there first, and an attacker can follow up (a rebound shot).
    // A shot blocked by a close defender drops near the shooter in the same way.
    const blocked=!on&&!goal&&!corner&&!penalty&&!directFreeKick&&dist(near,ball)<=2.5&&o.x>=80;
    if(PT&&TT.parry&&!corner&&!penalty&&!directFreeKick&&(on&&!goal&&random(s)<TT.parry||blocked&&random(s)<(TT.blockSpill??0))){
      const spill=flip(on?{x:95.5+random(s)*6,y:34+(random(s)-.5)*18}:{x:clamp(o.x-3+random(s)*5,70,101),y:clamp(o.y+(random(s)-.5)*10,8,60)},dir);
      const closest=list=>list.reduce((b,p)=>p&&(!b||dist(p,spill)<dist(b,spill))?p:b,null);
      const attacker=closest([...receiverIDs,holder.id].filter(id=>id!==t.ids[0]).map(loc));
      const defender=closest(opponents);
      const da=attacker?dist(attacker,spill):Infinity,dd=defender?dist(defender,spill):Infinity;
      const follow=random(s)<dd*dd/(da*da+dd*dd);
      s.side=follow?side:other;s.owner=follow?attacker.id:defender.id;s.restart=null;if(follow)s.spill=attacker.id;
      target=spill;dead=false;travel=Math.max(.4,dist(ball,spill)/20);
    }
  }else if(s.restart==='corner'||setPieces&&s.restart==='freeKick'&&o.x>=68&&(Math.abs(o.y-34)>=14||o.x>=80)&&random(s)<P.engine.freeKickCross){netRecord(s,side,'pass',o);
    // Corner or wide free kick: a delivery into the box, contested in the air.
    if(live&&s.restart==='corner')flag=flip(pos(104.3,s.cornerSide?67.2:.8),dir);
    const res=setPieceDelivery(s,side,ball,dir,points,op,P);
    target=res.target;travel=res.travel;dead=false;
  }else if(s.restart){
    const isCentre=s.restart==='centre',indirect=s.restart==='indirect';
    target=isCentre?pos(52.5,34):s.restart==='freeKick'||indirect?ball:loc(s.owner);
    if(indirect)Object.assign(carrier,ball);
    if(!indirect||dt===duration){
      if(s.decisionVersion>=3 && (s.restart==='keeper'||indirect))s.passRestart=indirect?'indirect':'goalKick';
      s.restart=null;addEvent(s,isCentre?'kickoff':'restart',side,s.owner);
    }
  }else if(!delivery&&random(s)<foulChance&&!isKeeper&&(!s.referee||dist(near,ball)<=near.speed*dt+1)){
    const offender=op.squad[near.id];offender.stats.fouls++;addEvent(s,'foul',other,offender.id,last);dead=true;
    if(s.referee){
      const challenger=loc(near.id);
      challenger.x=ball.x;challenger.y=clamp(ball.y+.8,.8,67.2);
      const straight=PT?TT.straightRed??.0032:.0032,severity=random(s),caution=severity>=straight && severity<(P?.engine.cardRate??.148)*(temper?temper.card:1);
      const dismissal=severity<straight?'straight':caution&&offender.stats.yellow>=1?'secondYellow':null;
      if(caution)addEvent(s,'yellow',other,offender.id);
      if(dismissal){addEvent(s,'red',other,offender.id);s.events.at(-1).reason=dismissal}
      if(caution||dismissal)s.pendingCard={player:offender.id,side:other,caution,dismissal};
      delayRestart(s,dismissal?54:caution?27:5);
      if(inBox){
        // The designated taker: best penalty rating, then finishing; with nothing to
        // tell them apart a forward steps up before a midfielder, a midfielder before a defender.
        const spotKick=p=>(PT?.05*skillZ(p,'penalties'):0)+p.skill.finish+(PT?({FW:3,MF:2,DF:1}[p.role]??0)*1e-6:0);
        const taker=t.ids.slice(1).filter(Boolean).sort((a,b)=>spotKick(t.squad[b])-spotKick(t.squad[a]))[0];
        s.owner=taker;s.assist=null;s.restart='penalty';
        addEvent(s,'penaltyAwarded',side,taker,offender.id);delayRestart(s,36);
      }else s.restart='freeKick';
    }else{
      s.stoppages+=8;
      if(!near.keeper&&random(s)<.135){offender.stats.yellow++;const red=offender.stats.yellow>=2||random(s)<.015;
      if(red){offender.stats.red=1;offender.exited=s.play;op.ids[op.ids.indexOf(near.id)]=null;points=points.filter(p=>p.id!==near.id)}
      addEvent(s,red?'red':'yellow',other,near.id);}
    }
  }else if(!delivery&&random(s)<(P?carryShare:.245*(contested?1+.65*(style?.dribbleFrequency??0):1)*(mind?mind.carry:1))&&!isKeeper){netRecord(s,side,'carry',o);
    if(contested)holder.stats.dribbleAttempts++;
    target=flip(pos(live?Math.min(o.x+4+random(s)*9*run,Math.max(o.x,Math.abs(o.y-34)<16?97:101)):o.x+4+random(s)*9*run,o.y+(random(s)-.5)*10),dir);const carryRisk=P?.engine.carryRisk??.04;
    // The duel: the defender's tackling, sliding and strength against the carrier's dribbling and strength.
    const duel=typed?Math.exp(.15*((skillZ(tackler,'tackling')+skillZ(tackler,'sliding')+skillZ(tackler,'strength'))/3-(skillZ(holder,'dribbling')+skillZ(holder,'strength'))/2)):1;
    const risk=clamp((carryRisk+(.20-Math.min(.2,dist(near,target)/60)))*duel,carryRisk*.6,carryRisk+.25)*(sp?.dom?Math.exp(-(sp.dom.carry??0)*sp.edge[side]):1);
    if(random(s)<risk){
      // In front of the box (15-40 m from goal) the screen decides who steps in: midfielders
      // press the carrier while the back line holds (block.screen, seconds per line).
      // High up the pitch the midfield steps up behind the forwards (block.press).
      const block=s.defence?.block,shift=block?.screen&&o.x>=65&&o.x<88.5?'screenShift':block?.press&&o.x<45?'pressShift':null,winner=shift?opponents.reduce((b,p)=>{const v=dist(p,ball)/(p.speed||6.2)+(p[shift]||0);return v<b.v?{p,v}:b},{p:near,v:Infinity}).p:near;
      op.squad[winner.id].stats.tackles++;s.side=other;s.owner=winner.id;s.assist=null;addEvent(s,'tackle',other,winner.id,last);if(s.defence)s.events.at(-1).ownX=Math.round(105-o.x);
      // A duel lost by the goal line often goes behind (setPieces.corner.tackle; real corners: about a
      // fifth follow a duel). Only in the final 16.5 m, so corners follow time spent in the box area.
      const TK=s.setPieces?.corner?.tackle;
      if(TK>0&&o.x>=88.5&&random(s)<TK){awardCorner(s,side,o.y);dead=true}}
    else {
      // b: the defender he leaves behind, when the run carries him past.
      const past=DM&&contested&&!near.keeper&&(dir?near.x-target.x:target.x-near.x)>=1;
      addEvent(s,'carry',side,last,past?near.id:null);if(contested)s.events.at(-1).move='takeOn';
      const trick=past?trickOf(s,holder,o,dist(near,ball)):null;if(trick)s.events.at(-1).trick=trick}
    travel=dt;
  }else{netRecord(s,side,'pass',o);
    const pressure=s.rulesVersion===2?clamp(1-dist(near,ball)/9,0,1):0;
    const modern=s.decisionVersion>=3;
    const line=modern && delivery!=='goalKick'?offsideLine(ball,opponents,dir):Infinity;
    const ballThreat=xT(ball,dir,fit),originValue=P?.value?possessionValue(P.value,o):0;
    const options=receiverIDs.map(id=>{
      const p=loc(id),rel=flip(p,dir),role=t.squad[id].role;
      const limit=modern&&role==='FW'?91:89;
      const dest=flip(pos(Math.min(limit+random(s)*3,rel.x+(role==='GK'?0:live?random(s)*DM.lead:2+random(s)*10)),rel.y),dir);
      const risk=threatOnPass(ball,dest,opponents),gain=xT(dest,dir,fit)-ballThreat,advance=flip(dest,dir).x-o.x;
      const length=dist(ball,dest);
      const now=live&&old.get(id)||dest;
      const support=s.rulesVersion===2 ? pressure*(1-risk-length/35)+(urgency-1)*advance*.055 : 0;
      const release=old.get(id)||p,beyond=(dir?105-release.x:release.x)>line;
      // A cross starts wide and ends inside the central penalty area. Long passing
      // uses distance; the game does not have tracking data about the height of a pass.
      const endX=o.x+advance;
      const cross=s.traitVersion===1&&o.x>=65&&Math.abs(o.y-34)>=18&&endX>=88.5&&Math.abs(rel.y-34)<=14;
      const recipient=t.squad[id].playingTraits;
      let preference=.55*(recipient?.passInvolvement??0);
      if(ip){
        // Level 9: given the ball, quick-tempo sides cross less and pressing sides more (Wyscout
        // 2017/18, 98 clubs: with possession held, crosses fall .6 sd per sd of tempo).
        if(cross)preference+=E.cross*I.width+(E.tempoCross??0)*I.tempo+(E.pressCross??0)*I.pressing;
        preference+=E.wide*I.width*clamp((Math.abs(rel.y-34)-14)/14,-1,1);
      }
      if(style){
        preference+=(style.longDistribution??0)*.85*clamp((length-22)/15,-1,1);
        if(cross)preference+=(style.crossing??0)*(PT?TT.crossTrait??1.1:1.1);
        // A chance creator favours a teammate in a threatening position with a viable lane.
        preference+=(style.chanceCreation??0)*.85*clamp((endX-72)/18,0,1)*clamp(1-Math.abs(rel.y-34)/28,0,1)*(1-risk);
      }
      const direct=ip?1+E.direct*(I.mentality+I.tempo)/2:1,caution=ip?1-E.caution*I.mentality:1;
      const features=P?passFeatures(o,flip(dest,dir),fit):null;
      let type=null;
      if(PT){
        const d=flip(dest,dir),isCross=P?features[8]===1:cross;
        // Height of a cross: the data's share of high crosses, the side's delivery
        // instruction and the crosser's and target's skills.
        const high=isCross&&random(s)<1/(1+Math.exp(-((TT.highBase??.32)+(TT.delivery??.5)*(I?.delivery??0)+(TT.target??.2)*(skillZ(t.squad[id],'heading')-skillZ(holder,'technique')*.5))));
        const through=modern&&!beyond&&advance>=12&&length<=40&&d.x>=line+1&&d.x>=70;
        type=passTypeOf(o,d,{cross:isCross,high,through,counter});
        preference+=passTypePreference(type,I,TT,holder,t.squad[id],counter);
      }
      // A pass is judged by what it is worth if it arrives and what it costs if it is cut out.
      let value=0;
      if(P?.value){
        const d=flip(dest,dir),gain=(1-risk)*possessionValue(P.value,d)-risk*possessionValue(P.value,{x:105-d.x,y:68-d.y})-originValue;
        value=(P.engine.valueWeight+P.engine.valueSkill*(holder.skill.pass-.8))*gain*100;
      }
      // The learned destination model replaces the hand-set forward, threat and length terms.
      const weight=P?Math.exp(clamp((N?netDest(N,choice.q,features):dot(P.destination.coef,features))*(eye?eye.use.dest??1:1)+P.engine.lengthBias*length/10+P.engine.crossBias*features[8]+(P.engine.boxBias??0)*features[7]*(1-features[8])+(direct-1)*advance*.052-risk*(DM?DM.pass.risk:1)*P.engine.riskWeight*caution*(mind?mind.risk:1)+support+preference+value+(DM?DM.pass.scale*(eye?.use.open===0?0:passOpenness(DM.pass.coef,ball,now,opponents))+(eye?(eye.use.pass??1)*(eye.pass.get(id)??0):0)+(live?(DM.pass.target?.[role]??0)*features[7]+(DM.pass.cross?.[holder.role]??0)*features[8]:0):0)+(sp?.dom?sp.edge[side]*((sp.dom.advance??0)*advance/10+(sp.dom.long??0)*clamp((length-22)/15,-1,1)):0),-8,6))
        :Math.exp(clamp(advance*.052*direct+gain*13-length*.026-risk*2.4*caution+support+preference,-5,4));
      return {id,dest,risk,beyond,type,cross:P?features[8]===1:cross,length,features,weight:beyond?weight*(P?P.engine.offsideWeight:.028):weight}});
    const pick=weighted(s,options,x=>x.weight);target=pick.dest;travel=dist(ball,target)/15;holder.stats.passes++;
    const long=s.traitVersion===1&&pick.length>=30;
    if(long)holder.stats.longPasses++;
    if(pick.cross)holder.stats.crosses++;
    // Bookkeeping: passes from the final third (territory; no random draws).
    if(s.defenceStatsVersion===1&&o.x>=65)holder.stats.finalThirdPasses++;
    const instructionRisk=ip?E.pressPass*J.pressing+E.tempoPass*I.tempo:0;
    const success=P?clamp(1/(1+Math.exp(-(P.success.intercept+dot(P.success.coef,[...pick.features,o.x/105,origin==='loose'?1:0])
        +P.engine.successShift+(sp?.dom?(sp.dom.pass??0)*sp.edge[side]:0)+P.engine.successSkill*(holder.skill.pass-.8)-P.engine.successRisk*pick.risk+(pick.type&&pick.type!=='short'?(TT.passSkill??.15)*skillZ(holder,passSkill[pick.type]):0)-(pick.type==='through'?(TT.sweeping??.15)*skillZ(op.squad[op.ids[0]],'sweeping'):pick.type==='earlyCross'||pick.type==='bylineCross'?(TT.commanding??.15)*skillZ(op.squad[op.ids[0]],'commanding'):0))))-instructionRisk,.3,.985)
      :clamp(holder.skill.pass+.13-pick.risk*.31-(dist(ball,target)/270)*.28-instructionRisk,.48,.975);
    if(random(s)<success){
      if(pick.beyond){
        const receiver=t.squad[pick.id],where=old.get(pick.id)||loc(pick.id);
        const reach=Math.min(1,(5.6+receiver.skill.work*2.4)*movementFactor(receiver,33000,.8,.28)*dt/Math.max(.01,dist(where,target)));
        target={x:where.x+(target.x-where.x)*reach,y:where.y+(target.y-where.y)*reach};
        Object.assign(loc(pick.id),target);
        offsideReceiver=pick.id;
        receiver.stats.offsides++;addEvent(s,'offside',side,pick.id,last);
        s.side=other;s.owner=nearest(opponents,target).id;s.assist=null;s.restart='indirect';dead=true;
      }else{
        holder.stats.completed++;s.assist=last;s.owner=pick.id;addEvent(s,'pass',side,last,pick.id);
        if(pick.cross||long)s.events.at(-1).move=pick.cross?'cross':'long';
        if(pick.type){s.events.at(-1).passType=pick.type;const k=passTypeStat[pick.type];if(k)holder.stats[k]=(holder.stats[k]||0)+1}
      }
    }
    else{
      const cut=modern?interceptPass(ball,target,opponents,s.defence?.block?.box||s.defence?.block?.screen?pt=>{const q=flip(pt,dir);return q.x>=88.5&&Math.abs(q.y-34)<=20.16?(s.defence.block.box?'box':null):q.x>=65&&s.defence.block.screen?'screen':q.x<45&&s.defence.block.press?'press':null}:null):null;
      const interceptor=cut?.player||nearest(opponents,target);
      if(cut){target=cut.point;travel=cut.travel}
      s.owner=interceptor.id;s.side=other;s.assist=null;
      if(!interceptor.keeper&&flip(target,dir).x>87&&Math.abs(target.y-34)<17&&random(s)<(profile?profile.deflectionRate:.007)){
        op.squad[interceptor.id].stats.ownGoals++;op.squad[op.ids[0]].stats.conceded++;concededOnPitch(s,op);s.score[side]++;
        addEvent(s,'ownGoal',other,interceptor.id,last);target=flip(pos(104.2,34),dir);s.restart='centre';s.owner=op.ids.filter(Boolean).at(-1);if(s.referee)delayRestart(s,36+Math.floor(random(s)*20));else s.stoppages+=36;dead=true;
      }else{
        const stats=op.squad[interceptor.id].stats,own=flip(target,dir);
        // A cut-out in the defender's own penalty area is a clearance; a keeper taking a cross claims it.
        // How the ball was won: cut out in the passing lane (interception), taken off
        // the receiver as the ball arrives (tackle), or picked up after a misplaced
        // pass that nobody reached in time (recovery). A defender who only gets to the
        // ball where it lands, away from the receiver, picks up a misplaced pass: that is
        // a recovery too, not a read of the passing lane (Opta's definitions).
        let won=PT&&cut&&!interceptor.keeper?cut.fraction===null?'recovery':cut.fraction>=.75&&dist(loc(pick.id)||target,target)<=(TT.receiverDuel??0)?'tackle':cut.fraction>=1&&TT.landingRecovery?'recovery':null:null;
        if(s.defenceStatsVersion===1&&interceptor.keeper&&pick.cross){stats.claims++;won=null}
        else if(s.defenceStatsVersion===1&&own.x>=88.5&&Math.abs(own.y-34)<=20.16){stats.clearances++;won=null}
        else if(won==='tackle')stats.tackles++;
        else if(won==='recovery')stats.recoveries=(stats.recoveries||0)+1;
        else stats.interceptions++;
        if(s.defenceStatsVersion===1&&!interceptor.keeper&&(pick.cross||long&&own.x>=70))stats.aerialWon++;
        addEvent(s,'intercept',other,interceptor.id,last);
        if(won)s.events.at(-1).move=won;
        if(s.defence)s.events.at(-1).ownX=Math.round(105-own.x);
        // A ball cut out in the defenders' own box can go behind for a corner.
        // Wyscout Serie A 2017/18: two thirds of corners follow a defender's touch or clearance and
        // a fifth a duel, often from crosses and by the corner flag; saved or blocked shots give an
        // eighth. setPieces.corner.cross adds the chance for a cut-out cross, .wide for balls won
        // wide of the box near the defenders' own goal line (both off unless set).
        const E=P?.engine,SC=s.setPieces?.corner,inBox=own.x>=88.5&&Math.abs(own.y-34)<=20.16,wideLine=own.x>=88.5&&Math.abs(own.y-34)>20.16;
        if(E?.cornerWin!==undefined&&!interceptor.keeper&&(inBox||wideLine)){
          const chance=inBox?E.cornerClear+(pick.cross?SC?.cross??0:0):SC?.wide??0;
          if(chance>0&&random(s)<chance){awardCorner(s,side,flip(target,dir).y);dead=true}
        }
      }
    }
  }
  const active=loc(s.owner);
  if(active&&!s.restart){active.x=target.x;active.y=target.y}
  if(carrier&&last!==s.owner){carrier.x=ball.x;carrier.y=ball.y}
  setMotion(s,points,target,start,start+dt,travel,firstOwner);s.next=start+dt;
  if(offsideReceiver){
    s.motion.receiverID=offsideReceiver;
    s.motion.delay=dt-s.motion.travel;
  }
  if(indirectSetup){
    // While the kicker approaches the stationary ball, its position is the place of the offence.
    s.motion.ballFrom=ball;s.motion.ballTo=ball;s.motion.receiverID=null;
  }
  if(live){
    // The players move for themselves until the ball has arrived; that is where the next decision is made.
    const {to,state}=rollMotion(s,s.motion,s.motion.from,s.movement??{side,since:0,run:{}},s.movementModel);
    s.motion.to=to;s.movement=state;
    // A corner comes from the flag, wherever the ball went out.
    if(flag)s.motion.ballFrom=flag;
  }
  pitchMotion(s);
  s.deadAfter=s.rulesVersion===2?dead:dead||random(s)<.065;
  const touch=s.pendingCard?dt:clamp(Math.ceil(s.motion.delay+s.motion.travel),1,dt);
  s.reveal={at:start+touch,count:beforeEvents,score:beforeScore};
  for(let i=beforeEvents;i<s.events.length;i++){
    const e=s.events[i],at=s.inHalf+touch;e.time=s.play+touch;e.minute=Math.min(s.half===1?45:90,(s.half===1?1:46)+Math.floor(at/60));e.added=Math.max(0,Math.floor((at-2700)/60)+1);
  }
}
// Store the movement used by the live pitch before advancing its segment. Replay is
// optional on engine states: old saves and model-calibration runs have no track.
// Each integer frame stores begin/end seconds, travel/delay tenths, ball source and
// receiver indices, ball endpoints, then (player index, fromX, fromY, toX, toY).
// Coordinates are decimeters. A keeper marker uses -(index+1); ball IDs use -1 for none.
const replayIndices=new WeakMap();
function recordPitch(s,begin,end,stationary=false){
  const track=s.replayPitch,m=pitchMotion(s);
  let indices=replayIndices.get(track);
  if(!indices){
    indices=new Map(track.players.map((id,index)=>[id,index]));
    replayIndices.set(track,indices);
  }
  const tenth=n=>Math.round(n*10);
  const src=stationary ? null : m.sourceID, dst=stationary ? null : m.receiverID;
  const endBall=stationary ? (m.to.find(marker=>marker.id===m.receiverID)??m.ballTo) : m.ballTo;
  const start=stationary ? endBall : m.ballFrom;
  const frame=[begin,end,stationary?10:tenth(m.travel),stationary?0:tenth(m.delay),
    indices.get(src)??-1,indices.get(dst)??-1,tenth(start.x),tenth(start.y),tenth(endBall.x),tenth(endBall.y)];
  for(let i=0;i<m.to.length;i++){
    const to=m.to[i],from=stationary ? to : m.from[i],index=indices.get(to.id);
    frame.push(to.keeper ? -index-1 : index,tenth(from.x),tenth(from.y),tenth(to.x),tenth(to.y));
  }
  // A halftime substitution splits the static interval at the actual command time.
  const previous=track.frames.at(-1);
  if(previous?.[0]===begin)track.frames.pop();
  else if(previous&&previous[1]>begin)previous[1]=begin;
  track.frames.push(frame);
}
// Game events are committed at the end of their time segment, independent of render cadence.
function advance(s,now){
  const target=Math.max(s.elapsed,Math.floor(now-s.start));
  while(s.phase!=='final'&&s.phase!=='abandoned'){
    if(s.next>target)break;
    if(s.next>s.elapsed){
      if(s.replayPitch&&s.phase==='playing')recordPitch(s,s.elapsed,s.next);
      const dt=s.next-s.elapsed;s.elapsed=s.next;
      if(s.phase==='playing'){
        s.play+=dt;s.inHalf+=dt;
        if(s.fitnessVersion===1)recordExertion(s,dt);
        for(const t of s.teams)for(const id of t.ids)if(id){const p=t.squad[id];p.played+=dt;p.stats.minutes=Math.min(90,Math.ceil(p.played/60))}
        const waiting=s.referee?.waiting;
        if(waiting){s.referee.lost+=dt;s.referee.delay-=dt;s.referee.waiting=false}
        if(s.pendingCard){finishCard(s);if(s.phase==='abandoned')break}
        if(s.incidents&&!waiting){sampleInjuries(s,dt);if(s.phase==='abandoned')break}
      }
    }
    if(s.phase==='break'){
      if(s.fitnessVersion===1)for(const team of s.teams)for(const id of team.ids)if(id){
        const f=team.squad[id].fitness;
        f.burst*=.02;f.sustained*=.94;
      }
      s.phase='playing';s.half=2;s.inHalf=0;s.added=null;s.stoppages=0;s.side=1;s.owner=s.teams[1].ids.filter(Boolean).at(-1);s.assist=null;s.restart=null;
      if(s.referee)s.referee={lost:0,delay:0,waiting:false};
      if(s.passRestart)delete s.passRestart;
      const ball=pos(52.5,34),players=s.teams.flatMap((_,i)=>anchors(s,i,ball,s.elapsed));Object.assign(players.find(p=>p.id===s.owner),ball);
      s.motion={begin:s.elapsed,end:s.elapsed,from:players,to:players,ballFrom:ball,ballTo:ball,travel:1,delay:0};addEvent(s,'second',1,s.owner);
    }
    if(s.referee?.lastKick&&s.restart!=='penalty'){
      // Law 7.4: the kick is complete. There is no celebration allowance or subsequent kickoff.
      s.referee.delay=0;s.deadAfter=false;
    }
    if(s.deadAfter){stoppage(s);s.deadAfter=false}
    if(s.referee){
      if(s.inHalf>=2700&&s.added===null){
        const minimum=Math.floor(s.referee.lost/60);
        s.added=minimum*60;addEvent(s,'addedTime',-1);
        Object.assign(s.events.at(-1),{minimum,added:0});
      }
      if(s.referee.delay>0){holdForRestart(s);continue}
      s.halfEnd=2700+(s.inHalf>=2700?s.referee.lost:0);
    }else{
      if(s.inHalf>=2700&&s.added===null)s.added=60*clamp(Math.round((s.stoppages+(s.half===1?45:120))/60),1,9);
      s.halfEnd=2700+(s.added||0);
    }
    if(s.inHalf>=s.halfEnd&&s.restart==='penalty'){
      s.referee.lastKick=true;s.halfEnd=s.inHalf+4;
    }else if(s.inHalf>=s.halfEnd){
      if(s.half===2){s.phase='final';addEvent(s,'full',-1);break}
      s.phase='break';addEvent(s,'half',-1);stoppage(s);s.next=s.elapsed+900;
      if(s.replayPitch)recordPitch(s,s.elapsed,s.next,true);
      if(target<s.next)break;
      continue;
    }
    action(s);
  }
  return s;
}
function table(clubs,rows){
  const map=new Map(clubs.map(c=>[c.id,{club:c.id,gp:0,w:0,d:0,l:0,gf:0,ga:0,gd:0,pts:0,form:''}]));
  const played=rows.filter(f=>f.status==='final'&&f.score?.length===2).sort((a,b)=>(a.kickoff||Date.parse(a.day)/1000||0)-(b.kickoff||Date.parse(b.day)/1000||0)||a.id.localeCompare(b.id));
  for(const f of played)for(const [i,key] of [f.home,f.away].entries()){
    const t=map.get(key);if(!t)continue;const gf=f.score[i],ga=f.score[1-i],res=gf>ga?'w':gf<ga?'l':'d';
    t.gp++;t[res]++;t.gf+=gf;t.ga+=ga;t.gd=t.gf-t.ga;t.pts+=res==='w'?3:res==='d'?1:0;t.form=(t.form+res.toUpperCase()).slice(-5);
  }
  const groups=new Map();for(const t of map.values()){if(!groups.has(t.pts))groups.set(t.pts,[]);groups.get(t.pts).push(t.club)}
  function mini(row){let p=0,d=0;const peers=groups.get(row.pts);
    if(peers.some(h=>peers.some(a=>h!==a&&!played.some(f=>f.home===h&&f.away===a))))return [0,0];
    for(const f of played){if(!peers.includes(f.home)||!peers.includes(f.away)||![f.home,f.away].includes(row.club))continue;
      const i=Number(f.away===row.club),v=f.score[i]-f.score[1-i];p+=v>0?3:v===0?1:0;d+=v}
    return [p,d];
  }
  return Array.from(map.values()).map(t=>({...t,mini:mini(t)})).sort((a,b)=>b.pts-a.pts||b.mini[0]-a.mini[0]||b.mini[1]-a.mini[1]||b.gd-a.gd||b.gf-a.gf||a.club.localeCompare(b.club)).map((r,i)=>({...r,rank:i+1}));
}
// Post-match rating of one player's report row, out of 10 (one decimal), or null when the
// player had under 15 minutes and no decisive event. Read from the row's own counts, so
// matches saved by older versions are rated too. Everything is measured against a usual
// match of the same line (ratingUsual: weighted actions per 90 minutes over a simulated
// season), so 6.6 is an ordinary match in every position; the spread follows the spread
// of real Serie A match marks (Tests/match-rating.test.mjs).
const ratingWeights={
  GK:{goals:1.2,assists:.7,saves:.27,claims:.08,conceded:-.42},
  DF:{goals:1.1,assists:.7,keyPasses:.12,tackles:.09,interceptions:.09,clearances:.06,aerialWon:.05,recoveries:.02,concededOnPitch:-.3},
  MF:{goals:1.1,assists:.75,keyPasses:.16,onTarget:.1,tackles:.09,interceptions:.08,clearances:.04,aerialWon:.03,recoveries:.03,dribbleAttempts:.04,concededOnPitch:-.15},
  FW:{goals:1.1,assists:.75,keyPasses:.17,onTarget:.16,tackles:.07,interceptions:.05,aerialWon:.06,recoveries:.03,dribbleAttempts:.06,crosses:.03,concededOnPitch:-.08}};
const ratingCosts={ownGoals:-1,yellow:-.25,red:-1.3,fouls:-.05,offsides:-.05};
const ratingUsual={GK:.37,DF:.25,MF:.61,FW:.73};
const ratingDecisive=['goals','assists','red','ownGoals'];
function ratingValue(row,role){
  const v=k=>Number.isFinite(row.stats?.[k])?row.stats[k]:0;let total=0;
  for(const weights of [ratingWeights[role],ratingCosts])for(const k in weights)total+=weights[k]*v(k);
  // Chances wasted, and passing accuracy once there are enough passes to judge.
  total-=.35*Math.max(0,v('simXG')-v('goals'));
  if(role!=='GK'&&v('passes')>0)total+=2*(v('completed')/v('passes')-.84)*Math.min(1,v('passes')/30);
  return total;
}
function matchRating(row){
  const minutes=row?.stats?.minutes;
  if(!row||row.appeared===false||!Number.isFinite(minutes)||minutes<=0)return null;
  if(minutes<15&&!ratingDecisive.some(k=>row.stats[k]>0))return null;
  const role=ratingWeights[row.role]?row.role:'MF';
  return Math.round(10*clamp(6.6+ratingValue(row,role)-ratingUsual[role]*minutes/90,3,10))/10;
}
function report(s){return s.teams.flatMap(t=>Object.values(t.squad).filter(p=>p.appeared||t.bench.includes(p.id)).map(p=>{
  const row={id:p.id,en:p.en,zh:p.zh,ja:p.ja,number:p.number,role:p.role,club:t.club,stats:p.stats,started:p.started,appeared:p.appeared,entered:p.entered,exited:p.exited};
  if(p.injury)row.injury=p.injury;
  if(s.reportNameVersion===2&&p.zhHant)row.zhHant=p.zhHant;
  if(p.fitness&&p.appeared){
    row.fitnessAtEntry=Math.round(100*(1-p.fitness.startLoad));row.fitnessAtExit=matchFitness(p);
    row.fitnessHistory=p.fitness.historyKnown;
  }
  return row;
}))}
// A trained decision policy can arrive after release (Tools/publish-policy.mjs). It is
// data only: numbers for known engine parameters, each inside a safe range. Anything
// else is refused and the bundled parameters stay in use. Matches already started
// keep the parameters frozen into their state.
// Level 2: set pieces (corners, direct and crossed free kicks).
// Level 3: shot choice by chance quality, rebounds, late runs, receiver tackles.
// Level 5: team-centred player abilities (model.abilityModel); the scales are tuned with them.
// Level 6: the decision network reads the last four actions; own-box priority (block.box).
// Level 7: keepers claim balls into the box (block.box.GK), the midfield screen in front of
// the box (block.screen) and wide players tracking back (block.track).
// Level 8: the stronger side controls the game (strengthResponse.dominance) and shot
// response may go below .3 (territory now carries part of the edge).
// Level 10: shooting, passing and dribbling choices learned from tracking data (model.decisionModel).
// Level 11: the movement and decision models travel with the policy (movement, decisions, shapes), and it
// may bring trained nets for both (nets.movement, nets.choice; see loadNet).
const policyLevel=11;
const tuneBounds={cap:[6,9.5],mates:[1,6],men:[.5,4],lead:[0,2.5]};
// Numbers of a policy laid over those of the bundled model: only what is there already, same sizes, sane values.
function laidOver(base,over,limit){
  if(Array.isArray(base))return Array.isArray(over)&&over.length===base.length&&over.every((v,i)=>typeof base[i]==='number'&&typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=limit)?[...over]:null;
  if(typeof base==='number')return typeof over==='number'&&Number.isFinite(over)&&Math.abs(over)<=limit?over:null;
  if(!base||typeof base!=='object'||!over||typeof over!=='object'||Array.isArray(over))return null;
  const out={...base};
  for(const [k,v] of Object.entries(over)){if(!Object.hasOwn(base,k)||k==='version')return null;const x=laidOver(base[k],v,limit);if(x===null)return null;out[k]=x}
  return out;
}
// Level 9: forecast and match-day models travel with the policy (bounds for each number).
const level9Bounds={
  variance:{tempo:[0,.5],form:[0,.5]},
  selection:{share:[0,.3],load:[0,.5]},
  availability:{own:[-.25,0],opponent:[0,.25],centre:[0,5],cap:[0,.6]},
  lineup:{k:[0,.6],cap:[0,.6]},
  mood:{crowdMood:[0,.2]}};
const policyBounds={tempoOffset:[0,6],shotScale:[.1,2],boxShotScale:[.2,3],carryScale:[.3,4],riskWeight:[.2,8],
  successSkill:[0,10],successRisk:[0,5],lengthBias:[-2,3],crossBias:[-2,8],offsideWeight:[.01,1.5],successShift:[-2,2],
  boxBias:[-4,2],valueWeight:[-2,4],valueSkill:[0,10],foulRate:[.005,.1],foulBoxRate:[.0002,.08],cardRate:[.03,.4],
  savedMissRate:[.05,.6],carryRisk:[0,.2],shotDF:[.3,4],shotMF:[.1,4],
  cornerClear:[0,.9],cornerSave:[0,.9],cornerMiss:[0,.6],cornerWin:[.02,.9],cornerDF:[.3,6],freeKickShot:[0,1],freeKickCross:[0,1]};
const strengthBounds={shotResponse:[-.5,4],finishResponse:[.1,3],finishScale:[.3,1.5]};
const dominanceBounds={pass:[-.2,.8],advance:[-.2,.4],long:[-.6,.3],carry:[-.5,.8],foul:[-.5,1]};
// Level 4: a policy may also carry play-type tactics (rebounds, who arrives in the box,
// long shots, headers, how won balls are counted), tuned with the learned network.
const tacticsBounds={parry:[0,1],blockSpill:[0,1],boxForward:[-2,2],boxMidfield:[-2,2],lateRuns:[0,2],outsideShot:[.3,3],
  receiverDuel:[0,15],straightRed:[0,.01],highHeader:[.3,4],lowHeader:[0,3],landingRecovery:[0,1],
  longShotAppetite:[0,.5],boxFree:[0,1.5],penaltyBase:[.6,.85],freeKickOdds:[.3,2],lateOpen:[0,1],lateShots:[0,1],overlap:[0,1],wideInside:[0,.8],crossTrait:[0,6],overlapTrait:[0,4],insideTrait:[0,4],foulStyle:[0,2.5],percentileHabit:[0,1],percentileFouls:[0,1]};
// A downloaded network must have exactly the shapes netInput/netTrunk/netDest read
// (37 inputs, or 37 plus event history; 12 pass features), finite weights, and stay small enough for the phone.
function validNet(N){
  const num=v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e3;
  const mat=(m,r,c)=>Array.isArray(m)&&m.length===r&&m.every(row=>Array.isArray(row)&&row.length===c&&row.every(num));
  const vec=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(num);
  // 37 inputs, plus 7 per remembered action (1 to 4) for nets with event history (policy level 6).
  const n=N?.features?.length,hk=(n-37)/7;
  if(!N||N.format!==1||!Array.isArray(N.features)||!(n===37||Number.isInteger(hk)&&hk>=1&&hk<=4)||!Array.isArray(N.trunk)||!N.trunk.length||N.trunk.length>4)return false;
  let width=n,params=0;
  for(const L of N.trunk){const out=L?.b?.length;if(!(out>0&&out<=256)||!mat(L.w,width,out)||!vec(L.b,out))return false;params+=width*out+out;width=out}
  const d=N.dest,k=d?.b?.length;
  if(!mat(N.action?.w,width,3)||!vec(N.action.b,3)||!(k>0&&k<=128)||!mat(d.A,width,k)||!vec(d.b,k)||!mat(d.B,12,k)||!vec(d.v,k)||!vec(d.lin,12))return false;
  return params+width*(3+k)<=60000;
}
const instructionBounds={shotOwn:[-.3,.4],shotAllowed:[-.3,.4],tempoShots:[-.2,.3],finishOwn:[-.2,.2],finishAllowed:[-.2,.3],pressSpace:[-.2,.3],pressFouls:[-.5,.8],
  pressPass:[-.05,.1],tempoPass:[-.05,.1],tempoTime:[-.2,.5],cross:[-1,2],wide:[-.5,1],direct:[-.5,1],caution:[-.3,.5],pressLoad:[0,1],tempoLoad:[0,.5],pressShots:[-.3,.4],tempoCross:[-1.5,1],pressCross:[-1,1.5]};
const blockBounds={follow:[0,1.2],pull:[0,1],floor:[0,40],push:[-1,1.5],box:[-1,1],track:[0,1],screen:[-1.5,1.5],press:[-1.5,1.5]};
const structuredCloneSkill=S=>Object.fromEntries(['GK','DF','MF','FW'].map(r=>[r,{...S[r]}]));
function withPolicy(base,policy){
  const pm=base?.processModel,engine=policy?.engine,bundled=pm?.selfPlay?.version??0;
  if(!pm||policy?.format!==1||!Number.isInteger(policy.version)||policy.version<=bundled||!(policy.requires<=policyLevel))return null;
  if(!engine||typeof engine!=='object'||!Object.keys(engine).length)return null;
  for(const [k,v] of Object.entries(engine)){
    const range=policyBounds[k];
    if(!range||typeof v!=='number'||!Number.isFinite(v)||v<range[0]||v>range[1])return null;
  }
  // How strongly the pre-match forecast drives chances, trained together with the process.
  const strength=policy.strength??{};
  if(typeof strength!=='object')return null;
  for(const [k,v] of Object.entries(strength)){
    // Level 8: how much of the forecast edge shows as control of the game (strengthPlan dom).
    if(k==='dominance'){if(!v||typeof v!=='object'||!Object.keys(v).length)return null;
      for(const [d,x] of Object.entries(v)){const b=dominanceBounds[d];if(!b||typeof x!=='number'||!Number.isFinite(x)||x<b[0]||x>b[1])return null}continue}
    const range=strengthBounds[k];
    if(!range||typeof v!=='number'||!Number.isFinite(v)||v<range[0]||v>range[1])return null;
  }
  const tactics=policy.tactics??{};
  if(typeof tactics!=='object'||Object.keys(tactics).length&&!base.playTypes?.tactics)return null;
  for(const [k,v] of Object.entries(tactics)){
    const range=tacticsBounds[k];
    if(!range||typeof v!=='number'||!Number.isFinite(v)||v<range[0]||v>range[1])return null;
  }
  // Level 4: a policy may also replace the learned network and the defensive block.
  if(policy.net!==undefined&&!validNet(policy.net))return null;
  const block=policy.defence?.block;
  if(policy.defence!==undefined){
    if(!block||!base.defenceModel)return null;
    for(const part of ['follow','pull','floor','push','box','track','screen','press']){if(part!=='follow'&&part!=='pull'&&block[part]===undefined)continue;
      if(part==='track'&&block.track.floor!==undefined&&!(block.track.floor>=0&&block.track.floor<=40))return null;
      if(part==='box'&&block.box.GK!==undefined&&!(block.box.GK>=-1&&block.box.GK<=0))return null;
      for(const r of ['DF','MF','FW']){const v=block[part]?.[r],[lo,hi]=blockBounds[part];if(typeof v!=='number'||!Number.isFinite(v)||v<lo||v>hi)return null}}
  }
  // Learned set pieces: corner roles and first-contact rates, free-kick shot shares and goal model.
  const sp=policy.setPieces;
  if(sp!==undefined){
    const unit=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1,c=sp?.corner,k=sp?.freeKick;
    if(!base.setPieces||!c||!k||!['DF','MF','FW'].every(r=>unit(c.roles?.[r]))||c.finish!==undefined&&!['DF','MF','FW'].every(r=>c.finish[r]>=0&&c.finish[r]<=3)||!unit(c.firstShot)||!unit(c.header)
      ||!Array.isArray(k.bands)||!Array.isArray(k.direct)||k.bands.length!==k.direct.length||!k.bands.every(v=>typeof v==='number'&&v>=60&&v<=105)||!k.direct.every(unit)
      ||!(k.xg?.intercept>=-4&&k.xg.intercept<=1)||!(k.xg?.dist>=-.3&&k.xg.dist<=0))return null;
  }
  // Level 5: how far each squad's abilities are centred, and the reference ability per role.
  const ab=policy.ability;
  if(ab!==undefined){
    const unit=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1;
    if(!base.abilityModel||!ab||typeof ab!=='object'||ab.centre!==undefined&&!unit(ab.centre)||ab.centreSkill!==undefined&&!unit(ab.centreSkill)||ab.basis!==undefined&&ab.basis!=='starters'&&ab.basis!=='squad')return null;
    if(ab.skill!==undefined&&!(ab.skill&&['GK','DF','MF','FW'].every(r=>['pass','finish','keeper','rating','work'].every(k=>unit(ab.skill[r]?.[k])))))return null;
  }
  // Level 7: what team instructions do, fitted on real matches replayed with each side's own style.
  const ie=policy.instructions;
  if(ie!==undefined){
    if(!base.instructionEffects||!ie||typeof ie!=='object')return null;
    for(const [k,v] of Object.entries(ie)){const b=instructionBounds[k];if(!b||typeof v!=='number'||!Number.isFinite(v)||v<b[0]||v>b[1])return null}
  }
  const l9={};
  for(const [section,bounds] of Object.entries(level9Bounds)){
    const v=policy[section];if(v===undefined)continue;
    if(!v||typeof v!=='object'||!Object.keys(v).length)return null;
    for(const [k,x] of Object.entries(v)){const b=bounds[k];if(!b||typeof x!=='number'||!Number.isFinite(x)||x<b[0]||x>b[1])return null}
    l9[section]={...v};
  }
  // Level 11: how players move and choose, and the nets that do it better.
  const l11={};
  if(policy.movement!==undefined){
    const {tune,...rows}=policy.movement??{};if(!base.movementModel)return null;
    const laid=laidOver(base.movementModel,rows,20);if(!laid)return null;
    // Shares of the variation: outside 0..1 their square roots would leave the players without a place.
    const spread=laid.variation;if(spread&&(['shared','persist'].some(k=>!(spread[k]>=0&&spread[k]<=1))||!(spread.scale>=0)))return null;
    if(tune!==undefined&&!(tune&&typeof tune==='object'&&Object.entries(tune).every(([k,v])=>{const b=tuneBounds[k];return b&&typeof v==='number'&&v>=b[0]&&v<=b[1]})))return null;
    l11.movementModel={...laid,...(tune?{tune:{...tune}}:{})};
  }
  if(policy.decisions!==undefined){const laid=base.decisionModel&&laidOver(base.decisionModel,policy.decisions,20);if(!laid||laid.live!==base.decisionModel.live)return null;l11.decisionModel=laid}
  if(policy.shapes!==undefined){const laid=base.shapeModel&&laidOver({goals:base.shapeModel.goals,pair:base.shapeModel.pair},policy.shapes,1.5);if(!laid)return null;l11.shapeModel={...base.shapeModel,...laid}}
  if(policy.nets!==undefined){
    const all=policy.nets;if(!base.decisionModel?.live||!all||typeof all!=='object'||!Object.keys(all).length)return null;
    for(const [kind,file] of Object.entries(all))if(!Object.hasOwn(netRows,kind)||!loadNet(kind,file))return null;
    l11.playerNets={...all};
  }
  if(sp?.corner&&['cross','wide','tackle'].some(k=>sp.corner[k]!==undefined&&!(sp.corner[k]>=0&&sp.corner[k]<=.9)))return null;
  const playTypes=Object.keys(tactics).length?{...base.playTypes,tactics:{...base.playTypes.tactics,...tactics}}:base.playTypes;
  const selfPlay={...(pm.selfPlay||{}),version:policy.version,trainedAt:typeof policy.trainedAt==='string'?policy.trainedAt.slice(0,10):undefined,downloaded:true};
  return {...base,...(playTypes?{playTypes}:{}),...(sp?{setPieces:{...base.setPieces,corner:{...sp.corner,roles:{...sp.corner.roles},...(sp.corner.finish?{finish:{...sp.corner.finish}}:{})},freeKick:{bands:[...sp.freeKick.bands],direct:[...sp.freeKick.direct],xg:{...sp.freeKick.xg}}}}:{}),...(block?{defenceModel:{...base.defenceModel,block:{follow:{...block.follow},pull:{...block.pull},...(block.floor?{floor:{...block.floor}}:{}),...(block.push?{push:{...block.push}}:{}),...(block.box?{box:{...block.box}}:{}),...(block.track?{track:{...block.track}}:{}),...(block.screen?{screen:{...block.screen}}:{}),...(block.press?{press:{...block.press}}:{})}}}:{}),
    ...(ab?{abilityModel:{...base.abilityModel,...(ab.centre!==undefined?{centre:ab.centre}:{}),...(ab.centreSkill!==undefined?{centreSkill:ab.centreSkill}:{}),...(ab.basis!==undefined?{basis:ab.basis}:{}),...(ab.skill?{skill:structuredCloneSkill(ab.skill)}:{})}}:{}),
    ...(ie?{instructionEffects:{...base.instructionEffects,...ie}}:{}),
    ...(l9.variance?{matchVariance:{version:1,...l9.variance}}:{}),
    ...(l9.selection?{selectionModel:{version:1,...l9.selection}}:{}),
    ...(l9.availability?{availabilityModel:{version:1,...l9.availability}}:{}),
    ...(l9.lineup&&base.lineupModel?{lineupModel:{...base.lineupModel,...l9.lineup}}:{}),
    ...(l9.mood&&base.personality?{personality:{...base.personality,...l9.mood}}:{}),
    ...l11,
    strengthResponse:{...base.strengthResponse,...strength,...(strength.dominance?{dominance:{...strength.dominance}}:{})},processModel:{...pm,engine:{...pm.engine,...engine},...(policy.net?{net:policy.net}:{}),selfPlay}};
}
g.Engine={pitchMotion,configure:m=>{model=m;for(const [kind,file] of Object.entries(m?.playerNets??{}))loadNet(kind,file)},passTypeOf,shotTypeOf,withPolicy,remember,policyLevel,formations:Object.keys(formations),slots:(shape,layout)=>(layout?customSlots(layout):slots(shape)).map(slot=>({...slot})),normalizeLayout,reshape,windowReason,lineup,ability,playerProfile,applyTraitReferences,fitnessProfile,matchFitness,seasonConsequences,arrival,xG,xT,threatOnPass,offsideLine,interceptPass,kitPair,make,advance,tactics,positionFit,table,report,matchRatings:rows=>rows.map(matchRating),normalizeInstructions,instructionKeys,publicEstimate,lineupEffect};
})(globalThis);

