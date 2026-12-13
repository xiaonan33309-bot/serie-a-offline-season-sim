// Polite access to public football websites for player-rating evidence.
// Rules, enforced here for every request:
//   * robots.txt of the host is read first and its rules for our user agent
//     (or *) are obeyed; a host whose robots.txt cannot be read is skipped;
//   * at most one request every few seconds per host (Crawl-delay if larger);
//   * no evasion: an honest user agent, no cookies, no headless browser, and a
//     host that answers 401/403/429 or a bot challenge is dropped for the run;
//   * pages are parsed in memory and only derived numbers are kept.
//   node Tools/web-sources.mjs --probe   lists what each source allows and answers
export const agentName='TouchlineFootball';
const agent={'User-Agent':agentName+'/0.1 (+https://github.com/xiaonan33309-bot/serie-a-offline-season-sim)','Accept-Language':'en,it;q=0.8'};
const pause=ms=>new Promise(r=>setTimeout(r,ms));

// robots.txt: groups of user agents with Allow/Disallow rules; the longest match
// wins and Allow wins a tie (RFC 9309).
export function parseRobots(text){
  const groups=[];let current=null,lastWasAgent=false;
  for(const raw of text.split(/\r?\n/)){
    const line=raw.replace(/#.*/,'').trim();const m=line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);if(!m)continue;
    const key=m[1].toLowerCase(),value=m[2].trim();
    if(key==='user-agent'){if(!lastWasAgent){current={agents:[],rules:[],delay:null};groups.push(current)}current.agents.push(value.toLowerCase());lastWasAgent=true;continue}
    lastWasAgent=false;if(!current)continue;
    if(key==='allow'||key==='disallow'){if(value||key==='allow')current.rules.push({allow:key==='allow',path:value})}
    else if(key==='crawl-delay'){const d=Number(value);if(Number.isFinite(d))current.delay=d}
  }
  return groups;
}
function pattern(path){
  const anchored=path.endsWith('$');const body=(anchored?path.slice(0,-1):path).split('*').map(s=>s.replace(/[.+?^${}()|[\]\\]/g,'\\$&')).join('.*');
  return new RegExp('^'+body+(anchored?'$':''));
}
export function robotsAllow(groups,name,path){
  const me=name.toLowerCase();
  const mine=groups.filter(g=>g.agents.some(a=>a!=='*'&&me.includes(a)));
  const chosen=mine.length?mine:groups.filter(g=>g.agents.includes('*'));
  let best=null;
  for(const g of chosen)for(const r of g.rules){
    if(!r.path)continue;
    if(pattern(r.path).test(path)&&(!best||r.path.length>best.path.length||r.path.length===best.path.length&&r.allow))best=r;
  }
  return {allowed:!best||best.allow,delay:Math.max(0,...chosen.map(g=>g.delay??0))};
}

const challenge=/Client Challenge|cf-chl|challenge-platform|captcha|Access Denied|Just a moment|are you a robot|Pardon Our Interruption|enable JavaScript and cookies/i;
export class PoliteClient{
  constructor({minDelay=4000,log=()=>{}}={}){this.minDelay=minDelay;this.log=log;this.hosts=new Map()}
  async host(origin){
    if(this.hosts.has(origin))return this.hosts.get(origin);
    const h={robots:null,last:0,dropped:null};this.hosts.set(origin,h);
    try{
      const r=await fetch(origin+'/robots.txt',{headers:agent,redirect:'follow',signal:AbortSignal.timeout(20000)});
      if(r.status>=400&&r.status<500&&r.status!==401&&r.status!==403&&r.status!==429)h.robots=[];// no robots.txt: everything allowed
      else if(r.ok)h.robots=parseRobots(await r.text());
      else h.dropped='robots.txt HTTP '+r.status;
    }catch(e){h.dropped='robots.txt '+(e.cause?.code||e.name)}
    h.last=Date.now();return h;
  }
  // Returns {status,text} or {skipped:reason}. Never retries around a refusal.
  async get(url,{json=false}={}){
    const u=new URL(url),h=await this.host(u.origin);
    if(h.dropped)return {skipped:h.dropped};
    const rule=robotsAllow(h.robots,agentName,u.pathname+u.search);
    if(!rule.allowed)return {skipped:'robots.txt disallows '+u.pathname};
    const wait=h.last+Math.max(this.minDelay,rule.delay*1000)-Date.now();if(wait>0)await pause(wait);
    let r;
    try{r=await fetch(u,{headers:{...agent,Accept:json?'application/json':'text/html,application/xhtml+xml'},redirect:'follow',signal:AbortSignal.timeout(30000)})}
    catch(e){h.last=Date.now();return {skipped:'network '+(e.cause?.code||e.name)}}
    h.last=Date.now();
    const text=await r.text();
    if([401,403,429].includes(r.status)||r.status===503&&challenge.test(text)){h.dropped='HTTP '+r.status;return {skipped:h.dropped}}
    if(r.status===202&&text.length<5000||r.ok&&!json&&text.length<20000&&challenge.test(text)){h.dropped='bot challenge';return {skipped:h.dropped}}
    return {status:r.status,text,type:r.headers.get('content-type')||''};
  }
}

// Candidate pages for each site: one league-wide statistics page where the site
// has one, otherwise a single player page (Lautaro Martínez) as a sample.
export const probes={
  // Injury and suspension lists (2026-12-13 round): real availability for every match.
  fc_indisponibili:['https://www.fantacalcio.it/indisponibili-serie-a'],fc_cartella:['https://www.fantacalcio.it/cartella-medica'],
  sportsgambler:['https://www.sportsgambler.com/injuries/football/italy-serie-a'],soccernews:['https://www.soccernews.com/soccer-stats/serie-a/injuries-suspensions/'],
  sosfanta_tab:['https://www.sosfanta.com/indisponibili-e-squalificati/tabella-indisponibili-seriea-fantacalcio-asta-infortunati-tempi-recupero-squalificati-diffidati/'],
  calciodangolo:['https://calciodangolo.com/indisponibili-serie-a-infortunati-squalificati-aggiornato/'],starting11:['https://starting11.com/injuries/serie-a'],
  fc_probabili:['https://www.fantacalcio.it/probabili-formazioni-serie-a'],
  // Fan, fantasy and club-community sites (2026-12-09 round): ratings, pagelle, player data.
  fantamaster:['https://www.fantamaster.it/statistiche-fantacalcio/'],fantacalciopedia:['https://www.fantacalciopedia.com/lista-calciatori-serie-a/'],
  sosfanta:['https://www.sosfanta.com/'],fantacalcio_voti:['https://www.fantacalcio.it/voti-fantacalcio-serie-a'],
  calciomercato:['https://www.calciomercato.com/pagelle'],tmw:['https://www.tuttomercatoweb.com/serie-a/'],
  footballitalia:['https://football-italia.net/'],forzaitalian:['https://forzaitalianfootball.com/'],
  sempremilan:['https://sempremilan.com/'],pianetamilan:['https://www.pianetamilan.it/'],fcinter1908:['https://www.fcinter1908.it/'],fcinternews:['https://www.fcinternews.it/'],
  juvefc:['https://www.juvefc.com/'],juventusnews24:['https://www.juventusnews24.com/'],spazionapoli:['https://www.spazionapoli.it/'],tuttonapoli:['https://www.tuttonapoli.net/'],
  forzaroma:['https://www.forzaroma.info/'],laziopress:['https://www.laziopress.it/'],violanews:['https://www.violanews.com/'],tuttoatalanta:['https://www.tuttoatalanta.com/'],
  gazzetta_pagelle:['https://www.gazzetta.it/calcio/serie-a/pagelle/'],cds_pagelle:['https://www.corrieredellosport.it/calcio/serie-a/pagelle'],
  reddit:['https://www.reddit.com/r/SerieA/','https://www.reddit.com/r/footballmanagergames/'],
  // Football Manager forums and data-sharing communities.
  si_forum:['https://community.sports-interactive.com/forums/'],passion4fm:['https://www.passion4fm.com/'],fmbase_forum:['https://www.fm-base.co.uk/'],
  fmscout_forum:['https://www.fmscout.com/forum/'],fmblog:['https://www.footballmanagerblog.org/'],steam_fm:['https://steamcommunity.com/app/3551340/workshop/'],
  fmrte:['https://www.fmrte.com/forums/'],fmkorea:['https://www.fmkorea.com/'],fminside_forum:['https://fminside.net/forum/'],
};

if(import.meta.url===`file://${process.argv[1]}`&&process.argv.includes('--probe')){
  const client=new PoliteClient({minDelay:3000});
  for(const [site,urls] of Object.entries(probes))for(const url of urls){
    const r=await client.get(url,{json:url.includes('/api')});
    if(r.skipped){console.log(`${site.padEnd(14)} SKIP  ${r.skipped}  ${url}`);continue}
    const title=r.text.match(/<title[^>]*>([^<]{0,90})/i)?.[1]?.trim()||'';
    const tables=(r.text.match(/<table/gi)||[]).length,scripts=(r.text.match(/__NEXT_DATA__|application\/ld\+json|window\.__/g)||[]).length;
    console.log(`${site.padEnd(14)} ${r.status}  ${r.type.split(';')[0]}  ${(r.text.length/1024).toFixed(0)}KB  tables:${tables} data:${scripts}  "${title}"  ${url}`);
  }
}

// --inspect: print the shape of the pages that answered the probe, to write their readers.
const nextData=html=>{const m=html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);return m?JSON.parse(m[1]):null};
function shape(o,path='',depth=0,out=[]){
  if(depth>7||!o||typeof o!=='object'||out.length>400)return out;
  for(const [k,v] of Object.entries(o)){
    const t=Array.isArray(v)?`array(${v.length})`:typeof v;
    out.push('  '.repeat(Math.min(depth,6))+path+'.'+k+': '+t+(v===null||typeof v!=='object'?' = '+String(v).slice(0,50):''));
    if(Array.isArray(v)){if(v[0]&&typeof v[0]==='object')shape(v[0],path+'.'+k+'[0]',depth+1,out)}else shape(v,path+'.'+k,depth+1,out);
  }
  return out;
}
const textCells=row=>[...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>m[1].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim());
if(import.meta.url===`file://${process.argv[1]}`&&process.argv.includes('--inspect')){
  const client=new PoliteClient({minDelay:4000});
  // Fantacalcio match marks (voti) per round, FantaMaster statistics, FM Base.
  // Injury and suspension lists, and predicted line-ups (2026-12-13).
  for(const url of ['https://www.fantacalcio.it/indisponibili-serie-a','https://www.sportsgambler.com/injuries/football/italy-serie-a',
    'https://www.soccernews.com/soccer-stats/serie-a/injuries-suspensions/','https://www.fantacalcio.it/probabili-formazioni-serie-a']){
    const r=await client.get(url);if(r.skipped){console.log('SKIP',r.skipped,url);continue}
    const h=r.text;console.log('\n=== ',url,r.status,h.length);
    const tables=[...h.matchAll(/<table[\s\S]*?<\/table>/gi)].map(m=>m[0]);
    tables.slice(0,3).forEach((t,i)=>{const rows=[...t.matchAll(/<tr[\s\S]*?<\/tr>/gi)].map(m=>textCells(m[0]));console.log('table',i,'rows',rows.length);rows.slice(0,4).forEach(r=>console.log('  ',JSON.stringify(r).slice(0,300)))});
    const nd=nextData(h);if(nd)console.log(shape(nd).slice(0,120).join('\n'));
    for(const m of h.matchAll(/<script[^>]*type="application\/(?:ld\+)?json"[^>]*>([\s\S]{0,400})/gi))console.log('json:',m[1].replace(/\s+/g,' ').slice(0,300));
    for(const m of [...h.matchAll(/(?:window\.__\w+|var \w+)\s*=\s*([\[{][\s\S]{0,300})/g)].slice(0,6))console.log('var:',m[0].replace(/\s+/g,' ').slice(0,300));
    const links=[...new Set([...h.matchAll(/href="([^"#]+)"/g)].map(m=>m[1]).filter(l=>/giocator|player|calciator|voti|statist|database|squadr|team/i.test(l)))].slice(0,40);
    console.log('links:',links.join(' '));
    // A sample of the page text around a player name.
    const i=h.search(/Lautaro|Martinez|Thuram|Leao/);if(i>0)console.log('around:',h.slice(Math.max(0,i-600),i+600).replace(/\s+/g,' '));
  }
}
