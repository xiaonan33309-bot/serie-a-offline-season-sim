// Gather the free public sources for every registered player and build
// Touchline's player ratings (algorithm: Tools/player-ratings.mjs).
//   node Tools/build-player-ratings.mjs [--write]
// Needs network access to it.wikipedia.org and www.wikidata.org (the scheduled
// GitHub workflow has it). --write updates the bundled
// Touchline/Resources/player-ratings.json and the downloadable copy in Models/.
import fs from 'node:fs';
import crypto from 'node:crypto';
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/ratings.js';
import {buildRatings} from './player-ratings.mjs';

const root=new URL('../',import.meta.url),res=f=>JSON.parse(fs.readFileSync(new URL('Touchline/Resources/'+f,root)));
const agent={'User-Agent':'TouchlineFootball/0.1 (https://github.com/xiaonan33309-bot/serie-a-offline-season-sim; player ratings)'};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function get(url,tries=4){
  for(let i=0;;i++){
    const response=await fetch(url,{headers:agent});
    if(response.ok)return response.json();
    if(i>=tries-1||![429,500,502,503,504].includes(response.status))throw Error(url.host+' HTTP '+response.status);
    await pause(2000*(i+1));
  }
}
async function wikiPages(titles){
  const out=[];
  for(let i=0;i<titles.length;i+=20){
    const url=new URL('https://it.wikipedia.org/w/api.php');
    url.search=new URLSearchParams({action:'query',titles:titles.slice(i,i+20).join('|'),prop:'revisions',rvprop:'content|ids',rvslots:'main',formatversion:'2',format:'json',redirects:'1'});
    out.push(...Feeds.wikiPages(await get(url)));
  }
  return out;
}
async function entities(ids,props='claims|labels'){
  const out={};
  for(let i=0;i<ids.length;i+=50){
    const url=new URL('https://www.wikidata.org/w/api.php');
    url.search=new URLSearchParams({action:'wbgetentities',ids:ids.slice(i,i+50).join('|'),props,languages:'en',format:'json'});
    Object.assign(out,(await get(url)).entities||{});await pause(200);
  }
  return out;
}
const amount=q=>{const v=q?.[0]?.datavalue?.value;return v?Math.max(0,Math.round(Number(v.amount??v))):null};

// Detailed positions Wikidata names without a lineup slot.
const extraSlots={'Playmaker':'AM','Inside forward':'W','Wing half':'DM'};
export async function gather(){
  const season=res('season.json'),model=res('model.json'),history=res('ratings-history.json');
  const positions=res('player-positions.json'),bios=res('player-biographies.json').byPlayer,births=res('player-birthdates.json');
  const asOf=new Date().toISOString().slice(0,10);
  const players=season.players.map(p=>({id:p.id,qid:p.qid,club:p.club,role:p.role,en:p.en,original:p.original,
    positions:(positions.byPlayer[p.qid]||[]).map(q=>positions.catalog[q]?.slot||extraSlots[positions.catalog[q]?.en]).filter(Boolean),
    heightCm:bios[p.qid]?.heightCm??null,birthDate:births[p.qid]??null}));
  const byClub=new Map(season.clubs.map(c=>[c.id,season.players.filter(p=>p.club===c.id)]));
  // This season and the two before it at the same club; recent seasons weigh more.
  const sources=[...new Set(season.players.map(p=>p.source).filter(t=>t?.endsWith(' 2026-2027')))];
  const seasons=[];
  for(const [year,weight] of [['2026-2027',1],['2025-2026',.7],['2024-2025',.4]]){
    const titles=sources.map(t=>t.replace(/ 2026-2027$/,' '+year)),club=new Map(sources.map((t,i)=>[titles[i],season.players.find(p=>p.source===t).club]));
    const stats={},clubGames={};
    for(const page of await wikiPages(titles)){
      const id=club.get(page.title);if(!id)continue;
      for(const r of Feeds.italianStatistics(page.text)){
        const p=Feeds.matchPlayer(r.name,byClub.get(id)||[]);
        if(!p||stats[p.id])continue;
        const keeper=p.role==='GK'||r.goals<0;
        stats[p.id]={games:r.apps,goals:keeper?0:r.goals,conceded:keeper?Math.abs(r.goals):null,yellow:r.yellow,red:r.red,minutes:r.apps*72};
        clubGames[id]=Math.max(clubGames[id]||0,r.apps);
      }
    }
    seasons.push({season:year,weight,stats,clubGames});
  }
  // Starts, minutes and assists for this season come from the same pages the app reads.
  for(const p of season.players)if(p.publicStats&&seasons[0].stats[p.id])Object.assign(seasons[0].stats[p.id],{starts:p.publicStats.starts,minutes:p.publicStats.minutes});
  for(const row of season.leaderboards?.assists?.rows||[])if(seasons[0].stats[row.id])seasons[0].stats[row.id].assists=row.count;
  // Career appearances and goals by team (Wikidata P54 with P1350/P1351 qualifiers).
  const people=await entities(season.players.map(p=>p.qid).filter(Boolean),'claims');
  const teams=new Set();
  for(const e of Object.values(people))for(const c of e.claims?.P54||[])if(c.mainsnak?.datavalue)teams.add(c.mainsnak.datavalue.value.id);
  const teamInfo=await entities([...teams],'claims|labels');
  const national=id=>{const t=teamInfo[id];const kinds=(t?.claims?.P31||[]).map(c=>c.mainsnak?.datavalue?.value?.id);
    return kinds.includes('Q6979593')&&!/under|u-?\d{2}|olymp|youth|b team/i.test(t?.labels?.en?.value||'')};
  const career={};
  for(const p of season.players){
    const e=people[p.qid];if(!e)continue;const c={apps:0,goals:0,caps:0,nationalGoals:0};
    const countries=new Set(),clubs=new Set(),starts=[];let current=null;
    const year=q=>{const t=q?.[0]?.datavalue?.value?.time;const y=t?Date.parse(t.replace(/^\+/,'').replace(/-00/g,'-01')):NaN;return Number.isFinite(y)?y:null};
    for(const s of e.claims?.P54||[]){
      const team=s.mainsnak?.datavalue?.value?.id,apps=amount(s.qualifiers?.P1350),goals=amount(s.qualifiers?.P1351);
      if(!team)continue;
      if(!national(team)){
        // Career shape for the hidden attributes: countries played in, clubs, and the
        // spell at the current club (a club claim with a start and no end).
        clubs.add(team);const land=teamInfo[team]?.claims?.P17?.[0]?.mainsnak?.datavalue?.value?.id;if(land)countries.add(land);
        const from=year(s.qualifiers?.P580),to=year(s.qualifiers?.P582);if(from!=null)starts.push(from);
        if(from!=null&&to==null&&(!current||from>current))current=from;
      }
      if(apps==null)continue;
      if(national(team)){c.caps+=apps;c.nationalGoals+=goals||0}else{c.apps+=apps;c.goals+=goals||0}
    }
    const now=Date.parse(asOf),yr=365.25*864e5;
    if(countries.size)c.countries=countries.size;
    if(current!=null)c.tenureYears=+((now-current)/yr).toFixed(1);
    if(starts.length&&clubs.size)c.clubsPerYear=+(clubs.size/Math.max(2,(now-Math.min(...starts))/yr)).toFixed(3);
    career[p.id]=c;
  }
  // Web evidence gathered just before (Tools/web-evidence.mjs): detailed positions
  // replace generic ones, and this season's counts are the mean of the sources.
  const wURL=new URL('Tools/web-evidence.json',root);
  const web=fs.existsSync(wURL)?JSON.parse(fs.readFileSync(wURL)).players:{};
  applyWeb(players,web);
  for(const [id,w] of Object.entries(web)){
    const st=seasons[0].stats[id];if(!st)continue;
    for(const k of ['minutes','goals','assists','yellow','red'])if(Number.isFinite(w[k])&&Number.isFinite(st[k]))st[k]=Math.round((st[k]+w[k])/2);
      else if(Number.isFinite(w[k])&&st[k]==null)st[k]=w[k];
  }
  const table=Ratings.season({params:model.ratingModel.params,history,clubs:season.clubs,fixtures:season.fixtures}).table;
  const clubs=Object.fromEntries(table.map(t=>[t.club,{attack:t.attack,defence:t.defence}]));
  return {asOf,players,seasons,career,clubs,web};
}

// Web evidence fills what Wikidata leaves open: detailed positions replace generic
// ones, and height and date of birth (which the rating uses for aerial ability and
// the age curve) are taken from the websites when Wikidata has none.
export function applyWeb(players,web){
  for(const p of players){
    const w=web[p.id];if(!w)continue;
    // Every position any source names, for versatility.
    p.otherPositions=[...new Set([...(p.positions||[]),...(w.positions||[]),...(w.profile?.positions||[])])];
    if(w.positions?.length)p.positions=w.positions;
    p.heightCm??=w.profile?.heightCm??w.heightCm??null;
    p.birthDate??=w.profile?.birthDate??null;
  }
}
const footName={left:'left',right:'right',both:'both'};
// The facts the app shows on the player page for every registered player:
// detailed positions, stronger foot and weaker-foot use, height, date of birth,
// nationality (where Wikidata has none), shirt number and contract end.
export function profiles(input){
  const bios=res('player-biographies.json'),labels=Object.values(bios.labels||{});
  const byName=new Map(labels.map(c=>[c.name.toLowerCase(),c]));
  const alias={'türkiye':'turkey','usa':'united states','korea republic':'south korea','czechia':'czech republic',"côte d'ivoire":'ivory coast','ivory coast':'ivory coast','dr congo':'democratic republic of the congo','congo dr':'democratic republic of the congo','kosovo':'kosovo','cape verde islands':'cape verde'};
  const out={};
  for(const p of input.players){
    const w=input.web?.[p.id]?.profile||{},bio=bios.byPlayer[p.qid]||{};
    const o={};
    if(p.positions?.length)o.positions=[...new Set(p.positions)];
    const foot=footName[bio.foot]??footName[w.foot];if(foot)o.foot=foot;
    if(Number.isInteger(w.weakFoot)&&w.weakFoot>=1&&w.weakFoot<=5)o.weakFoot=w.weakFoot;
    if(p.heightCm>=150&&p.heightCm<=210)o.heightCm=Math.round(p.heightCm);
    if(/^\d{4}-\d{2}-\d{2}$/.test(p.birthDate||''))o.birthDate=p.birthDate;
    if(w.country?.name&&!(bio.citizenships?.length)){
      const n=w.country.name.toLowerCase(),c=byName.get(n)??byName.get(alias[n]);
      o.country=c?{name:c.name,qid:c.qid,...(c.zh?{zh:c.zh}:{}),...(c.ja?{ja:c.ja}:{})}:{name:w.country.name};
    }
    if(Number.isInteger(w.number)&&w.number>0&&w.number<100)o.number=w.number;
    if(/^\d{4}-\d{2}-\d{2}$/.test(w.contractEnd||''))o.contractEnd=w.contractEnd;
    if(Object.keys(o).length)out[p.id]=o;
  }
  const pct=percentiles(input);
  for(const [id,v] of Object.entries(pct))(out[id]??={}).percentiles=v;
  return out;
}

// Season statistics as percentiles among players of the same line (GK/DF/MF/FW)
// who have played at least 270 minutes: 0–100, higher is better (for losing the
// ball, being dribbled past, errors and goals conceded the order is reversed).
// Built from the averaged z-scores of Tools/web-evidence.mjs, so no site's figures
// are passed on as such.
export const percentileConcepts=['goals','xg','shots','shotsOnTarget','headedShots','assists','xa','chances','bigChances','passes','passAccuracy',
  'longBalls','longAccuracy','lineBreaking','crosses','crossAccuracy','dribbles','dribbleRate','touches','touchesInBox','fouled','dispossessed',
  'duels','duelRate','aerials','aerialRate','tackles','interceptions','recoveries','clearances','blocks','defensiveActions','possessionWonFinalThird',
  'dribbledPast','errors','saves','saveRate','goalsPrevented','conceded','claims','sweeper',
  // Not shown on the player page: a habit the match engine reads (higher = fouls more often).
  'fouls'];
const reversed=new Set(['dispossessed','dribbledPast','errors','conceded']);
const keeperConcepts=new Set(['saves','saveRate','goalsPrevented','conceded','claims','sweeper','errors','passes','passAccuracy','longBalls','longAccuracy']);
const keeperOnly=new Set(['saves','saveRate','goalsPrevented','conceded','claims','sweeper']);
const fits=(k,role)=>role==='GK'?keeperConcepts.has(k):!keeperOnly.has(k);
export function percentiles(input){
  const out={},line=new Map(input.players.map(p=>[p.id,p.role||'MF']));
  for(const k of percentileConcepts)for(const role of ['GK','DF','MF','FW'].filter(r=>fits(k,r))){
    const pool=input.players.filter(p=>line.get(p.id)===role).map(p=>[p.id,input.web?.[p.id]?.z?.[k]]).filter(x=>Number.isFinite(x[1]));
    if(pool.length<8)continue;
    for(const [id,z] of pool){
      const below=pool.filter(x=>x[1]<z).length,same=pool.filter(x=>x[1]===z).length;
      let pct=Math.round(100*(below+(same-1)/2)/(pool.length-1));
      if(reversed.has(k))pct=100-pct;
      (out[id]??={})[k]=pct;
    }
  }
  return out;
}

export function ratingsFile(input,players){
  const day=input.asOf.replace(/-/g,'');
  return {format:1,version:Number(day),generatedAt:input.asOf,
    method:'Touchline player ratings v1 (Tools/player-ratings.mjs): position archetypes + latent level + measured public evidence; overall league-relative, mean 70',
    sources:['it.wikipedia.org club season articles (CC BY-SA 4.0)','Wikidata (CC0)','Touchline dynamic club ratings','public football statistics websites, averaged (Tools/web-evidence.mjs)'],
    players:Object.fromEntries(Object.entries(players).map(([id,o])=>[id,input.profiles?.[id]?{...o,profile:input.profiles[id]}:o]))};
}

if(import.meta.url===`file://${process.argv[1]}`){
  let input;
  if(process.argv.includes('--offline')){
    input=JSON.parse(fs.readFileSync(new URL('Tools/rating-input.json',root)));
    const wURL=new URL('Tools/web-evidence.json',root);input.web=fs.existsSync(wURL)?JSON.parse(fs.readFileSync(wURL)).players:{};
    applyWeb(input.players,input.web);
  }else input=await gather();
  input.profiles=profiles(input);
  const players=buildRatings(input),file=ratingsFile(input,players);
  const n=Object.keys(players).length,top=Object.entries(players).sort((a,b)=>b[1].overall-a[1].overall).slice(0,15);
  for(const k of ['positions','foot','weakFoot','heightCm','birthDate','country','number','contractEnd','percentiles'])
    console.log('profile',k,Object.values(input.profiles).filter(o=>o[k]!=null).length,'of',input.players.length);
  console.log(n,'players;',input.seasons.map(s=>s.season+': '+Object.keys(s.stats).length).join(', '),'; career records',Object.values(input.career).filter(c=>c.apps).length);
  for(const [id,o] of top)console.log(o.overall,input.players.find(p=>p.id===id).en,o.group,JSON.stringify(o.attrs));
  if(process.argv.includes('--write')){
    // The open-licence inputs (Wikipedia statistics, Wikidata career) are kept so the
    // algorithm can be re-run offline: node Tools/build-player-ratings.mjs --offline
    const {web:_web,profiles:_profiles,...open}=input;
    fs.writeFileSync(new URL('Tools/rating-input.json',root),JSON.stringify(open)+'\n');
    const body=JSON.stringify(file)+'\n';
    fs.writeFileSync(new URL('Touchline/Resources/player-ratings.json',root),body);
    fs.mkdirSync(new URL('Models/',root),{recursive:true});
    fs.writeFileSync(new URL('Models/player-ratings.json',root),body);
    const mURL=new URL('Models/manifest.json',root),manifest=fs.existsSync(mURL)?JSON.parse(fs.readFileSync(mURL)):{format:1};
    manifest.players={version:file.version,path:'Models/player-ratings.json',sha256:crypto.createHash('sha256').update(body).digest('hex')};
    fs.writeFileSync(mURL,JSON.stringify(manifest,null,1)+'\n');
  }
}
