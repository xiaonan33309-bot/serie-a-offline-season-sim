// Real Serie A availability: who is injured or suspended right now.
// Reads the public injury and suspension lists of SoccerNews, Sportsgambler and Fantacalcio
// through PoliteClient (robots.txt, rate limit, no evasion), matches each name to the bundled
// squads (Touchline/Resources/season.json) and writes Models/availability.json:
//   {format:1, version:YYYYMMDDHH, generatedAt, players:{id:{status,until?,sources}}}
// status: 'out' (injured: listed as out by any source), 'suspended' or 'doubtful' (only listed
// as doubtful). Only derived statuses are stored, never the pages' text.
//   node Tools/build-availability.mjs [--dry]   (runs in GitHub Actions; the sandbox has no access)
import fs from 'node:fs';
import crypto from 'node:crypto';
import {PoliteClient} from './web-sources.mjs';

const root=new URL('../',import.meta.url);
const season=JSON.parse(fs.readFileSync(new URL('Touchline/Resources/season.json',root)));
export const plain=s=>String(s??'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/ı/g,'i').replace(/[đð]/g,'d').replace(/æ/g,'ae').replace(/ß/g,'ss').replace(/ø/g,'o')
  .toLowerCase().replace(/&#039;|&apos;|['’`]/g,'').replace(/&[a-z]+;/g,' ').replace(/[^a-z0-9 .-]/g,' ').replace(/\s+/g,' ').trim();
const clubNames=season.clubs.map(c=>({id:c.id,names:[c.en,c.official,...(c.aliases||[])].map(plain).filter(Boolean)}));
export function clubOf(text){
  const t=plain(text);let best=null;
  for(const c of clubNames)for(const n of c.names)if(t===n||t.includes(n)&&(!best||n.length>best.n.length))best={id:c.id,n};
  return best?.id??null;
}
// Tokens fold spelling variants: Østigård / Oestigard, Lindstrøm / Lindstroem, Thuram-Ulien.
const fold=t=>t.replace(/oe/g,'o').replace(/ae/g,'a').replace(/ue/g,'u').replace(/aa/g,'a');
const tokens=s=>plain(s).replace(/[.-]/g,' ').split(' ').filter(Boolean).map(fold);
const people=season.players.map(p=>({id:p.id,club:p.club,tokens:new Set([...tokens(p.en),...tokens(p.original)])}));
// "Khéphren Thuram", "Thuram K.", "Martinez L.": the surname tokens must all be in the player's
// name; a trailing initial must start one of his other name tokens. The club breaks ties.
export function match(name,club){
  const raw=String(name).trim(),initial=(raw.match(/\s([A-Za-zÀ-ž])\.?$/)??raw.match(/^([A-Za-zÀ-ž])\.\s/))?.[1];
  const words=tokens(initial?raw.replace(/\s[A-Za-zÀ-ž]\.?$/,'').replace(/^[A-Za-zÀ-ž]\.\s/,''):raw);
  if(!words.length)return null;
  const fits=p=>words.every(w=>p.tokens.has(w))&&(!initial||[...p.tokens].some(t=>!words.includes(t)&&t.startsWith(plain(initial))));
  let found=people.filter(fits);
  if(found.length>1&&club)found=found.filter(p=>p.club===club);
  if(!found.length&&words.length>1){// "Lautaro Martinez" vs a squad list spelling only one of the names
    found=people.filter(p=>p.tokens.has(words.at(-1))&&(!club||p.club===club));
    if(found.length>1)found=found.filter(p=>words.some(w=>w!==words.at(-1)&&p.tokens.has(w)));
  }
  if(!found.length&&words.length>2){// "David Neres Campos": all but one name token
    found=people.filter(p=>words.filter(w=>p.tokens.has(w)).length>=words.length-1&&(!club||p.club===club));
  }
  if(!found.length&&initial&&club){// "K. Thuram-Ulien": a surname part plus the initial, within the club
    found=people.filter(p=>p.club===club&&words.some(w=>p.tokens.has(w))&&[...p.tokens].some(t=>!words.includes(t)&&t.startsWith(plain(initial))));
  }
  return found.length===1?found[0]:null;
}
const strip=h=>h.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
const isoDate=s=>{const m=String(s||'').match(/(\d{4})-(\d{2})-(\d{2})/);return m?m[0]:null};
// Each reader returns [{name, club?, status:'out'|'suspended'|'doubtful', until?}].
export const readers={
  soccernews:{url:'https://www.soccernews.com/soccer-stats/serie-a/injuries-suspensions/',read:h=>
    [...h.matchAll(/<tr\s+data-player="([^"]+)"[^>]*data-club-name="([^"]*)"[^>]*data-status="([^"]*)"[^>]*>([\s\S]*?)<\/tr>/g)].map(m=>{
      const st=m[3].toLowerCase(),dates=[...m[4].matchAll(/datetime="([^"]+)"/g)].map(d=>isoDate(d[1]));
      return {name:m[1],club:clubOf(m[2]),status:/susp|ban/.test(st)?'suspended':/doubt|question|50|75|25/.test(st)?'doubtful':'out',until:dates.length>1?dates.at(-1):null};
    })},
  sportsgambler:{url:'https://www.sportsgambler.com/injuries/football/italy-serie-a',read:h=>{
    const out=[];let club=null;
    // Team headings precede their rows; take the latest club name seen in a heading before each row.
    const parts=h.split(/(?=<div class="inj-row")|(?=<h[2-4][^>]*>)/);
    for(const part of parts){
      const head=part.match(/^<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>/);if(head){club=clubOf(strip(head[1]))??club;continue}
      const name=part.match(/class="inj-player">([^<]+)</)?.[1];if(!name)continue;
      const type=part.match(/class="inj-type ([^"]+)"/)?.[1]??'';
      out.push({name,club,status:/susp|red|yellow/.test(type)?'suspended':/question|doubt/.test(type)?'doubtful':'out',until:isoDate(part.match(/class="inj-return[^"]*">([^<]*)</)?.[1])});
    }
    return out}},
  fantacalcio:{url:'https://www.fantacalcio.it/indisponibili-serie-a',read:h=>{
    // Each club is a card: <span class="team-name">, then an "Infortunati" link label, then
    // "Squalificati" and "Diffidati" (one booking from a ban: still available) labels.
    const out=[];let club=null,kind='out';
    for(const m of h.matchAll(/<span class="team-name">([^<]+)<|<(?:strong|a) class="[^"]*\blabel\b[^"]*"[^>]*>([\s\S]*?)<\/(?:strong|a)>|<strong class="item-name">([^<]+)</g)){
      if(m[1]){club=clubOf(m[1])??club;kind='out'}
      else if(m[2]){const t=strip(m[2]);kind=/squalif/i.test(t)?'suspended':/diffid/i.test(t)?'warned':/dubbi/i.test(t)?'doubtful':'out'}
      else if(m[3]&&kind!=='warned')out.push({name:m[3],club,status:kind});
    }
    return out}}
};
// A source is used when its page gave at least 10 rows and at least 70% of them matched a squad player.
export const usableSource=r=>!!r&&r.rows>=10&&r.matched/r.rows>=.7;
export function combine(lists,today){
  const by=new Map();
  for(const [source,rows] of Object.entries(lists))for(const r of rows){
    const p=match(r.name,r.club);if(!p)continue;
    const e=by.get(p.id)??{rows:[]};e.rows.push({...r,source});by.set(p.id,e);
  }
  const players={};
  for(const [id,{rows}] of by){
    const sources=[...new Set(rows.map(r=>r.source))].sort(),until=rows.map(r=>r.until).filter(d=>d&&d>=today).sort().at(-1)??null;
    const suspended=rows.some(r=>r.status==='suspended'),out=rows.filter(r=>r.status==='out');
    const status=suspended?'suspended':out.length?'out':rows.some(r=>r.status==='doubtful')?'doubtful':null;
    if(status)players[id]={status,...(until&&status!=='suspended'?{until}:{}),sources};
  }
  return players;
}
if(import.meta.url===`file://${process.argv[1]}`){
  const client=new PoliteClient({minDelay:4000}),lists={},report={};
  for(const [key,{url,read}] of Object.entries(readers)){
    const r=await client.get(url);
    if(r.skipped||r.status!==200){report[key]={skipped:r.skipped??r.status};continue}
    const rows=read(r.text);lists[key]=rows;
    // Layout check for the log: the markup in front of the first listed name, and how many names the page holds.
    if(key==='fantacalcio'){const h=r.text,i=h.indexOf('item-name');console.log('fantacalcio item-name count',(h.match(/item-name/g)||[]).length,'labels',(h.match(/class="label[^"]*">[^<]+/g)||[]).slice(0,8).join(' | '));
      if(i>0)console.log('fantacalcio before first name:',h.slice(Math.max(0,i-1500),i+100).replace(/\s+/g,' '))}
    report[key]={rows:rows.length,matched:rows.filter(x=>match(x.name,x.club)).length,unmatched:rows.filter(x=>!match(x.name,x.club)).slice(0,12).map(x=>x.name+' / '+(x.club??'?'))};
  }
  // Only sources whose page still parses (enough rows, most names matched) are combined: a
  // changed layout that yields a few stray names must not mark players out.
  const usable=Object.keys(lists).filter(key=>usableSource(report[key]));
  const now=new Date(),today=now.toISOString().slice(0,10),players=combine(Object.fromEntries(usable.map(k=>[k,lists[k]])),today);
  const counts=Object.values(players).reduce((a,p)=>(a[p.status]=(a[p.status]||0)+1,a),{});
  console.log(JSON.stringify({report,usable,counts},null,1));
  if(process.argv.includes('--dry'))process.exit(0);
  if(!usable.length){console.error('No usable availability source; file left unchanged');process.exit(0)}
  const version=Number(now.toISOString().slice(0,13).replace(/\D/g,''));
  const file={format:1,version,generatedAt:now.toISOString().replace(/\.\d{3}Z$/,'Z'),sources:usable,players};
  const text=JSON.stringify(file)+'\n';
  fs.writeFileSync(new URL('Models/availability.json',root),text);
  const manifestURL=new URL('Models/manifest.json',root),manifest=JSON.parse(fs.readFileSync(manifestURL));
  manifest.availability={version,path:'Models/availability.json',sha256:crypto.createHash('sha256').update(text).digest('hex')};
  fs.writeFileSync(manifestURL,JSON.stringify(manifest,null,1)+'\n');
}
