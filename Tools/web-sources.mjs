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
  fbref:['https://fbref.com/en/comps/11/stats/Serie-A-Stats','https://fbref.com/en/comps/11/defense/Serie-A-Stats'],
  understat:['https://understat.com/league/Serie_A'],
  sofascore:['https://www.sofascore.com/tournament/football/italy/serie-a/23','https://api.sofascore.com/api/v1/unique-tournament/23/seasons'],
  fotmob:['https://www.fotmob.com/leagues/55/stats/serie','https://www.fotmob.com/api/leagues?id=55'],
  transfermarkt:['https://www.transfermarkt.com/serie-a/startseite/wettbewerb/IT1','https://www.transfermarkt.com/lautaro-martinez/profil/spieler/406625'],
  whoscored:['https://www.whoscored.com/Regions/108/Tournaments/5/Italy-Serie-A'],
  yahoo:['https://sports.yahoo.com/soccer/serie-a/stats/','https://sports.yahoo.com/soccer/serie-a/'],
  espn:['https://www.espn.com/soccer/stats/_/league/ITA.1','https://site.web.api.espn.com/apis/site/v2/sports/soccer/ita.1/teams'],
  legaseriea:['https://www.legaseriea.it/it/serie-a/statistiche','https://www.legaseriea.it/en/serie-a/stats'],
  kicker:['https://www.kicker.de/serie-a/torjaeger'],
  bbc:['https://www.bbc.com/sport/football/italian-serie-a/top-scorers'],
  footystats:['https://footystats.org/italy/serie-a/players'],
  soccerway:['https://int.soccerway.com/national/italy/serie-a/'],
  besoccer:['https://www.besoccer.com/competition/stats/serie_a'],
  playmakerstats:['https://www.playmakerstats.com/edition/serie-a-2025-26/'],
  footballcritic:['https://www.footballcritic.com/serie-a/season-2025-2026/player-stats/all/2/72838'],
  sportsmole:['https://www.sportsmole.co.uk/football/serie-a/'],
  capology:['https://www.capology.com/it/serie-a/salaries/'],
  sofifa:['https://sofifa.com/players?lg=31'],
  fbstats_wiki:['https://en.wikipedia.org/wiki/2025%E2%80%9326_Serie_A'],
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
  const league=await client.get('https://www.fotmob.com/leagues/55/stats/serie');
  const d=league.text&&nextData(league.text);
  const team=d?.props?.pageProps?.table?.[0]?.data?.table?.all?.[0];
  console.log('fotmob team',team?.id,team?.pageUrl);
  if(team){
    const squad=await client.get('https://www.fotmob.com'+team.pageUrl.replace('/overview/','/squad/'));
    const sd=squad.text&&nextData(squad.text);
    console.log('fotmob squad',squad.status??squad.skipped);
    if(sd)console.log(shape(sd.props?.pageProps,'squad').filter(l=>/squad|member|id|name|position|role/i.test(l)).slice(0,80).join('\n'));
    const link=squad.text?.match(/href="(\/players\/\d+\/[^"]+)"/)?.[1];
    console.log('fotmob player link',link);
    if(link){
      const pl=await client.get('https://www.fotmob.com'+link);const pd=pl.text&&nextData(pl.text);
      console.log('fotmob player',pl.status??pl.skipped);
      if(pd)console.log(shape(pd.props?.pageProps,'player').slice(0,300).join('\n'));
    }
  }
  for(const url of ['https://sports.yahoo.com/soccer/serie-a/stats/individual/','https://sports.yahoo.com/soccer/players/527043/']){
    const y=await client.get(url);
    console.log('yahoo',url,y.status??y.skipped,y.text?.length);
    if(!y.text)continue;
    for(const t of y.text.split(/<table/i).slice(1,12)){
      const rows=t.split(/<tr/i).slice(1);
      console.log('  table',rows.length,'rows |',textCells(rows[0]||'').slice(0,20).join(' | '),'|| ',textCells(rows[1]||'').slice(0,20).join(' | '));
    }
    console.log('  links',[...new Set(y.text.match(/\/soccer\/serie-a\/stats\/individual\/[^"#]*/g)||[])].slice(0,40).join(' '));
    const state=y.text.match(/root\.App\.main\s*=\s*(\{[\s\S]*?\});\s*\n/);console.log('  app state',state?state[1].length:0);
  }
}
