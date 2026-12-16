// Gather player evidence from public football websites and reduce it to
// Touchline's own numbers (Tools/web-sources.mjs enforces robots.txt, rate
// limits and no evasion). Sources answered and readable from GitHub Actions:
//   * FotMob player pages (Serie A season statistics, detailed position, height,
//     market value);
//   * Yahoo Sports Serie A individual statistics (qualified leaders).
// Nothing a site published is stored as such. For each concept (shots, tackles,
// aerial duels, ...) the per-90 rates of every source that has it are averaged,
// then turned into a z-score among players of the same line (GK/DF/MF/FW); counts
// that several sources publish (minutes, goals, assists, cards) are averaged.
// Output: Tools/web-evidence.json, read by Tools/build-player-ratings.mjs.
//   node Tools/web-evidence.mjs [--write] [--limit=N]
import fs from 'node:fs';
import '../Touchline/Resources/feeds.js';
import {PoliteClient} from './web-sources.mjs';

const root=new URL('../',import.meta.url),res=f=>JSON.parse(fs.readFileSync(new URL('Touchline/Resources/'+f,root)));
const nextData=html=>{const m=html?.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);try{return m?JSON.parse(m[1]):null}catch{return null}};
export const plain=s=>String(s||'').normalize('NFD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/ø/g,'o').replace(/ł/g,'l').replace(/ı/g,'i').replace(/đ/g,'d').replace(/æ/g,'ae').replace(/ß/g,'ss').replace(/[^a-z0-9 ]+/g,' ').replace(/\s+/g,' ').trim();
const clubAliases={'milano fc':'INT','lombardia fc':'MIL','bergamo calcio':'ATA','ssc napoli':'NAP','ss lazio':'LAZ',internazionale:'INT',inter:'INT',milan:'MIL','ac milan':'MIL',juventus:'JUV',napoli:'NAP',roma:'ROM','as roma':'ROM',atalanta:'ATA',bologna:'BOL',cagliari:'CAG',como:'COM',fiorentina:'FIO',frosinone:'FRO',genoa:'GEN',lazio:'LAZ',lecce:'LEC',monza:'MON',parma:'PAR',sassuolo:'SAS',torino:'TOR',udinese:'UDI',venezia:'VEN',
  int:'INT',mil:'MIL',juv:'JUV',nap:'NAP',rom:'ROM',ata:'ATA',bol:'BOL',cag:'CAG',com:'COM',fio:'FIO',fro:'FRO',gen:'GEN',laz:'LAZ',lec:'LEC',mon:'MON',par:'PAR',sas:'SAS',tor:'TOR',udi:'UDI',ven:'VEN'};
export const clubOf=name=>clubAliases[plain(name)]??clubAliases[plain(name).split(' ').find(w=>clubAliases[w])]??null;

// Detailed positions as FotMob labels them -> Touchline slot codes.
const footOf=v=>{const f=String(v??'').toLowerCase();return /both/.test(f)?'both':/left/.test(f)?'left':/right/.test(f)?'right':null};
const slotOf={GK:'GK',CB:'CB',LB:'LB',RB:'RB',LWB:'LWB',RWB:'RWB',DM:'DM',CDM:'DM',CM:'CM',LM:'LM',RM:'RM',AM:'AM',CAM:'AM',LW:'LW',RW:'RW',ST:'ST',CF:'ST',SS:'AM'};

// Concepts and where each source has them (per 90 unless marked as a rate).
const concepts={
  goals:{fotmob:/^goals$/},shots:{fotmob:/^shots$/,yahoo:'SHO'},shotsOnTarget:{fotmob:/^shotsontarget$/i,yahoo:'SHOG'},xg:{fotmob:/^non_penalty_xg$|^expected_goals$/},
  headedShots:{fotmob:/^headed_shots$/},assists:{fotmob:/^assists$/},xa:{fotmob:/^expected_assists$/},chances:{fotmob:/^chances_created$/},bigChances:{fotmob:/^big_chance_created/},
  passes:{fotmob:/^successful_passes$/,yahoo:'SP'},passAccuracy:{fotmob:/^successful_passes_accuracy$/,yahoo:'SP%',rate:true},
  longBalls:{fotmob:/^long_balls_accurate$/},longAccuracy:{fotmob:/^long_ball_succe+ded_accuracy$/,rate:true},lineBreaking:{fotmob:/^line_breaking_passes$/},
  crosses:{fotmob:/^crosses_succe+ded$/},crossAccuracy:{fotmob:/^crosses_succe+ded_accuracy$/,rate:true},
  dribbles:{fotmob:/^dribbles_succe+ded$/},dribbleRate:{fotmob:/^won_contest_subtitle$/,rate:true},touches:{fotmob:/^touches$/},touchesInBox:{fotmob:/touches_(in_)?opp(osition)?_box/},
  duels:{fotmob:/^duel_won$/},duelRate:{fotmob:/^duel_won_percent$/,rate:true},aerials:{fotmob:/^aerials_won$/},aerialRate:{fotmob:/^aerials_won_percent$/,rate:true},
  tackles:{fotmob:/tackles?_(won|succe)|^tackles?$|headers\.tackles$/,yahoo:'TW'},interceptions:{fotmob:/interception/},recoveries:{fotmob:/recover/},clearances:{fotmob:/clearance/,yahoo:'CLR'},
  blocks:{fotmob:/block/},defensiveActions:{fotmob:/^defensive_actions$/},dispossessed:{fotmob:/^dispossessed$/},errors:{fotmob:/error_led_to_goal/},dribbledPast:{fotmob:/dribbled_past/},possessionWonFinalThird:{fotmob:/poss(ession)?_won_att/},
  fouls:{fotmob:/^fouls(_committed)?$/,yahoo:'FC'},fouled:{fotmob:/was_fouled|fouls_won/,yahoo:'FS'},
  saves:{fotmob:/^saves$/},saveRate:{fotmob:/save_percentage|saves_percent/,rate:true},goalsPrevented:{fotmob:/goals_prevented/},conceded:{fotmob:/goals_conceded/},
  claims:{fotmob:/high_claim/},sweeper:{fotmob:/sweeper/},
  markSpread:{fantavoti:'fanSpread'},bigMatchMark:{fantavoti:'fanBig'},
  eaAcceleration:{ea:'acceleration'},eaAgility:{ea:'agility'},eaBalance:{ea:'balance'},eaReactions:{ea:'reactions'},eaAttPositioning:{ea:'positioning'},
  matchRating:{fotmob:'rating',fantacalcio:'mark',fantavoti:'fanMark'},marketValue:{fotmob:'value',fantacalcio:'price'},
  // EA SPORTS FC's published ratings: one more opinion, put on our scale like the rest.
  publishedRating:{ea:'overall'},eaPace:{ea:'pace'},eaFinishing:{ea:'finishing'},eaHeading:{ea:'headingAccuracy'},eaDribbling:{ea:'dribbling'},eaControl:{ea:'ballControl'},
  eaShortPass:{ea:'shortPassing'},eaLongPass:{ea:'longPassing'},eaVision:{ea:'vision'},eaCrossing:{ea:'crossing'},eaTackle:{ea:'tackle'},eaAwareness:{ea:'defensiveAwareness'},
  eaInterceptions:{ea:'interceptions'},eaJumping:{ea:'jumping'},eaStrength:{ea:'strength'},eaStamina:{ea:'stamina'},eaAggression:{ea:'aggression'},eaComposure:{ea:'composure'},
  eaSliding:{ea:'slidingTackle'},eaLongShots:{ea:'longShots'},eaShotPower:{ea:'shotPower'},eaVolleys:{ea:'volleys'},eaCurve:{ea:'curve'},eaFreeKick:{ea:'freeKickAccuracy'},eaPenalties:{ea:'penalties'},
  eaReflexes:{ea:'gkReflexes'},eaDiving:{ea:'gkDiving'},eaHandling:{ea:'gkHandling'},eaKicking:{ea:'gkKicking'},eaGkPositioning:{ea:'gkPositioning'},
};

async function fotmob(client,log){
  const league=nextData((await client.get('https://www.fotmob.com/leagues/55/stats/serie')).text);
  const teams=league?.props?.pageProps?.table?.[0]?.data?.table?.all||[];
  log('fotmob teams',teams.length);
  const out=[],seen=new Set();
  for(const team of teams){
    const club=clubOf(team.name)??clubOf(team.shortName);if(!club){log('fotmob unknown club',team.name);continue}
    const page=await client.get('https://www.fotmob.com'+team.pageUrl.replace('/overview/','/squad/'));
    if(page.skipped){log('fotmob stopped:',page.skipped);break}
    for(const link of new Set(page.text.match(/\/players\/\d+\/[a-z0-9-]+/g)||[])){
      if(seen.has(link))continue;seen.add(link);
      const r=await client.get('https://www.fotmob.com'+link);
      if(r.skipped){log('fotmob stopped:',r.skipped);return out}
      const d=nextData(r.text)?.props?.pageProps?.data;
      if(!d||d.isCoach)continue;
      const info=Object.fromEntries((d.playerInformation||[]).map(x=>[x.translationKey,x.value]));
      const current=d.statSeasons?.[0]?.tournaments?.[0];
      const league=(d.mainLeague?.leagueId===55?d.mainLeague.stats:[])||[];
      const count=id=>league.find(x=>x.localizedTitleId===id)?.value;
      const rates={};
      if(current?.tournamentId===55)for(const group of d.firstSeasonStats?.statsSection?.items||[])for(const it of group.items||[]){
        const v=it.statFormat==='percent'?Number(it.statValue):it.per90;
        if(Number.isFinite(v))rates[it.localizedTitleId]=v;
      }
      const positions=[d.positionDescription?.primaryPosition,...(d.positionDescription?.positions||[]).map(p=>p.strPosShort)]
        .map(p=>p?.label).filter(Boolean);
      out.push({source:'fotmob',club,name:d.name,birthDate:d.birthDate?.utcTime?.slice(0,10)??null,
        positions:[...new Set((d.positionDescription?.positions||[]).sort((a,b)=>(b.isMainPosition-a.isMainPosition)||(b.occurences-a.occurences)).map(p=>slotOf[p.strPosShort?.label]).filter(Boolean))],
        primary:positions[0]??null,keeper:d.careerHistory?.isKeeper===true,
        heightCm:info.height_sentencecase?.numberValue??null,marketValue:info.transfer_value?.numberValue??null,
        foot:footOf(info.preferred_foot?.key??info.preferred_foot?.fallback),number:info.shirt?.numberValue??null,
        country:info.country_sentencecase?.fallback?{name:String(info.country_sentencecase.fallback),code:(d.playerInformation||[]).find(x=>x.translationKey==='country_sentencecase')?.countryCode??null}:null,
        contractEnd:info.contract_end?.dateValue??null,
        minutes:count('minutes_played')??null,goals:count('goals')??null,assists:count('assists')??null,yellow:count('yellow_cards')??null,red:count('red_cards')??null,
        matchRating:count('rating')??null,rates});
    }
  }
  return out;
}

const entities=t=>t.replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&#(\d+);/g,(_,d)=>String.fromCodePoint(Number(d)))
  .replace(/&amp;/g,'&').replace(/&apos;|&#39;/g,"'").replace(/&quot;/g,'"').replace(/&nbsp;/g,' ');
const cells=row=>[...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>entities(m[1].replace(/<[^>]+>/g,' ')).replace(/\s+/g,' ').trim());
async function yahoo(client,log){
  const r=await client.get('https://sports.yahoo.com/soccer/serie-a/stats/individual/');
  if(r.skipped){log('yahoo',r.skipped);return []}
  const rows=(r.text.split(/<table/i)[1]||'').split(/<tr/i).slice(1),head=cells(rows[0]||'');
  const out=[];
  for(const row of rows.slice(1)){
    const c=cells(row),v=k=>{const i=head.indexOf(k);const n=Number(c[i]);return i>=0&&Number.isFinite(n)?n:null};
    if(!c[0])continue;
    const minutes=v('Mins'),rates={};
    for(const k of ['SHO','SHOG','SP','TW','CLR','FC','FS'])if(minutes>0&&v(k)!=null)rates[k]=v(k)*90/minutes;
    if(v('SP%')!=null)rates['SP%']=v('SP%');
    out.push({source:'yahoo',club:clubOf(c[1]),name:c[0],minutes,goals:v('G'),assists:v('A'),yellow:v('Y'),red:v('R'),rates});
  }
  log('yahoo rows',out.length,'team codes',[...new Set(rows.slice(1).map(r=>cells(r)[1]))].join(' '));
  return out;
}

// Fantacalcio.it: the season table (games with a newspaper mark, average mark,
// goals, assists, cards) and the official game prices (a market-value proxy).
// Names are surnames, so rows match within the club.
const num=x=>{const n=Number(String(x??'').replace(',','.'));return Number.isFinite(n)?n:null};
async function fantacalcio(client,log){
  const out=new Map();
  const table=async(url,read)=>{
    const r=await client.get(url);if(r.skipped){log('fantacalcio',r.skipped);return}
    const rows=(r.text.split(/<table/i)[1]||'').split(/<tr/i).slice(2);let n=0;
    for(const row of rows){
      const c=cells(row).filter(x=>x!=='');if(c.length<4)continue;
      const club=clubOf(c[1]);if(!club)continue;
      // "Martinez L." -> "L. Martinez", the order the shared name matcher expects.
      const name=c[0].replace(/^(.+?)\s+((?:[A-Z][a-z]?\.\s*)+)$/,'$2 $1');
      const key=club+'|'+name;const e=out.get(key)||{source:'fantacalcio',club,name,rates:{}};read(e,c);out.set(key,e);n++;
    }
    log('fantacalcio',url,n,'rows');
  };
  // Calciatore Sq PV MV FM Gol GS Rig RP Ass Amm Esp
  await table('https://www.fantacalcio.it/statistiche-serie-a',(e,c)=>{
    const games=num(c[2]);e.games=games;e.goals=num(c[5]);e.assists=num(c[9]);e.yellow=num(c[10]);e.red=num(c[11]);
    if(games>=3&&num(c[3])!=null)e.rates.mark=num(c[3]);
  });
  // Calciatore Sq QI QA FVM ...
  await table('https://www.fantacalcio.it/quotazioni-fantacalcio',(e,c)=>{const v=num(c[4]);if(v>0)e.price=Math.log(v)});
  return [...out.values()];
}

// Fantacalcio's match marks per round: each player's mark from three independent
// graders (V columns), averaged over every round played this season.
// Mark spread (how much a player's match marks vary, for consistency) and his marks
// against the top of the table (for big matches), from the per-round marks.
export function markShape(e,season){
  const marks=e.marks||[];
  if(marks.length>=5){const m=marks.reduce((a,x)=>a+x.mark,0)/marks.length;e.rates.fanSpread=Math.sqrt(marks.reduce((a,x)=>a+(x.mark-m)**2,0)/marks.length)}
  if(!season||marks.length<5)return;
  const pts={};
  for(const f of season.fixtures||[])if(f.status==='final'&&Array.isArray(f.score)){
    const [h,a]=f.score;pts[f.home]=(pts[f.home]||0)+(h>a?3:h===a?1:0);pts[f.away]=(pts[f.away]||0)+(a>h?3:h===a?1:0);
  }
  const top=new Set(Object.entries(pts).sort((x,y)=>y[1]-x[1]).slice(0,7).map(x=>x[0]));
  const opponent=r=>{const f=(season.fixtures||[]).find(f=>f.round===r&&(f.home===e.club||f.away===e.club));return f?(f.home===e.club?f.away:f.home):null};
  const big=marks.filter(x=>top.has(opponent(x.round))),rest=marks.filter(x=>!big.includes(x));
  if(big.length>=2&&rest.length>=2){const m=a=>a.reduce((t,x)=>t+x.mark,0)/a.length;e.rates.fanBig=(m(big)-m(rest))*Math.sqrt(big.length/(big.length+3))}
}
async function fantavoti(client,log,league){
  const out=new Map(),season=(()=>{const d=new Date(),y=d.getUTCFullYear()-(d.getUTCMonth()<6?1:0);return `${y}-${String((y+1)%100).padStart(2,'0')}`})();
  for(let round=1;round<=38;round++){
    const r=await client.get(`https://www.fantacalcio.it/voti-fantacalcio-serie-a/${season}/${round}`);
    if(r.skipped){log('fantavoti',r.skipped);break}
    let n=0;
    for(const row of r.text.split(/<tr/i).slice(1)){
      const link=row.match(/href="[^"]*\/squadre\/([^/"]+)\/[^"]+"[^>]*>\s*<span>([^<]+)<\/span>/);if(!link)continue;
      const club=clubOf(link[1].replace(/-/g,' '));if(!club)continue;
      const marks=[...row.matchAll(/class="player-grade[^"]*"\s+data-value="([\d.,]+)"/g)].map(m=>parseFloat(m[1].replace(',','.'))).filter(v=>v>=2&&v<=10).slice(0,3);
      if(!marks.length)continue;
      const name=entities(link[2].trim()).replace(/^(.+?)\s+((?:[A-Z][a-z]?\.\s*)+)$/,'$2 $1');
      const key=club+'|'+name,e=out.get(key)||{source:'fantavoti',club,name,sum:0,n:0,games:0,rates:{}};
      const mark=marks.reduce((x,y)=>x+y,0)/marks.length;
      e.sum+=mark;e.games++;(e.marks??=[]).push({round,mark});out.set(key,e);n++;
    }
    log('fantavoti round',round,n,'marks');
    if(!n)break;
  }
  // rounds: every match mark by round, kept for recent-form tests (Tools/experiments/marks-*.mjs).
  for(const e of out.values()){if(e.games>=3)e.rates.fanMark=e.sum/e.games;markShape(e,league);e.rounds=e.marks.map(x=>[x.round,+x.mark.toFixed(2)]);delete e.sum;delete e.n;delete e.marks}
  return [...out.values()];
}

// EA SPORTS FC ratings, one page per Serie A club (the team filter of the public
// ratings page).
async function ea(client,log){
  const base='https://www.ea.com/games/ea-sports-fc/ratings';
  const first=await client.get(base);if(first.skipped){log('ea',first.skipped);return []}
  const group=(nextData(first.text)?.props?.pageProps?.auxData?.defaultLocaleFilters?.teamGroups||[]).find(g=>/serie a/i.test(g.label));
  const out=[];
  for(const team of group?.teams||[]){
    const club=clubOf(team.label);if(!club){log('ea unknown club',team.label);continue}
    const r=await client.get(base+'?team='+team.id);if(r.skipped){log('ea stopped',r.skipped);break}
    for(const it of nextData(r.text)?.props?.pageProps?.ratingDetails?.items||[]){
      const st=Object.fromEntries(Object.entries(it.stats||{}).map(([k,v])=>[k,v?.value]));
      const [m,d,y]=String(it.birthdate||'').split(' ')[0].split('/');
      out.push({source:'ea',club,name:it.commonName||[it.firstName,it.lastName].filter(Boolean).join(' '),
        birthDate:y?`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`:null,
        // EA codes the stronger foot 1 = right, 2 = left (checked against FotMob in the log).
        foot:it.preferredFoot===2?'left':it.preferredFoot===1?'right':footOf(it.preferredFoot),
        weakFoot:Number.isInteger(it.weakFootAbility)?it.weakFootAbility:null,
        heightCm:Number(String(it.height||'').replace(/\D+/g,''))||null,
        positions:[...new Set([it.position?.shortLabel,...(it.alternatePositions||[]).map(a=>a.shortLabel)].map(x=>slotOf[x]).filter(Boolean))],
        country:it.nationality?.label?{name:it.nationality.label,code:null}:null,
        rates:{...st,overall:it.overallRating,pace:(st.acceleration+st.sprintSpeed)/2,tackle:(st.standingTackle+st.slidingTackle)/2}});
    }
  }
  log('ea rows',out.length);
  return out;
}

// Which registered player a source row is: same club, then the shared name matcher,
// then birth date with a shared surname token.
export function matchRow(row,byClub,births){
  // A source whose club codes we do not know: match the name across the league, uniquely.
  if(!row.club)return Feeds.matchPlayer(row.name,[...byClub.values()].flat());
  const squad=byClub.get(row.club)||[];if(!squad.length)return null;
  const hit=Feeds.matchPlayer(row.name,squad);
  if(hit){
    // A known birth date that disagrees rules the match out; a match on a shared
    // first name only (no common surname) needs the birth date to agree.
    const born=births[hit.qid];
    if(row.birthDate&&born&&born!==row.birthDate)return null;
    const last=plain(row.name).split(' ').at(-1),names=[hit.en,hit.original].map(n=>plain(n).split(' '));
    if(names.some(t=>t.includes(last))||row.birthDate&&born===row.birthDate)return hit;
    return null;
  }
  // Surname-only sources ("De Bruyne", "A. Gudmundsson"): the registered full name ends with it.
  const tail=plain(row.name).replace(/^([a-z] )+/,'');
  if(tail.length>2){const ends=squad.filter(p=>[p.en,p.original].some(n=>{const f=plain(n);return f===tail||f.endsWith(' '+tail)}));if(ends.length===1)return ends[0]}
  const tokens=new Set(plain(row.name).split(' ').filter(t=>t.length>2));
  const named=squad.filter(p=>[p.en,p.original].some(n=>plain(n).split(' ').some(t=>tokens.has(t))));
  if(row.birthDate){const born=named.filter(p=>births[p.qid]===row.birthDate);if(born.length===1)return born[0]}
  return null;
}

const mean=a=>a.reduce((x,y)=>x+y,0)/(a.length||1);
// Plain facts about a player (stronger foot, weaker-foot use 1–5, height, date of birth, nationality, shirt number,
// contract, positions), FotMob first and EA SPORTS FC where FotMob has none. Facts,
// not anyone's published statistics, so they are kept as they are.
export function profileOf(sources){
  const f=sources.fotmob||{},ea=sources.ea||{},pick=(...v)=>v.find(x=>x!=null&&x!==''&&!(Array.isArray(x)&&!x.length))??null;
  const o={positions:pick(f.positions,ea.positions),foot:pick(f.foot,ea.foot),weakFoot:ea.weakFoot??null,
    heightCm:pick(f.heightCm,ea.heightCm),birthDate:pick(f.birthDate,ea.birthDate),country:pick(f.country,ea.country),number:f.number??null,
    contractEnd:f.contractEnd??null};
  for(const k of Object.keys(o))if(o[k]==null)delete o[k];
  return o;
}
const sdOf=a=>{const m=mean(a);return Math.sqrt(mean(a.map(x=>(x-m)**2)))||1};
// One source's value of a concept for a row (per 90, a rate, a mark or a log price).
function sourceValue(row,spec){
  const key=spec[row.source];if(!key)return null;
  if(key==='rating')return Number.isFinite(row.matchRating)?row.matchRating:null;
  if(key==='value')return row.marketValue>0?Math.log(row.marketValue):null;
  if(key==='price')return Number.isFinite(row.price)?row.price:null;
  if(typeof key==='string')return Number.isFinite(row.rates[key])?row.rates[key]:null;
  const k=Object.keys(row.rates).find(k=>key.test(k));return k?row.rates[k]:null;
}
// Our own combination: every source is first put on its own scale (a z-score
// among the players of the same line that it covers, minimum playing time
// applied); a source that only lists leaders (under 100 players) is put on the
// scale of the largest source of the same concept instead, since a leaders list
// has no typical player. The z-scores of all sources are then averaged.
export function reduceEvidence(rows,players,births){
  const byClub=new Map();for(const p of players){if(!byClub.has(p.club))byClub.set(p.club,[]);byClub.get(p.club).push(p)}
  const per={},line=new Map(players.map(p=>[p.id,p.role||'MF']));
  for(const row of rows){
    const p=matchRow(row,byClub,births);if(!p)continue;
    (per[p.id]??={id:p.id,sources:{}}).sources[row.source]=row;
  }
  const avg=(e,k)=>{const v=Object.values(e.sources).map(s=>s[k]).filter(Number.isFinite);return v.length?mean(v):null};
  const out={};
  for(const e of Object.values(per)){
    const f=e.sources.fotmob;
    out[e.id]={sources:Object.keys(e.sources).sort(),minutes:avg(e,'minutes'),goals:avg(e,'goals'),assists:avg(e,'assists'),yellow:avg(e,'yellow'),red:avg(e,'red'),
      positions:f?.positions?.length?f.positions:(e.sources.ea?.positions||[]),heightCm:f?.heightCm??e.sources.ea?.heightCm??null,
      profile:profileOf(e.sources),z:{},...(e.sources.fantavoti?.rounds?.length?{marks:e.sources.fantavoti.rounds}:{})};
  }
  const playing=(id,src)=>{const s=per[id].sources[src];if(src==='ea')return true;return src==='fantacalcio'?(s.games??0)>=3:(s.minutes??out[id].minutes??0)>=270};
  for(const [concept,spec] of Object.entries(concepts)){
    const sources=Object.keys(spec).filter(k=>k!=='rate');
    const zs={};
    for(const role of ['GK','DF','MF','FW']){
      const ids=Object.keys(per).filter(id=>line.get(id)===role);
      const stats={};
      for(const src of sources){
        const pool=ids.filter(id=>per[id].sources[src]&&(concept==='marketValue'||playing(id,src))).map(id=>[id,sourceValue(per[id].sources[src],spec)]).filter(x=>x[1]!=null);
        stats[src]={pool,m:mean(pool.map(x=>x[1])),sd:sdOf(pool.map(x=>x[1]))};
      }
      const largest=sources.filter(s=>stats[s].pool.length>=8).sort((a,b)=>stats[b].pool.length-stats[a].pool.length)[0];
      for(const src of sources){
        const st=stats[src];if(st.pool.length<8&&!(largest&&largest!==src))continue;
        const scale=st.pool.length<100&&largest&&largest!==src?stats[largest]:st;
        if(scale.pool.length<8)continue;
        for(const [id,v] of st.pool)(zs[id]??=[]).push(Math.max(-3,Math.min(3,(v-scale.m)/scale.sd)));
      }
    }
    for(const [id,list] of Object.entries(zs))out[id].z[concept]=+mean(list).toFixed(2);
  }
  for(const o of Object.values(out))for(const k of ['minutes','goals','assists','yellow','red'])if(o[k]!=null)o[k]=Math.round(o[k]);
  return out;
}

// --shape: print the profile fields of one FotMob player page and one EA item, to
// check the readers below against what the sites publish today.
if(import.meta.url===`file://${process.argv[1]}`&&process.argv.includes('--shape')){
  const client=new PoliteClient({minDelay:3000});
  const league=nextData((await client.get('https://www.fotmob.com/leagues/55/stats/serie')).text);
  const team=league?.props?.pageProps?.table?.[0]?.data?.table?.all?.[0];
  const squad=team&&await client.get('https://www.fotmob.com'+team.pageUrl.replace('/overview/','/squad/'));
  for(const link of [...new Set(squad?.text?.match(/\/players\/\d+\/[a-z0-9-]+/g)||[])].slice(0,2)){
    const d=nextData((await client.get('https://www.fotmob.com'+link)).text)?.props?.pageProps?.data;
    console.log('fotmob',link,'keys',Object.keys(d||{}).join(' '));
    console.log(' playerInformation',JSON.stringify(d?.playerInformation)?.slice(0,1500));
    console.log(' positionDescription',JSON.stringify(d?.positionDescription)?.slice(0,600));
    console.log(' birthDate',JSON.stringify(d?.birthDate),'primaryTeam',JSON.stringify(d?.primaryTeam)?.slice(0,200));
  }
  const first=await client.get('https://www.ea.com/games/ea-sports-fc/ratings');
  const group=(nextData(first.text)?.props?.pageProps?.auxData?.defaultLocaleFilters?.teamGroups||[]).find(g=>/serie a/i.test(g.label));
  const r=group?.teams?.[0]&&await client.get('https://www.ea.com/games/ea-sports-fc/ratings?team='+group.teams[0].id);
  for(const it of (r&&nextData(r.text)?.props?.pageProps?.ratingDetails?.items||[]).slice(0,2)){
    const {stats,...rest}=it;console.log('ea item',JSON.stringify(rest).slice(0,1500));
  }
  process.exit(0);
}

if(import.meta.url===`file://${process.argv[1]}`){
  const log=(...a)=>console.log(...a);
  const client=new PoliteClient({minDelay:3500,log});
  const season=res('season.json'),births=res('player-birthdates.json');
  const limit=Number(process.argv.find(a=>a.startsWith('--limit='))?.slice(8))||Infinity;
  const rows=[...(await yahoo(client,log)),...(await fantacalcio(client,log)),...(await fantavoti(client,log,season)),...(await ea(client,log)),...(await fotmob(client,log)).slice(0,limit)];
  const keys=new Set(rows.filter(r=>r.source==='fotmob').flatMap(r=>Object.keys(r.rates)));
  log('fotmob rows',rows.filter(r=>r.source==='fotmob').length,'stat keys:',[...keys].sort().join(' '));
  const unmatched=rows.filter(r=>!matchRow(r,new Map(Object.entries(Object.groupBy(season.players,p=>p.club))),births));
  log('unmatched',unmatched.length,unmatched.slice(0,40).map(r=>r.source+':'+r.club+':'+r.name).join(', '));
  const evidence=reduceEvidence(rows,season.players,births);
  const n=Object.keys(evidence).length;
  log('players with web evidence',n,'of',season.players.length,'; with detailed position',Object.values(evidence).filter(e=>e.positions.length).length);
  for(const k of ['positions','foot','weakFoot','heightCm','birthDate','country','number','contractEnd'])
    log('profile',k,Object.values(evidence).filter(e=>e.profile[k]!=null).length);
  const both=rows.filter(r=>r.source==='ea'&&r.foot).map(r=>[r,rows.find(x=>x.source==='fotmob'&&x.foot&&x.birthDate===r.birthDate&&x.club===r.club)]).filter(x=>x[1]);
  log('EA foot agrees with FotMob',both.filter(([a,b])=>a.foot===b.foot||b.foot==='both').length,'of',both.length);
  if(process.argv.includes('--write')&&n>=200){
    fs.writeFileSync(new URL('Tools/web-evidence.json',root),JSON.stringify({format:1,generatedAt:new Date().toISOString().slice(0,10),
      method:'Per-concept per-90 rates averaged across sources, as z-scores within each line (Tools/web-evidence.mjs)',players:evidence})+'\n');
  }else if(process.argv.includes('--write'))log('too few players matched; keeping the previous evidence file');
}
