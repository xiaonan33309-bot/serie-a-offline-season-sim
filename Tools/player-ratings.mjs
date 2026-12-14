// Touchline's own player ratings: an overall score out of 100 and detailed
// attributes for every registered Serie A player, built only from free public
// sources (Tools/build-player-ratings.mjs gathers them):
//   * season statistics from Wikipedia club season articles (this season and the
//     two before it at the same club): appearances, starts, goals, assists, goals
//     conceded for keepers, cards;
//   * Wikidata (CC0): date of birth, height, detailed positions, career
//     appearances and goals by club and for national teams;
//   * the app's own dynamic club ratings (attack and defence).
// Attributes measured by those sources are fitted from them; the rest are
// estimates from the player's detailed position and overall level, and are
// marked as such. Every rating is relative to the current Serie A squads.
//
// The algorithm, per player:
//  1. Evidence per 90 minutes from the seasons, recent seasons counting more, each
//     rate shrunk towards the positional norm by how many minutes stand behind it.
//  2. A latent level Q (z-score) from coach trust (share of the club's league
//     matches started), club strength, international caps, top-flight career
//     appearances, goal involvement against the position norm, and age.
//  3. Each attribute = position archetype + a share of Q + measured evidence,
//     on a 1-100 scale where 65 is a typical Serie A player.
//  4. Overall = position-weighted mean of attributes, rescaled so the league
//     has mean 70 and standard deviation 6 (bounded 45-94).
// Engine values (pass, finish, work, keeper, rating) are derived from the
// attributes and centred so a league-average player plays exactly as before.

export const outfieldAttributes=['finishing','heading','dribbling','passing','vision','crossing','tackling','positioning','aerial','pace','stamina','discipline','experience',
  // Finer skills the match engine uses for its pass and shot types.
  'longShots','power','technique','freeKicks','penalties','longPassing',
  // Finer defending: marking, reading passes, blocking shots, strength in duels,
  // sliding tackles and recovery runs.
  'marking','interceptions','blocking','strength','sliding','recovery',
  // Football Manager-style detail (not in the overall or the engine yet): touch,
  // mental reading of the game and athletic qualities.
  'firstTouch','anticipation','decisions','offTheBall','workRate','bravery','concentration',
  'acceleration','agility','balance','jumping','naturalFitness'];
export const keeperAttributes=['reflexes','handling','distribution','positioning','aerial','discipline','experience',
  // Finer goalkeeping: diving reach, one-on-ones, coming off the line (sweeping),
  // commanding the box on crosses, and long kicking.
  'diving','oneOnOne','sweeping','commanding','kicking',
  'anticipation','decisions','concentration','agility','jumping'];
// Hidden attributes (1-100, league mean 65), as in Football Manager: how steady a
// player's match marks are, how he plays against the top of the table, how many
// positions he covers, how many countries he has played in, how long he stays at
// a club, and how often he loses his head (red cards, cards per foul).
export const hiddenAttributes=['consistency','importantMatches','versatility','adaptability','loyalty','temperament'];
// Which attributes the public sources measure directly (the others are estimates).
// Character (1-100, 65 typical), used by the match engine for how a player acts
// under a score state and with his mood: aggression (fouls, cards), composure
// (finishing and decisions under pressure, mood swings), flair (dribbling,
// risky passes), ambition (shoots rather than passes), leadership (steadies
// team-mates after setbacks) and determination (keeps going when behind).
export const personalityTraits=['aggression','composure','flair','ambition','leadership','determination'];
const characterArchetypes={
  GK:{aggression:-.6,composure:.3,flair:-1,ambition:-1.5,leadership:.4,determination:0},
  CB:{aggression:.6,composure:.2,flair:-.9,ambition:-.8,leadership:.4,determination:.2},
  FB:{aggression:.2,composure:-.1,flair:.1,ambition:-.4,leadership:-.2,determination:.4},
  DM:{aggression:.7,composure:.3,flair:-.5,ambition:-.5,leadership:.4,determination:.4},
  CM:{aggression:.1,composure:.3,flair:.2,ambition:-.1,leadership:.2,determination:.3},
  AM:{aggression:-.4,composure:.1,flair:1,ambition:.5,leadership:-.1,determination:0},
  W:{aggression:-.3,composure:-.2,flair:1.1,ambition:.6,leadership:-.4,determination:.1},
  ST:{aggression:.1,composure:.1,flair:.4,ambition:1.2,leadership:0,determination:.2}};
const measuredBy={finishing:'goals',vision:'assists',discipline:'cards',experience:'career',stamina:'minutes',reflexes:'conceded',aerial:'height',heading:'height'};

// Archetypes by detailed position (slot codes from player-positions.json), in
// z-units relative to a typical Serie A outfield player.
const archetypes={
  GK:{reflexes:.5,handling:.5,distribution:0,positioning:.3,aerial:.4,diving:.4,oneOnOne:.3,sweeping:0,commanding:.3,kicking:0},
  CB:{finishing:-1.2,heading:.9,dribbling:-.8,passing:-.1,vision:-.7,crossing:-1,tackling:1.2,positioning:1.2,aerial:1.1,pace:-.3,stamina:.1,longShots:-.8,power:.2,technique:-.8,freeKicks:-.8,penalties:-.6,longPassing:.3,marking:1.2,interceptions:1,blocking:1.2,strength:.9,sliding:1,recovery:-.1},
  FB:{finishing:-.8,heading:-.2,dribbling:.2,passing:0,vision:-.1,crossing:.9,tackling:.6,positioning:.5,aerial:-.2,pace:.8,stamina:.8,longShots:-.4,power:-.2,technique:-.2,freeKicks:0,penalties:-.4,longPassing:.1,marking:.6,interceptions:.5,blocking:.4,strength:-.1,sliding:.6,recovery:.7},
  DM:{finishing:-.6,heading:.1,dribbling:-.1,passing:.7,vision:.3,crossing:-.4,tackling:.9,positioning:.8,aerial:.2,pace:-.2,stamina:.7,longShots:.1,power:.1,technique:0,freeKicks:-.1,penalties:-.2,longPassing:.8,marking:.8,interceptions:1,blocking:.6,strength:.4,sliding:.8,recovery:.2},
  CM:{finishing:-.2,heading:-.2,dribbling:.3,passing:.8,vision:.7,crossing:.1,tackling:.3,positioning:.2,aerial:-.2,pace:0,stamina:.8,longShots:.3,power:.1,technique:.4,freeKicks:.3,penalties:.1,longPassing:.7,marking:.2,interceptions:.4,blocking:.1,strength:0,sliding:.2,recovery:.3},
  AM:{finishing:.5,heading:-.5,dribbling:.9,passing:.7,vision:1.1,crossing:.4,tackling:-.6,positioning:-.6,aerial:-.6,pace:.3,stamina:.2,longShots:.7,power:.2,technique:1,freeKicks:.9,penalties:.5,longPassing:.2,marking:-.6,interceptions:-.3,blocking:-.6,strength:-.4,sliding:-.6,recovery:0},
  W:{finishing:.5,heading:-.6,dribbling:1.1,passing:.2,vision:.5,crossing:1,tackling:-.5,positioning:-.6,aerial:-.6,pace:1.1,stamina:.4,longShots:.4,power:0,technique:.7,freeKicks:.4,penalties:.3,longPassing:-.3,marking:-.6,interceptions:-.4,blocking:-.7,strength:-.5,sliding:-.5,recovery:.4},
  ST:{finishing:1.2,heading:.7,dribbling:.4,passing:-.2,vision:.1,crossing:-.5,tackling:-.9,positioning:-.9,aerial:.6,pace:.4,stamina:0,longShots:.3,power:.6,technique:.3,freeKicks:.1,penalties:.9,longPassing:-.8,marking:-.9,interceptions:-.7,blocking:-.8,strength:.6,sliding:-.8,recovery:-.1}};
const extraArchetypes={
  CB:{firstTouch:-.5,anticipation:.5,decisions:.1,offTheBall:-1,workRate:.1,bravery:.8,concentration:.4,acceleration:-.5,agility:-.6,balance:-.3,jumping:.9,naturalFitness:0},
  FB:{firstTouch:0,anticipation:.2,decisions:0,offTheBall:-.2,workRate:.5,bravery:.2,concentration:.1,acceleration:.6,agility:.3,balance:.1,jumping:-.2,naturalFitness:.3},
  DM:{firstTouch:.1,anticipation:.5,decisions:.3,offTheBall:-.6,workRate:.6,bravery:.4,concentration:.3,acceleration:-.3,agility:-.2,balance:0,jumping:.1,naturalFitness:.2},
  CM:{firstTouch:.4,anticipation:.2,decisions:.4,offTheBall:0,workRate:.6,bravery:0,concentration:.2,acceleration:0,agility:.1,balance:.2,jumping:-.2,naturalFitness:.3},
  AM:{firstTouch:.6,anticipation:0,decisions:.3,offTheBall:.5,workRate:-.2,bravery:-.4,concentration:-.1,acceleration:.3,agility:.6,balance:.5,jumping:-.5,naturalFitness:0},
  W:{firstTouch:.4,anticipation:-.1,decisions:-.1,offTheBall:.6,workRate:.1,bravery:-.3,concentration:-.2,acceleration:1,agility:.8,balance:.5,jumping:-.5,naturalFitness:.1},
  ST:{firstTouch:.3,anticipation:.2,decisions:0,offTheBall:1.1,workRate:-.2,bravery:.3,concentration:-.1,acceleration:.3,agility:.1,balance:.1,jumping:.5,naturalFitness:0},
  GK:{anticipation:.2,decisions:.2,concentration:.3,agility:.3,jumping:.3}};
for(const [g,x] of Object.entries(extraArchetypes))Object.assign(archetypes[g],x);
const slotGroup={GK:'GK',CB:'CB',LCB:'CB',RCB:'CB',LB:'FB',RB:'FB',LWB:'FB',RWB:'FB',WB:'FB',FB:'FB',DM:'DM',CDM:'DM',CM:'CM',LCM:'CM',RCM:'CM',
  M:'CM',WM:'W',LM:'W',RM:'W',AM:'AM',CAM:'AM',SS:'AM',W:'W',LW:'W',RW:'W',ST:'ST',CF:'ST',F:'ST'};
// Wikidata often records only "Defender" or "Forward": those players get the mean
// of the two archetypes of their line.
const blend=(x,y)=>Object.fromEntries([...new Set([...Object.keys(x),...Object.keys(y)])].map(k=>[k,((x[k]??0)+(y[k]??0))/2]));
archetypes.DF=blend(archetypes.CB,archetypes.FB);archetypes.FW=blend(archetypes.ST,archetypes.W);
// Positions differ clearly: archetype offsets are stretched so a centre-back's
// tackling and a winger's dribbling stand well apart from the other positions.
const positionSpread=1.4;
for(const a of Object.values(archetypes))for(const k of Object.keys(a))a[k]*=positionSpread;
characterArchetypes.DF=blend(characterArchetypes.CB,characterArchetypes.FB);characterArchetypes.FW=blend(characterArchetypes.ST,characterArchetypes.W);
const roleGroup={GK:'GK',DF:'DF',MF:'CM',FW:'FW'};
// Overall weights per group (finishing matters for strikers, tackling for centre-backs, ...).
const weights={
  GK:{reflexes:4,handling:3,distribution:1.5,positioning:2.5,aerial:1.5,discipline:.5,experience:1,diving:1.5,oneOnOne:1.5,sweeping:.8,commanding:1,kicking:.5},
  CB:{tackling:3,positioning:3,aerial:2.5,heading:1.5,passing:1.5,pace:1,stamina:1,discipline:.5,experience:1,dribbling:.3,vision:.3,longPassing:.6,marking:1.5,interceptions:1,blocking:1,strength:1,sliding:.5},
  FB:{tackling:2,positioning:2,pace:2,stamina:2,crossing:2,passing:1.5,dribbling:1,vision:.5,discipline:.5,experience:1,technique:.3,longPassing:.3,marking:.8,recovery:1,interceptions:.5},
  DM:{tackling:2.5,positioning:2.5,passing:2.5,vision:1.2,stamina:2,aerial:.8,pace:.5,discipline:.5,experience:1,longPassing:1.2,technique:.3,interceptions:1.5,marking:.8,strength:.5,sliding:.4},
  CM:{passing:3,vision:2.5,stamina:2,dribbling:1.2,tackling:1.2,positioning:1,finishing:.8,pace:.5,discipline:.5,experience:1,longPassing:1,technique:.6,longShots:.4,interceptions:.5,recovery:.3},
  AM:{vision:3,passing:2.5,dribbling:2.5,finishing:2,pace:1,crossing:.8,stamina:.8,discipline:.3,experience:1,technique:1.2,longShots:.6,freeKicks:.4},
  W:{dribbling:3,pace:2.5,crossing:2,finishing:2,vision:1.5,passing:1.2,stamina:1,discipline:.3,experience:1,technique:1,longShots:.4},
  ST:{finishing:4,heading:1.5,dribbling:1.5,pace:1.5,aerial:1,vision:1,passing:.6,stamina:.6,discipline:.3,experience:1,longShots:.5,power:.4,technique:.5,penalties:.2,strength:.6}};
weights.DF=blend(weights.CB,weights.FB);weights.FW=blend(weights.ST,weights.W);
// Goals and assists per 90 for a typical Serie A player in each group.
const norms={DF:{g:.035,a:.06},FW:{g:.31,a:.13},CB:{g:.04,a:.03},FB:{g:.03,a:.09},DM:{g:.04,a:.06},CM:{g:.08,a:.1},AM:{g:.2,a:.18},W:{g:.22,a:.16},ST:{g:.4,a:.11},GK:{g:0,a:0}};

const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
// Raw overall of a league-level player (latent level 0, no evidence) in a group:
// the part of the raw score that comes from the position archetype alone.
const archetypeRaw=g=>{const w=weights[g],a=archetypes[g];let t=0,n=0;
  for(const [k,x] of Object.entries(w)){t+=x*(65+32*Math.tanh(11*(a[k]??0)/32));n+=x}return t/n};
const mean=a=>a.reduce((x,y)=>x+y,0)/(a.length||1);
const sd=a=>{const m=mean(a);return Math.sqrt(mean(a.map(x=>(x-m)**2)))||1};

export function group(player){
  for(const slot of player.positions||[])if(slotGroup[slot])return slotGroup[slot];
  return roleGroup[player.role]||'CM';
}
function age(birth,asOf){
  const t=Date.parse(birth);return Number.isFinite(t)?(Date.parse(asOf)-t)/(365.25*864e5):null;
}

// input: {asOf:'YYYY-MM-DD', players:[{id,qid,club,role,positions,heightCm,birthDate}],
//   seasons:[{season,weight,stats:{id:{games,starts,goals,assists,conceded,yellow,red,minutes}},clubGames:{club:n}}],
//   career:{id:{apps,goals,caps,nationalGoals}}, clubs:{club:{attack,defence}}}
// Web evidence (Tools/web-evidence.mjs): per concept, z-scores within the player's
// line averaged across the websites that publish it. avgZ averages the concepts a
// player has; a missing concept is simply not evidence.
const avgZ=(z,keys,signs={})=>{const v=keys.filter(k=>Number.isFinite(z?.[k])).map(k=>z[k]*(signs[k]??1));return v.length?v.reduce((a,b)=>a+b,0)/v.length:null};
const webAttribute={
  finishing:[.55,['xg','goals','shotsOnTarget']],heading:[.4,['headedShots','aerialRate']],dribbling:[.65,['dribbles','dribbleRate']],
  passing:[.55,['passAccuracy','passes','lineBreaking']],longPassing:[.55,['longBalls','longAccuracy']],
  marking:[.5,['dribbledPast','duelRate'],{dribbledPast:-1}],interceptions:[.6,['interceptions','recoveries']],blocking:[.6,['blocks','clearances']],
  strength:[.45,['duelRate','aerialRate']],sliding:[.4,['tackles']],technique:[.3,['dribbleRate','passAccuracy']],vision:[.55,['xa','chances','bigChances']],crossing:[.6,['crosses','crossAccuracy']],
  tackling:[.6,['tackles','duelRate','interceptions']],positioning:[.5,['interceptions','blocks','clearances','dribbledPast'],{dribbledPast:-1}],
  aerial:[.6,['aerials','aerialRate']],pace:[.2,['dribbles','touchesInBox']],discipline:[.45,['fouls'],{fouls:-1}],
  reflexes:[.6,['saveRate','goalsPrevented']],diving:[.4,['saveRate']],oneOnOne:[.5,['goalsPrevented','saveRate']],sweeping:[.6,['sweeper']],commanding:[.6,['claims']],kicking:[.5,['longAccuracy','longBalls']],handling:[.4,['claims','saveRate']],distribution:[.5,['longAccuracy','passAccuracy']]};
// The same attributes in EA SPORTS FC's published ratings, used as one more opinion
// whatever the playing time.
const eaAttribute={finishing:['eaFinishing'],heading:['eaHeading'],dribbling:['eaDribbling','eaControl'],passing:['eaShortPass','eaLongPass'],vision:['eaVision'],
  crossing:['eaCrossing'],tackling:['eaTackle'],positioning:['eaAwareness','eaInterceptions','eaGkPositioning'],aerial:['eaJumping','eaHeading','eaStrength'],
  pace:['eaPace'],stamina:['eaStamina'],longShots:['eaLongShots'],power:['eaShotPower'],technique:['eaVolleys','eaControl','eaCurve'],
  freeKicks:['eaFreeKick','eaCurve'],penalties:['eaPenalties'],longPassing:['eaLongPass'],
  marking:['eaAwareness'],interceptions:['eaInterceptions'],blocking:['eaAwareness','eaTackle'],strength:['eaStrength'],sliding:['eaSliding'],recovery:['eaPace','eaStamina'],reflexes:['eaReflexes','eaDiving'],diving:['eaDiving'],oneOnOne:['eaReflexes','eaGkPositioning'],kicking:['eaKicking'],commanding:['eaHandling','eaJumping'],sweeping:['eaGkPositioning'],handling:['eaHandling'],distribution:['eaKicking']};
Object.assign(webAttribute,{
  firstTouch:[.4,['touches','dispossessed'],{dispossessed:-1}],anticipation:[.5,['interceptions','recoveries']],
  decisions:[.4,['passAccuracy','dispossessed','errors'],{dispossessed:-1,errors:-1}],offTheBall:[.55,['touchesInBox','xg']],
  workRate:[.5,['recoveries','defensiveActions','possessionWonFinalThird']],bravery:[.45,['blocks','aerials','duels']],
  concentration:[.5,['errors','dribbledPast'],{errors:-1,dribbledPast:-1}],acceleration:[.2,['dribbles']],jumping:[.4,['aerials','aerialRate']]});
Object.assign(eaAttribute,{firstTouch:['eaControl'],anticipation:['eaReactions'],decisions:['eaReactions','eaComposure'],offTheBall:['eaAttPositioning'],
  workRate:['eaStamina','eaAggression'],bravery:['eaAggression','eaStrength'],concentration:['eaAwareness','eaReactions'],acceleration:['eaAcceleration'],
  agility:['eaAgility'],balance:['eaBalance'],jumping:['eaJumping']});
const eaWeight=.55;
// The overall also carries the player's level directly (market value, ratings,
// coach trust), not only through the attributes it shapes.
const levelWeight=3;
// Level (in Q units before the divisor) taken off a player with no evidence at all.
const unprovenPrior=1.5;
export function buildRatings(input){
  const {players,seasons,career={},clubs={},asOf,web={}}=input;
  const clubZ=(()=>{const ids=Object.keys(clubs),v=ids.map(c=>clubs[c].attack-clubs[c].defence),m=mean(v),s=sd(v);return Object.fromEntries(ids.map((c,i)=>[c,(v[i]-m)/s]))})();
  const rows=players.map(p=>{
    const g=group(p),n=norms[g];
    let minutes=0,starts=0,clubGames=0,goals=0,assists=0,cards=0,reds=0,conceded=0,games=0,keeperMinutes=0,defence=0;
    for(const s of seasons){
      const st=s.stats[p.id];const w=s.weight;
      const cg=s.clubGames?.[p.club]||0;clubGames+=w*cg;
      if(!st)continue;
      minutes+=w*(st.minutes||0);starts+=w*(st.starts??Math.round((st.games||0)*.6));games+=w*(st.games||0);
      goals+=w*(st.goals||0);assists+=w*(st.assists||0);cards+=w*((st.yellow||0)+3*(st.red||0));reds+=w*(st.red||0);
      if(g==='GK'&&st.conceded!=null){conceded+=w*st.conceded;keeperMinutes+=w*(st.minutes||0);defence+=w*(st.minutes||0)*Math.exp(clubs[p.club]?.defence??0)}
    }
    const per90=(x,prior,k)=>(x*90+prior*k)/(minutes+k);
    const goalRate=per90(goals,n.g,900),assistRate=per90(assists,n.a,1200),cardRate=per90(cards,.22,900),redRate=per90(reds,.01,1800);
    const c=career[p.id]||{};
    return {p,g,minutes,games,redRate,trust:clubGames?clamp((starts+2)/(clubGames+6),0,1):null,goalRate,assistRate,cardRate,
      involvement:g==='GK'?0:((goalRate-n.g)/(n.g+.05)+(assistRate-n.a)/(n.a+.05))/2,
      caps:c.caps||0,careerApps:c.apps||0,age:age(p.birthDate,asOf),height:p.heightCm||null,
      // Keepers: conceded per 90 against what the club's defence rating predicts (league mean ~1.35).
      keeperForm:keeperMinutes>0?((defence/keeperMinutes)*1.35*keeperMinutes/90+12)/(conceded+12)-1:0,
      minutesPerGame:games?minutes/games:null};
  });
  const z=(key,list=rows)=>{const v=list.map(r=>r[key]).filter(Number.isFinite),m=mean(v),s=sd(v);return r=>Number.isFinite(r[key])?(r[key]-m)/s:0};
  const zTrust=z('trust'),zInv=z('involvement',rows.filter(r=>r.g!=='GK')),zCaps=(()=>{const f=z('lcaps');return f})();
  for(const r of rows){r.lcaps=Math.log1p(r.caps);r.lapps=Math.log1p(r.careerApps)}
  const zc=z('lcaps'),za=z('lapps'),zh=z('height'),zcard=z('cardRate'),zred=z('redRate'),zmpg=z('minutesPerGame');
  void zCaps;
  const out={};
  for(const r of rows){
    const p=r.p,arch=archetypes[r.g],ageCurve=r.age==null?0:-.06*Math.max(0,24-r.age)**1.2-.05*Math.max(0,r.age-31)**1.3;
    // Evidence weight of the season statistics.
    const ev=r.minutes/(r.minutes+1500);
    const wb=web[p.id],wz=wb?.z||{},wev=wb?.minutes>0?wb.minutes/(wb.minutes+600):0;
    // Market value and average match rating from the web sources lift or lower the level.
    const webLevel=(Number.isFinite(wz.marketValue)?.5*wz.marketValue:0)+(Number.isFinite(wz.matchRating)?.35*wz.matchRating*Math.min(1,wev+.3):0)+(Number.isFinite(wz.publishedRating)?.45*wz.publishedRating:0);
    // A veteran who still plays well is not marked down for age alone.
    const ageLevel=ageCurve*(1-.6*wev*(Number.isFinite(wz.matchRating)&&wz.matchRating>0?1:0));
    // How much stands behind the player at all: league minutes, career
    // appearances, caps, or a market value / published rating from the web. A
    // squad member with none of these (an unproven youth or reserve) does not
    // inherit his club's strength and starts from a reserve-level prior instead
    // of the league average.
    const webProof=Number.isFinite(wz.marketValue)||Number.isFinite(wz.publishedRating)?1.2:0;
    const proof=1-Math.exp(-(r.minutes/450+r.careerApps/15+r.caps/2+webProof));
    const Q=(.9*zTrust(r)*ev+.45*(clubZ[p.club]??0)*(.25+.75*proof)+.4*zc(r)+.25*za(r)+.35*zInv(r)*ev+ageLevel+webLevel-unprovenPrior*(1-proof))/(wb?1.6:1.35);
    const attrs={},measured=[];
    // Soft ceiling: differences stay visible at the top instead of piling up at the cap.
    const scale=v=>Math.round(clamp(65+32*Math.tanh(11*v/32),20,97));
    const names=r.g==='GK'?keeperAttributes:outfieldAttributes;
    for(const a of names){
      let v=(arch[a]??0)+(['diving','oneOnOne','sweeping','commanding','kicking','longShots','power','technique','freeKicks','penalties','longPassing','marking','interceptions','blocking','strength','sliding','recovery',
        'firstTouch','anticipation','decisions','offTheBall','workRate','bravery','concentration','acceleration','agility','balance','jumping','naturalFitness'].includes(a)?.4:.7)*Q;
      if(a==='naturalFitness'){v=(arch[a]??0)+.3*Q+.5*zmpg(r)*ev-(r.age==null?0:.1*Math.max(0,r.age-29));if(ev>.15)measured.push(a)}
      if((a==='acceleration'||a==='agility')&&r.age!=null)v+=-.08*Math.max(0,r.age-27);
      if(a==='finishing'&&r.g!=='GK'){v=arch[a]+.35*Q+ev*1.2*Math.log((r.goalRate+.02)/(norms[r.g].g+.02));if(ev>.15)measured.push(a)}
      if(a==='vision'&&r.g!=='GK'){v=arch[a]+.45*Q+ev*1.0*Math.log((r.assistRate+.02)/(norms[r.g].a+.02));if(ev>.15)measured.push(a)}
      if(a==='discipline'){v=-.9*zcard(r)*ev+.15*Q;if(ev>.15)measured.push(a)}
      if(a==='experience'){v=.55*za(r)+.45*zc(r)+(r.age==null?0:clamp((r.age-25)/6,-1,1)*.5);if(r.careerApps||r.caps)measured.push(a)}
      if(a==='stamina'&&r.g!=='GK'){v=(arch[a]??0)+.4*Q+.5*zmpg(r)*ev-(r.age==null?0:.08*Math.max(0,r.age-30));if(ev>.15)measured.push(a)}
      if((a==='aerial'||a==='heading')&&r.height){v=(arch[a]??0)*.6+.3*Q+.8*zh(r);measured.push(a)}
      if(a==='pace'&&r.age!=null)v+=-.07*Math.max(0,r.age-28);
      if(a==='reflexes'){v=arch[a]+.6*Q+3*r.keeperForm*Math.min(1,ev*2);if(ev>.15)measured.push(a)}
      // The finer skills lean on the broad attribute they belong to.
      const lean={diving:['reflexes',.4],oneOnOne:['reflexes',.35],commanding:['aerial',.4],kicking:['distribution',.5],sweeping:['positioning',.3],marking:['positioning',.4],interceptions:['positioning',.35],blocking:['positioning',.3],sliding:['tackling',.45],recovery:['pace',.45],strength:['aerial',.25],longShots:['finishing',.35],power:['finishing',.2],technique:['dribbling',.4],freeKicks:['crossing',.3],penalties:['finishing',.35],longPassing:['passing',.45]}[a];
      if(lean&&Number.isFinite(attrs[lean[0]]))v+=lean[1]*(Math.atanh(clamp((attrs[lean[0]]-65)/32,-.99,.99))*32/11-(arch[lean[0]]??0));
      const spec=webAttribute[a],webZ=spec&&avgZ(wz,spec[1],spec[2]);
      if(webZ!=null&&wev>.2){v+=spec[0]*wev*webZ;measured.push(a)}
      const eaZ=eaAttribute[a]&&avgZ(wz,eaAttribute[a]);
      if(eaZ!=null){v+=eaWeight*eaZ;measured.push(a)}
      attrs[a]=scale(v);
    }
    // Character from the same evidence: cards for aggression; age, caps and career
    // for composure and leadership; scoring against creating for ambition; the
    // share of matches played in full for determination.
    const ch=characterArchetypes[r.g],years=r.age==null?0:clamp((r.age-26)/6,-1,1.2);
    const shotTaste=r.g==='GK'?0:ev*clamp(Math.log((r.goalRate+.03)/(r.assistRate+.03))-Math.log((norms[r.g].g+.03)/(norms[r.g].a+.03)),-1.5,1.5);
    const personality={
      aggression:ch.aggression+.35*(avgZ(wz,['eaAggression'])??0)+.8*zcard(r)*ev-.15*years+wev*(.4*(avgZ(wz,['fouls'])??0)+.2*(avgZ(wz,['duels'])??0)),
      composure:ch.composure+.35*(avgZ(wz,['eaComposure'])??0)+.35*Q+.3*zc(r)+.35*years-.25*wev*(avgZ(wz,['dispossessed','errors'])??0),
      flair:ch.flair+.25*Q-.2*years+.25*((attrs.dribbling??65)-65)/11+.3*wev*(avgZ(wz,['dribbles','chances'])??0),
      ambition:ch.ambition+.8*shotTaste+.15*Q+.4*wev*(avgZ(wz,['shots'])??0),
      leadership:ch.leadership+.4*zc(r)+.3*za(r)+.45*years+.3*zTrust(r)*ev,
      determination:ch.determination+.35*zmpg(r)*ev+.25*zTrust(r)*ev+.15*Q};
    // Hidden attributes, raw (normalised across the league below).
    const c=career[p.id]||{},hiddenMeasured=[];
    const fz=(keys,signs)=>{const v=avgZ(wz,keys,signs);return v==null?0:v};
    const marked=Number.isFinite(wz.markSpread),big=Number.isFinite(wz.bigMatchMark);
    if(marked)hiddenMeasured.push('consistency');if(big)hiddenMeasured.push('importantMatches');
    const spots=new Set([...(p.positions||[]),...(p.otherPositions||[])].map(x=>slotGroup[x]).filter(Boolean));
    if(spots.size)hiddenMeasured.push('versatility');
    if(c.countries)hiddenMeasured.push('adaptability');if(c.tenureYears!=null)hiddenMeasured.push('loyalty');if(ev>.15)hiddenMeasured.push('temperament');
    const hidden={
      consistency:-.8*fz(['markSpread'])+.15*years+.1*Q,
      importantMatches:.8*fz(['bigMatchMark'])+.2*zc(r)+.1*years+.1*Q,
      versatility:spots.size?Math.log(spots.size):0,
      adaptability:c.countries?Math.log(c.countries)+.1*years:0,
      loyalty:c.tenureYears!=null?.6*Math.log1p(c.tenureYears)-.4*(c.clubsPerYear??0):0,
      temperament:-.7*zred(r)-.3*zcard(r)*ev+.25*years};
    const w=weights[r.g],wsum=Object.values(w).reduce((x,y)=>x+y,0);
    const raw=Object.entries(w).reduce((t,[a,k])=>t+k*(attrs[a]??65),0)/wsum;
    out[p.id]={qid:p.qid||null,group:r.g,raw:raw+levelWeight*Q,attrs,personality,hidden,hiddenMeasured,measured:[...new Set(measured)],
      confidence:+clamp(.25+.5*ev+(r.careerApps?.15:0)+(r.height?.05:0)+(r.age!=null?.05:0),0,1).toFixed(2),
      evidence:{minutes:Math.round(r.minutes),caps:r.caps,careerApps:r.careerApps,proof:+proof.toFixed(2)}};
  }
  // Overall on a league-relative scale: mean 70, sd 6 within each position, so a
  // centre-back is compared with centre-backs and a striker with strikers. A
  // small group (fewer than 25 players, e.g. the generic "DF"/"FW" of players
  // whose sources name only the line) is not normalised on its own: its players
  // are compared with the whole line on the same footing, after taking out what
  // the position archetype alone adds to the raw score.
  const lineOfGroup={GK:'GK',CB:'D',FB:'D',DF:'D',DM:'M',CM:'M',AM:'M',W:'F',ST:'F',FW:'F'};
  const all=Object.values(out),byGroupRaw=new Map();
  for(const o of all){if(!byGroupRaw.has(o.group))byGroupRaw.set(o.group,[]);byGroupRaw.get(o.group).push(o)}
  const big=g=>(byGroupRaw.get(g)?.length||0)>=25;
  for(const [g,list] of byGroupRaw)if(big(g)){
    const m=mean(list.map(o=>o.raw)),s=sd(list.map(o=>o.raw));
    for(const o of list)o.overall=Math.round(clamp(70+6*(o.raw-m)/s,45,94));
  }
  for(const [g,list] of byGroupRaw)if(!big(g)){
    const line=all.filter(o=>lineOfGroup[o.group]===lineOfGroup[g]&&big(o.group));
    const ref=line.length>=25?line:all.filter(o=>lineOfGroup[o.group]===lineOfGroup[g]);
    const rel=o=>o.raw-archetypeRaw(o.group),m=mean(ref.map(rel)),s=sd(ref.map(rel));
    for(const o of list)o.overall=Math.round(clamp(70+6*(rel(o)-m)/s,45,94));
  }
  // Character on a league-relative scale: each trait has mean 65 and sd 10 across
  // all players, so positions keep their differences and a typical player is neutral.
  for(const k of personalityTraits){
    const list=Object.values(out),m=mean(list.map(o=>o.personality[k])),s=sd(list.map(o=>o.personality[k]));
    for(const o of list)o.personality[k]=Math.round(clamp(65+10*(o.personality[k]-m)/s,25,97));
  }
  // Hidden attributes on the same scale; the spread is that of the players the
  // evidence covers, so a player without evidence stays near the middle.
  for(const k of hiddenAttributes){
    const list=Object.values(out),known=list.filter(o=>o.hiddenMeasured.includes(k)),pool=known.length>=20?known:list;
    const m=mean(pool.map(o=>o.hidden[k])),s=sd(pool.map(o=>o.hidden[k]));
    for(const o of list)o.hidden[k]=Math.round(clamp(65+10*(o.hidden[k]-m)/s,25,97));
  }
  // Specialties: what a player is clearly better at than others in his position
  // (at least one standard deviation above the position's mean and 72 or more),
  // at most three, strongest first. The match engine reads the attributes; these
  // tags name them for the player page.
  const tagOf={finishing:'finisher',heading:'aerial',dribbling:'dribbler',vision:'throughBalls',crossing:'crosser',longPassing:'longBalls',longShots:'longShots',
    power:'powerShot',technique:'technique',freeKicks:'freeKicks',penalties:'penalties',pace:'pace',tackling:'tackling',positioning:'reading',marking:'marking',interceptions:'interceptions',blocking:'blocking',strength:'strength',sliding:'sliding',recovery:'recovery',passing:'passing',
    reflexes:'shotStopper',commanding:'commanding',distribution:'distribution',oneOnOne:'oneOnOne',sweeping:'sweeper',diving:'diving',kicking:'kicking'};
  // Finer skills are named only where a source measures them, not from level alone.
  const fine=new Set(['longShots','power','technique','freeKicks','penalties','sliding','recovery','strength']);
  const byGroup=new Map();for(const o of Object.values(out)){const g=lineOfGroup[o.group]==='GK'?'GK':o.group;if(!byGroup.has(g))byGroup.set(g,[]);byGroup.get(g).push(o)}
  for(const list of byGroup.values()){
    const pool=list.length>=15?list:Object.values(out).filter(x=>(x.group==='GK')===(list[0].group==='GK'));
    const stat={};for(const k of Object.keys(tagOf)){const v=pool.map(o=>o.attrs[k]).filter(Number.isFinite);if(v.length)stat[k]=[mean(v),sd(v)]}
    for(const o of list)o.specialties=Object.keys(tagOf).filter(k=>(k in (weights[o.group]||{})||k==='freeKicks'&&o.attrs[k]>=85)&&stat[k]&&Number.isFinite(o.attrs[k])&&o.attrs[k]>=72&&(o.attrs[k]-stat[k][0])/stat[k][1]>=1&&(!fine.has(k)||o.measured.includes(k)))
      .sort((a,b)=>(o.attrs[b]-stat[b][0])/stat[b][1]-(o.attrs[a]-stat[a][0])/stat[a][1]).slice(0,3).map(k=>tagOf[k]);
  }
  // Captain (an estimate): in each squad, the regular player with the most
  // leadership, experience and standing. The engine lets him steady team-mates.
  const clubOf=Object.fromEntries(players.map(p=>[p.id,p.club])),squads=new Map();
  for(const [id,o] of Object.entries(out)){const c=clubOf[id];if(!squads.has(c))squads.set(c,[]);squads.get(c).push(o)}
  // Club captains known from public reporting (2025/26); used while the player is
  // in the squad, otherwise the estimate below decides.
  const knownCaptains={INT:'Lautaro',JUV:'Locatelli',NAP:'Di Lorenzo',ROM:'Pellegrini',ATA:'de Roon',LAZ:'Zaccagni',FIO:'Ranieri'};
  const nameOf=Object.fromEntries(players.map(p=>[p.id,[p.en,p.original].filter(Boolean).join(' ')]));
  for(const [club,name] of Object.entries(knownCaptains)){
    const hit=Object.keys(out).find(id=>clubOf[id]===club&&nameOf[id]?.toLowerCase().includes(name.toLowerCase()));
    if(hit){out[hit].captain=true;squads.delete(club)}
  }
  for(const list of squads.values()){
    const pool=list.filter(o=>o.evidence.minutes>=300),pick=(pool.length?pool:list).reduce((best,o)=>{
      const v=o.personality.leadership+.5*(o.attrs.experience??65)+.3*o.overall+o.evidence.minutes/400;return !best||v>best[0]?[v,o]:best},null);
    if(pick){pick[1].captain=true;pick[1].captainEstimated=true}
  }
  for(const o of Object.values(out)){o.engine=engineValues(o);delete o.raw}
  return out;
}

// Map attributes to the engine's skills, centred on its defaults (pass .8, finish .1,
// keeper .7, rating .5) so a 65-attribute, 70-overall player plays as before.
export function engineValues(o){
  const a=o.attrs,d=v=>(v-65)/11;
  if(o.group==='GK')return {pass:+clamp(.8+.02*d(a.distribution),.72,.88).toFixed(4),keeper:+clamp(.7+.035*(d(a.reflexes)*.6+d(a.handling)*.4),.6,.8).toFixed(4),
    rating:+clamp(.5+.03*(o.overall-70)/6,.3,.8).toFixed(4)};
  return {pass:+clamp(.8+.025*(d(a.passing)*.6+d(a.vision)*.4),.72,.88).toFixed(4),
    finish:+clamp(.1*Math.exp(.12*d(a.finishing)),.06,.16).toFixed(4),
    work:+clamp(.03*(d(a.stamina)*.5+d(a.tackling)*.3+d(a.positioning)*.2),-.08,.08).toFixed(4),
    rating:+clamp(.5+.03*(o.overall-70)/6,.3,.8).toFixed(4)};
}
