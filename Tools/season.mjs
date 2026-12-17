import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { readItalianSquads } from './rosters.mjs';
import { updatePublicReports } from './update-public-reports.mjs';
import { supplementRoster } from './supplement-roster.mjs';
import { mainlandNames, applyMainlandNames } from './mainland-names.mjs';
import '../Touchline/Resources/feeds.js';
const root = new URL('../', import.meta.url);
const rows = [
['MIL','AC Milan','AC 米兰','ミラン','AC Milan','B72237','F4F0E4','Milan'],
['INT','Inter','国际米兰','インテル','FC Internazionale Milano','2253BA','EAE8DC','Inter Milan|Internazionale|FC Internazionale'],
['JUV','Juventus','尤文图斯','ユヴェントス','Juventus FC','FAF8F2','282932','Juventus Turin'],
['NAP','Napoli','那不勒斯','ナポリ','SSC Napoli','259BD5','EAECEB','Napoli'],
['ROM','Roma','罗马','ローマ','AS Roma','993343','F1E7CB','Roma'],
['ATA','Atalanta','亚特兰大','アタランタ','Atalanta BC','2161AA','F4F1E8','Atalanta Bergamo'],
['BOL','Bologna','博洛尼亚','ボローニャ','Bologna FC 1909','9D3145','F7EEE1','Bologna FC'],
['CAG','Cagliari','卡利亚里','カリアリ','Cagliari Calcio','9B283D','EBEBE3','Cagliari'],
['COM','Como','科莫','コモ','Como 1907','2358B2','F4E9DF','Como'],
['FIO','Fiorentina','佛罗伦萨','フィオレンティーナ','ACF Fiorentina','7045A0','F2EDDC','Fiorentina'],
['FRO','Frosinone','弗罗西诺内','フロジノーネ','Frosinone Calcio','EAC42E','3D5898','Frosinone'],
['GEN','Genoa','热那亚','ジェノア','Genoa CFC','A12B37','E5E4DF','Genoa'],
['LAZ','Lazio','拉齐奥','ラツィオ','SS Lazio','74BDDA','303B54','Lazio'],
['LEC','Lecce','莱切','レッチェ','US Lecce','D6AE30','ECEDE7','Lecce'],
['MON','Monza','蒙扎','モンツァ','AC Monza','C73640','F7F4E8','A.C. Monza|Monza'],
['PAR','Parma','帕尔马','パルマ','Parma Calcio 1913','EED859','294B99','Parma FC|Parma Calcio'],
['SAS','Sassuolo','萨索洛','サッスオーロ','US Sassuolo Calcio','3A9761','EFEFE7','U.S. Sassuolo Calcio|Sassuolo'],
['TOR','Torino','都灵','トリノ','Torino FC','902E42','E6DACB','Torino F.C.|Torino'],
['UDI','Udinese','乌迪内斯','ウディネーゼ','Udinese Calcio','E4E6DE','252A33','Udinese'],
['VEN','Venezia','威尼斯','ヴェネツィア','Venezia FC','373D3B','E6DCC8','Venezia F.C.|Venezia']
];
const clubs=rows.map(([id,en,zh,ja,official,homeKit,awayKit,aliases])=>({id,en,zh,ja,official,homeKit,awayKit,aliases:aliases.split('|')}));
const source='https://florentfougeres.github.io/OpenFootballBase/data/';
async function get(url,json=true){for(let i=0;i<4;i++){const r=await fetch(url,{headers:{'User-Agent':'TouchlineFootball/0.1 (Serie A player names)'}});if(r.ok)return json?r.json():r.arrayBuffer();if(r.status!==429&&r.status<500)throw Error(String(r.status));await new Promise(done=>setTimeout(done,1000*Math.max(3,Number(r.headers.get('Retry-After'))||2**i)))}throw Error('Source temporarily unavailable')}
const manifest=await get(source+'manifest.json'), release=manifest.seasons['2026/27'].files.squad;
const bin=await get(source+release.path,false);
if(createHash('sha256').update(new Uint8Array(bin)).digest('hex')!==release.sha256)throw Error('Checksum');
const base=await readItalianSquads(bin);
const qids=[...new Set(base.map(x=>x.qid).filter(Boolean))], labels={};
for(let i=0;i<qids.length;i+=45){
  const url=new URL('https://www.wikidata.org/w/api.php');url.search=new URLSearchParams({action:'wbgetentities',format:'json',props:'labels',languages:'zh-hans|zh-cn|zh-hant|zh-tw|zh-hk|zh|en|ja',ids:qids.slice(i,i+45).join('|')});
  const cache=new URL('.cache/labels-'+createHash('sha256').update(url.search).digest('hex').slice(0,14)+'.json',root);
  let chunk;try{chunk=JSON.parse(await fs.readFile(cache,'utf8'))}catch{
    try{chunk=(await get(url)).entities;await fs.writeFile(cache,JSON.stringify(chunk));await new Promise(done=>setTimeout(done,900))}catch{chunk={}}
  }
  Object.assign(labels,chunk);
}
const players=Feeds.publicPlayers(clubs,base,labels,[]);
const readings=new Map((await fs.readFile(new URL('Tools/name-readings.tsv',root),'utf8')).trim().split(/\r?\n/).slice(1).map(l=>{const [en,zh,ja]=l.split('|');return [en,{zh,ja}]}));
for(const p of players){
  const fallback=readings.get(p.en)||readings.get(p.original);if(!fallback)continue;
  if(!/[\u3400-\u9fff]/.test(p.zh||''))p.zh=fallback.zh;
  if(!/[\u3040-\u30ff\u3400-\u9fff]/.test(p.ja||''))p.ja=fallback.ja;
}
const csv=await fs.readFile(new URL('docs/2026-27-serie-a-fixtures.csv',root),'utf8');
let fixtures=csv.trim().split(/\r?\n/).slice(1).map(line=>{const [rd,day,,,home,away]=line.split(',');const h=Feeds.clubID(clubs,home),a=Feeds.clubID(clubs,away);if(!h||!a)throw Error(line);return {id:'26-'+h+'-'+a,home:h,away:a,round:+rd,day,status:'scheduled',kickoff:null,score:null}});
const open=await get('https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/it.1.json');
fixtures=Feeds.publicFixtures(clubs,fixtures,open,Date.now()/1000);
const wiki=new URL('https://it.wikipedia.org/w/api.php');wiki.search=new URLSearchParams({action:'query',titles:'Serie A 2026-2027',prop:'revisions',rvprop:'content|ids',rvslots:'main',formatversion:'2',format:'json'});
const italian=await get(wiki);
fixtures=Feeds.openSchedule(clubs,fixtures,null,italian,Date.now()/1000);
const assistsURL=new URL(wiki);assistsURL.hostname='hu.wikipedia.org';
assistsURL.searchParams.set('titles','2026–2027-es olasz labdarúgó-bajnokság (első osztály)');
const leaderboards={goals:Feeds.publicLeaders('goals',clubs,players,italian),
  assists:Feeds.publicLeaders('assists',clubs,players,await get(assistsURL))};
let season={season:'2026/27',rosterHash:release.sha256,rosterDate:manifest.generated_at,clubs,fixtures,players,leaderboards};
// The open squad file misses some registered players; the club season pages list them.
season=await supplementRoster(season);
applyMainlandNames(season.players,await mainlandNames());
await updatePublicReports(season);
await fs.writeFile(new URL('Touchline/Resources/season.json',root),JSON.stringify(season));
console.log(clubs.length,fixtures.length,players.length,'players, zh',players.filter(p=>p.zh).length,'ja',players.filter(p=>p.ja).length);

