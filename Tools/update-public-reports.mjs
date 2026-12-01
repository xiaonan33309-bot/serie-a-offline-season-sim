import fs from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import '../Touchline/Resources/feeds.js';
import {fetchPublicBookings} from './update-public-bookings.mjs';

export async function updatePublicReports(season) {
  const titles=[...new Set(season.players.map(p=>p.source).filter(t=>t?.endsWith(' 2026-2027')))].sort();
  if(season.season!=='2026/27'||titles.length!==season.clubs.length)throw Error('Unexpected club season articles');
  const url=new URL('https://it.wikipedia.org/w/api.php');
  url.search=new URLSearchParams({action:'query',titles:titles.join('|'),prop:'revisions',
    rvprop:'content|ids',rvslots:'main',formatversion:'2',format:'json'});
  const response=await fetch(url,{headers:{'User-Agent':'TouchlineFootball/0.1 (https://github.com/xiaonan33309-bot/serie-a-offline-season-sim)'}});
  if(!response.ok)throw Error('Italian club articles HTTP '+response.status);
  const reports=Feeds.publicMatchReports(season.clubs,season.fixtures,season.players,await response.json());
  if(!Object.keys(reports).length)throw Error('No verified goal reports');
  const bookings=await fetchPublicBookings(season);
  for(const [key,entries] of Object.entries({publicReports:reports,publicBookings:bookings})){
    season[key]??={};
    for(const [id,report] of Object.entries(entries)){
      if((season[key][id]?.revision||0)<report.revision)season[key][id]=report;
    }
  }
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const file=new URL('../Touchline/Resources/season.json',import.meta.url);
  const season=JSON.parse(await fs.readFile(file,'utf8'));
  await updatePublicReports(season);
  await fs.writeFile(file,JSON.stringify(season));
  console.log(Object.keys(season.publicReports).length,'matches with complete goal timelines;',
    Object.keys(season.publicBookings).length,'matches with published booking details');
}
