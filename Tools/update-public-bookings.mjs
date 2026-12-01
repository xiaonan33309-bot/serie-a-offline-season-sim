import '../Touchline/Resources/feeds.js';

export async function fetchPublicBookings(season) {
  const url=new URL('https://en.wikipedia.org/w/api.php');
  url.search=new URLSearchParams({action:'query',titles:Feeds.bookingPages().join('|'),prop:'revisions',
    rvprop:'content|ids|timestamp',rvslots:'main',formatversion:'2',format:'json'});
  const response=await fetch(url,{headers:{'User-Agent':'TouchlineFootball/0.1 (https://github.com/xiaonan33309-bot/serie-a-offline-season-sim)'}});
  if(!response.ok)throw Error('English Wikipedia HTTP '+response.status);
  const reports=Feeds.publicBookings(season.clubs,season.players,season.fixtures,await response.json());
  if(!Object.keys(reports).length)throw Error('No verified 2026/27 booking reports in the requested pages');
  return reports;
}
