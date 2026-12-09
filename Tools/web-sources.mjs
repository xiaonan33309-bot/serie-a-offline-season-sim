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
  fbref:['https://fbref.com/en/comps/11/stats/Serie-A-Stats'],
  sofascore:['https://www.sofascore.com/tournament/football/italy/serie-a/23'],
  fotmob:['https://www.fotmob.com/leagues/55/stats/serie'],
  yahoo:['https://sports.yahoo.com/soccer/serie-a/stats/individual/'],
  legaseriea:['https://www.legaseriea.it/it/serie-a/statistiche','https://api-sdp.legaseriea.it/v1/serie-a/football/seasons'],
  cbssports:['https://www.cbssports.com/soccer/serie-a/stats/','https://www.cbssports.com/soccer/serie-a/teams/'],
  foxsports:['https://www.foxsports.com/soccer/serie-a/stats'],
  theanalyst:['https://theanalyst.com/competition/serie-a/stats'],
  fantacalcio:['https://www.fantacalcio.it/statistiche-serie-a','https://www.fantacalcio.it/quotazioni-fantacalcio'],
  gazzetta:['https://www.gazzetta.it/calcio/serie-a/statistiche/'],
  skysports:['https://www.skysports.com/serie-a-stats'],
  eurosport:['https://www.eurosport.com/football/serie-a/standing.shtml'],
  footballdatabase:['https://www.footballdatabase.eu/en/competition/overall/16227-serie_a/2026-2027'],
  worldfootball:['https://www.worldfootball.net/goalgetter/ita-serie-a-2026-2027/'],
  goal:['https://www.goal.com/en/serie-a/stats/1r097lpxe0xn03ihb7wi98kao'],
  guardian:['https://www.theguardian.com/football/serieafootball/stats'],
  bbc:['https://www.bbc.com/sport/football/italian-serie-a/top-scorers'],
  sportsmole:['https://www.sportsmole.co.uk/football/serie-a/'],
  tuttomercatoweb:['https://www.tuttomercatoweb.com/serie-a/'],
  soccerstats:['https://www.soccerstats.com/leagueview.asp?league=italy'],
  statmuse:['https://www.statmuse.com/fc/ask/serie-a-top-scorers-this-season'],
  onefootball:['https://onefootball.com/en/competition/serie-a-13/stats'],
  livescore:['https://www.livescore.com/en/football/italy/serie-a/stats/'],
  transfermarkt_it:['https://www.transfermarkt.it/serie-a/startseite/wettbewerb/IT1'],
  footballcritic:['https://www.footballcritic.com/serie-a/'],
  nationalfootballteams:['https://www.national-football-teams.com/'],
  eaFC:['https://www.ea.com/games/ea-sports-fc/ratings/leagues-ratings/serie-a/31'],
  futbin:['https://www.futbin.com/players?league=31'],
  futwiz:['https://www.futwiz.com/en/fc26/players?leagues[]=31'],
  sofifa:['https://sofifa.com/players?lg=31'],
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
  const squad=await client.get('https://www.fotmob.com/teams/8636/squad/inter');
  const links=[...new Set(squad.text?.match(/\/players\/\d+\/[a-z0-9-]+/g)||[])];
  console.log('fotmob squad links',links.length,links.slice(0,40).join(' '));
  const sd=squad.text&&nextData(squad.text);
  if(sd){const txt=JSON.stringify(sd.props?.pageProps);const k=txt.indexOf('"squad"');console.log('squad json',k,txt.slice(k,k+2500))}
  for(const link of links.filter(l=>/lautaro|barella|bastoni/.test(l)).slice(0,2)){
    const pl=await client.get('https://www.fotmob.com'+link);const d=pl.text&&nextData(pl.text)?.props?.pageProps?.data;
    if(!d){console.log('player',link,pl.skipped);continue}
    console.log('player',link,JSON.stringify({positionDescription:d.positionDescription,playerInformation:d.playerInformation,traits:d.traits,mainLeague:d.mainLeague,statSeasons:d.statSeasons?.slice(0,2)}).slice(0,5000));
    console.log('firstSeasonStats',JSON.stringify(d.firstSeasonStats).slice(0,9000));
  }
  const y=await client.get('https://sports.yahoo.com/soccer/serie-a/stats/individual/');
  if(y.text){
    const t=y.text.split(/<table/i)[1]||'';const rows=t.split(/<tr/i).slice(1);
    console.log('yahoo header',textCells(rows[0]).join(' | '));console.log('yahoo row',textCells(rows[1]).join(' | '));
    console.log('yahoo row html',rows[1].slice(0,1500));
    console.log('yahoo hrefs',[...new Set(y.text.match(/href="[^"]*(individual|page|offset|count|sortStat)[^"]*"/g)||[])].slice(0,40).join(' '));
    console.log('yahoo selects',(y.text.match(/<select[\s\S]{0,1500}?<\/select>/g)||[]).map(x=>x.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').slice(0,400)).join(' || '));
  }
}
