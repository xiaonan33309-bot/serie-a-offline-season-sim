import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import '../Touchline/Resources/feeds.js';

async function wiki(language,title) {
  const url=new URL('https://'+language+'.wikipedia.org/w/api.php');
  url.search=new URLSearchParams({action:'query',titles:title,prop:'revisions',rvprop:'content|ids',rvslots:'main',formatversion:'2',format:'json'});
  const response=await fetch(url,{headers:{'User-Agent':'TouchlineFootball/0.1 (Serie A; public season snapshot)'}});
  if(!response.ok)throw Error('Wikipedia '+language+' HTTP '+response.status);
  return response.json();
}
export async function updatePublicLeaders(){
  const [italian,hungarian]=await Promise.all([
    wiki('it','Serie A 2026-2027'),wiki('hu','2026–2027-es olasz labdarúgó-bajnokság (első osztály)')
  ]);
  const file=new URL('../Touchline/Resources/season.json',import.meta.url);
  const season=JSON.parse(await fs.readFile(file,'utf8'));
  if(season.season!=='2026/27')throw Error('Unexpected season');
  season.leaderboards={
    goals:Feeds.publicLeaders('goals',season.clubs,season.players,italian),
    assists:Feeds.publicLeaders('assists',season.clubs,season.players,hungarian)
  };
  const updated=Feeds.openSchedule(season.clubs,season.fixtures,null,italian,Date.now()/1000);
  season.fixtures=season.fixtures.map((f,i)=>updated[i].status==='final'?updated[i]:f);
  await fs.writeFile(file,JSON.stringify(season));
  for(const [stat,board] of Object.entries(season.leaderboards))console.log(stat,board.through,board.revision,board.rows.length);
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url)await updatePublicLeaders();
