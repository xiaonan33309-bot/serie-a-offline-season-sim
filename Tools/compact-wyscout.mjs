// Compact the public Wyscout event dataset (Pappalardo et al., CC BY 4.0,
// https://figshare.com/collections/Soccer_match_event_dataset/4415000) into
// gzipped CSV files with only the fields the match-model training uses.
//   node Tools/compact-wyscout.mjs <folder with events_*.json, matches_*.json, players.json> <out folder>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
const [src,out]=process.argv.slice(2);
if(!src||!out)throw Error('usage: compact-wyscout.mjs <src> <out>');
fs.mkdirSync(out,{recursive:true});
const roles=Object.fromEntries(JSON.parse(fs.readFileSync(path.join(src,'players.json'))).map(p=>[p.wyId,p.role?.code2||'']));
for(const name of ['Italy','England','Spain','Germany','France','World_Cup','European_Championship']){
  const matches=JSON.parse(fs.readFileSync(path.join(src,`matches_${name}.json`)));
  const mrows=['match,date,gameweek,home,away,homeScore,awayScore'];
  for(const m of matches){
    const sides=Object.values(m.teamsData);const h=sides.find(t=>t.side==='home'),a=sides.find(t=>t.side==='away');
    mrows.push([m.wyId,m.dateutc,m.gameweek,h.teamId,a.teamId,h.score,a.score].join(','));
  }
  fs.writeFileSync(path.join(out,`matches_${name}.csv.gz`),zlib.gzipSync(mrows.join('\n')+'\n',{level:9}));
  const events=JSON.parse(fs.readFileSync(path.join(src,`events_${name}.json`)));
  const rows=['match,period,sec,team,player,role,event,sub,x1,y1,x2,y2,tags'];
  for(const e of events){
    const p=e.positions||[];
    rows.push([e.matchId,e.matchPeriod,e.eventSec.toFixed(2),e.teamId,e.playerId,roles[e.playerId]||'',e.eventId,e.subEventId||'',
      p[0]?.x??'',p[0]?.y??'',p[1]?.x??'',p[1]?.y??'',(e.tags||[]).map(t=>t.id).join(' ')].join(','));
  }
  fs.writeFileSync(path.join(out,`events_${name}.csv.gz`),zlib.gzipSync(rows.join('\n')+'\n',{level:9}));
  console.log(name,matches.length,'matches',events.length,'events',fs.statSync(path.join(out,`events_${name}.csv.gz`)).size,'bytes');
}
fs.writeFileSync(path.join(out,'SOURCE.md'),`Compacted from Pappalardo, L., Cintia, P., Rossi, A. et al. A public data set of spatio-temporal match events in soccer competitions. Scientific Data 6, 236 (2019). Wyscout / figshare collection 4415000, CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Fields kept: match, period, event time, team, player, player role, event and sub-event ids, start/end coordinates (0-100), tag ids. Produced by Tools/compact-wyscout.mjs.\n`);
