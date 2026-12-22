// Real post-match player ratings for every played Serie A fixture.
// Reads the newspaper marks Fantacalcio lists per round (up to three per player) through
// PoliteClient (robots.txt, rate limit, no evasion), averages them, puts the average on the
// scale of the app's simulated ratings (Engine.matchRatings: 6.6 is an ordinary match) and
// writes Models/match-ratings.json:
//   {format:1, version:YYYYMMDDHH, generatedAt, fixtures:{fixtureID:{clubID:{playerID:rating}}}}
// Only this derived number is stored, never the marks. Published fixtures are kept, so a
// player who changes club later keeps his earlier ratings.
//   node Tools/build-match-ratings.mjs [--dry]   (runs in GitHub Actions; the sandbox has no access)
import fs from 'node:fs';
import crypto from 'node:crypto';
import {PoliteClient} from './web-sources.mjs';
import {clubOf,matchRow} from './web-evidence.mjs';
import {match} from './build-availability.mjs';

const root=new URL('../',import.meta.url),read=f=>JSON.parse(fs.readFileSync(new URL(f,root)));
const decode=t=>t.replace(/&#x([0-9a-f]+);/gi,(_,h)=>String.fromCodePoint(parseInt(h,16))).replace(/&#(\d+);/g,(_,d)=>String.fromCodePoint(Number(d)))
  .replace(/&amp;/g,'&').replace(/&apos;/g,"'").replace(/&quot;/g,'"').replace(/&nbsp;/g,' ');
// One round's page -> [{club,name,mark}]. Players without a mark ("s.v.", too little time) are left out.
export function readRound(html){
  const out=[];
  for(const row of String(html).split(/<tr/i).slice(1)){
    const link=row.match(/href="[^"]*\/squadre\/([^/"]+)\/[^"]+"[^>]*>\s*<span>([^<]+)<\/span>/);if(!link)continue;
    const club=clubOf(link[1].replace(/-/g,' '));if(!club)continue;
    const marks=[...row.matchAll(/class="player-grade[^"]*"\s+data-value="([\d.,]+)"/g)].map(m=>parseFloat(m[1].replace(',','.'))).filter(v=>v>=2&&v<=10).slice(0,3);
    if(!marks.length)continue;
    // "Thuram K." -> "K. Thuram"
    const name=decode(link[2].trim()).replace(/^(.+?)\s+((?:[A-Z][a-z]?\.\s*)+)$/,'$2 $1');
    out.push({club,name,mark:marks.reduce((a,b)=>a+b,0)/marks.length});
  }
  return out;
}
// Mean and spread of the season's marks (5.98, sd .64) onto the simulated ratings' (6.6, sd .68).
export const ratingOf=mark=>Math.round(10*Math.min(10,Math.max(3,6.6+1.07*(mark-5.98))))/10;
// The ratings of one round's fixtures. A fixture counts only once it has been played and both
// clubs have a full set of marks; identical marks for a whole side are the token marks given
// for a match that was not played.
const playedBy=(f,now)=>(f.kickoff??Date.parse(f.day)/1000+86400)+2*3600<now;
export function roundRatings(rows,fixtures,now,find){
  const out={},unmatched=[];
  for(const f of fixtures){
    if(!playedBy(f,now))continue;
    const sides={};
    for(const club of [f.home,f.away]){
      const own=rows.filter(r=>r.club===club),side={};
      if(own.length<11||new Set(own.map(r=>r.mark)).size<2)break;
      for(const r of own){const p=find(r);if(p&&!(p.id in side))side[p.id]=ratingOf(r.mark);else unmatched.push(club+':'+r.name)}
      if(Object.keys(side).length<8)break;
      sides[club]=side;
    }
    if(Object.keys(sides).length===2)out[f.id]=sides;
  }
  return {fixtures:out,unmatched};
}
// Newly read ratings over the published ones, player by player.
export function mergeRatings(old,fresh){
  const out=structuredClone(old);
  for(const [id,sides] of Object.entries(fresh))for(const [club,side] of Object.entries(sides))out[id]={...out[id],[club]:{...out[id]?.[club],...side}};
  return Object.fromEntries(Object.entries(out).sort(([a],[b])=>a<b?-1:a>b?1:0));
}

if(import.meta.url===`file://${process.argv[1]}`){
  const season=read('Touchline/Resources/season.json'),births=read('Touchline/Resources/player-birthdates.json');
  const byClub=new Map(Object.entries(Object.groupBy(season.players,p=>p.club)));
  const find=r=>matchRow(r,byClub,births)??match(r.name,r.club);
  const file=new URL('Models/match-ratings.json',root),old=fs.existsSync(file)?read('Models/match-ratings.json').fixtures:{};
  const now=Date.now()/1000,client=new PoliteClient({minDelay:4000}),label=season.season.match(/^(\d{4})\D+\d{0,2}(\d{2})$/);
  const url=round=>`https://www.fantacalcio.it/voti-fantacalcio-serie-a/${label[1]}-${label[2]}/${round}`;
  const rounds=Object.entries(Object.groupBy(season.fixtures,f=>f.round)).map(([n,list])=>[Number(n),list]).sort((a,b)=>a[0]-b[0])
    .filter(([,list])=>list.some(f=>playedBy(f,now)));
  // Marks are sometimes corrected: the last two rounds are read again even when complete.
  const wanted=rounds.filter(([,list],i)=>i>=rounds.length-2||list.some(f=>!old[f.id]&&playedBy(f,now)));
  let fresh={},marks=0,missed=[];
  for(const [round,list] of wanted){
    const r=await client.get(url(round));
    if(r.skipped||r.status!==200){console.log('round',round,'skipped',r.skipped??r.status);if(r.skipped)break;continue}
    const rows=readRound(r.text),got=roundRatings(rows,list,now,find);
    marks+=rows.length;missed.push(...got.unmatched);fresh=mergeRatings(fresh,got.fixtures);
    console.log('round',round,'marks',rows.length,'fixtures',Object.keys(got.fixtures).length);
  }
  console.log('unmatched',missed.length,'of',marks,[...new Set(missed)].slice(0,40).join(', '));
  if(process.argv.includes('--dry'))process.exit(0);
  // A changed page layout or name format must not publish a half-empty list.
  if(!marks||missed.length/marks>.3){console.log('No usable marks; file left unchanged');process.exit(0)}
  const fixtures=mergeRatings(old,fresh);
  if(JSON.stringify(fixtures)===JSON.stringify(mergeRatings(old,{}))){console.log('Nothing new');process.exit(0)}
  const stamp=new Date(),version=Number(stamp.toISOString().slice(0,13).replace(/\D/g,''));
  const text=JSON.stringify({format:1,version,generatedAt:stamp.toISOString().replace(/\.\d{3}Z$/,'Z'),fixtures})+'\n';
  fs.writeFileSync(file,text);
  const manifestURL=new URL('Models/manifest.json',root),manifest=JSON.parse(fs.readFileSync(manifestURL));
  manifest.matchRatings={version,path:'Models/match-ratings.json',sha256:crypto.createHash('sha256').update(text).digest('hex')};
  fs.writeFileSync(manifestURL,JSON.stringify(manifest,null,1)+'\n');
  console.log('fixtures',Object.keys(fixtures).length);
}
