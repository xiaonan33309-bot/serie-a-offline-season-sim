#!/usr/bin/env node
// Pass and shot types from Wyscout's public Serie A 2017/18 events (Pappalardo et
// al. 2019, CC BY 4.0), compacted on the repository's training-data branch.
//
//   node Tools/fit-play-types.mjs events_Italy.csv.gz [--write]
//
// Each pass is put in one of the engine's pass types (Engine.passTypeOf, the same
// geometry the match engine uses) and each shot in one of its shot types. For every
// type the script measures how often it happens, how often it arrives, and how
// often it leads to a shot; for shots it measures conversion against the engine's
// location xG, so the engine can correct each shot type by what really happens
// (a rebound or a one-on-one beats its location xG, a volley falls short of it).
import fs from 'node:fs';import zlib from 'node:zlib';import path from 'node:path';import {fileURLToPath} from 'node:url';
import '../Touchline/Resources/engine.js';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.join(here,'..');
const file=process.argv[2];if(!file){console.error('usage: fit-play-types.mjs events_Italy.csv.gz [--write]');process.exit(1)}
const write=process.argv.includes('--write');
const Engine=globalThis.Engine;
const modelPath=path.join(root,'Touchline/Resources/model.json'),model=JSON.parse(fs.readFileSync(modelPath,'utf8'));
const xgCoef=model.processModel?.xg?.coef||model.xg;
const xg=(x,y,header)=>{const dx=Math.max(.15,105-x),dy=Math.abs(y-34),f=[1,Math.hypot(dx,dy)/15,Math.atan2(7.32*dx,dx*dx+dy*dy-3.66**2),header?1:0];return 1/(1+Math.exp(-xgCoef.reduce((s,c,i)=>s+c*f[i],0)))};

const lines=zlib.gunzipSync(fs.readFileSync(file)).toString('utf8').trim().split('\n');
const head=lines.shift().split(','),col=Object.fromEntries(head.map((h,i)=>[h,i]));
const events=lines.map(l=>{const c=l.split(',');return {match:c[col.match],period:c[col.period],sec:+c[col.sec],team:c[col.team],player:c[col.player],
  event:+c[col.event],sub:+c[col.sub],x1:+c[col.x1]*1.05,y1:+c[col.y1]*.68,x2:+c[col.x2]*1.05,y2:+c[col.y2]*.68,tags:new Set((c[col.tags]||'').split(' ').filter(Boolean).map(Number))}});

const pass={},shot={};
const bump=(o,k,f)=>{o[k]??={n:0,ok:0,shots:0,goals:0,xg:0};f(o[k])};
let lastRegain=null,lastShot=null;
for(let i=0;i<events.length;i++){
  const e=events[i],prev=events[i-1];
  if(!prev||prev.match!==e.match||prev.period!==e.period){lastRegain=null;lastShot=null}
  // A team "regains" the ball when its event follows the other team's.
  if(prev&&prev.match===e.match&&prev.team!==e.team&&e.event!==3)lastRegain={team:e.team,sec:e.sec,x:e.x1};
  if(e.event===8&&e.sub!==81){
    const counter=e.tags.has(1901)||(lastRegain?.team===e.team&&e.sec-lastRegain.sec<=10&&lastRegain.x<52.5);
    const type=Engine.passTypeOf({x:e.x1,y:e.y1},{x:e.x2,y:e.y2},{cross:e.sub===80,high:e.tags.has(801)||e.sub===82||e.sub===83||e.sub===84,through:e.tags.has(901),counter});
    // Did the attack end in a shot within 10 seconds and before the other team touched it?
    let next=null;
    for(let j=i+1;j<events.length&&events[j].match===e.match&&events[j].sec-e.sec<=10;j++){
      const f=events[j];if(f.team!==e.team&&f.event!==1)break;if(f.team===e.team&&(f.event===10||f.sub===33)){next=f;break}
    }
    bump(pass,type,o=>{o.n++;if(e.tags.has(1801))o.ok++;if(next){o.shots++;if(next.tags.has(101))o.goals++}});
    e.passType=type;
  }
  if(e.event===10){
    const header=e.tags.has(403),inBox=e.x1>=88.5&&Math.abs(e.y1-34)<=20.16;
    // The action that set the shot up: a team-mate's pass or a previous shot.
    let setup=null;for(let j=i-1;j>=0&&events[j].match===e.match&&e.sec-events[j].sec<=6;j--){const f=events[j];if(f.event===1||f.event===7&&f.player===e.player)continue;setup=f;break}
    const rebound=lastShot&&lastShot.team===e.team&&e.sec-lastShot.sec<=6&&inBox;
    const aerial=setup?.team===e.team&&setup.event===8&&(setup.sub===80||setup.tags.has(801)||setup.sub===83||setup.sub===82);
    const through=setup?.team===e.team&&setup.event===8&&setup.passType==='through';
    const type=Engine.shotTypeOf({x:e.x1,y:e.y1},{header,rebound,aerial,oneOnOne:through&&inBox&&Math.abs(e.y1-34)<=11,penalty:false,freeKick:false});
    bump(shot,type,o=>{o.n++;o.xg+=xg(e.x1,e.y1,header);if(e.tags.has(101))o.goals++});
    lastShot=e;
  }
}
const totalPasses=Object.values(pass).reduce((s,o)=>s+o.n,0),totalShots=Object.values(shot).reduce((s,o)=>s+o.n,0);
const passTypes=Object.fromEntries(Object.entries(pass).sort((a,b)=>b[1].n-a[1].n).map(([k,o])=>[k,{share:+(o.n/totalPasses).toFixed(4),success:+(o.ok/o.n).toFixed(3),
  shotRate:+(o.shots/o.n).toFixed(4),goalRate:+(o.goals/o.n).toFixed(4),n:o.n}]));
// Conversion against location xG, shrunk toward 1 for rare types (40 expected goals of prior).
const shotTypes=Object.fromEntries(Object.entries(shot).sort((a,b)=>b[1].n-a[1].n).map(([k,o])=>[k,{share:+(o.n/totalShots).toFixed(4),conversion:+(o.goals/o.n).toFixed(3),
  xg:+(o.xg/o.n).toFixed(3),odds:+((o.goals+40*.1)/(o.xg+40*.1)).toFixed(3),n:o.n}]));
// Attribute norms per rating group, so the engine reads a skill against the
// player's position (a typical centre-back's tackling is neutral).
const ratings=JSON.parse(fs.readFileSync(path.join(root,'Touchline/Resources/player-ratings.json'),'utf8')).players,acc={};
for(const p of Object.values(ratings)){const a=(acc[p.group]??={n:0,s:{}});a.n++;for(const [k,v] of Object.entries(p.attrs))a.s[k]=(a.s[k]||0)+v}
const norms=Object.fromEntries(Object.entries(acc).map(([g,a])=>[g,Object.fromEntries(Object.entries(a.s).map(([k,v])=>[k,Math.round(v/a.n*10)/10]))]));
const out={version:1,source:'Wyscout public match events, Serie A 2017/18 (Pappalardo et al. 2019, CC BY 4.0)',method:'Tools/fit-play-types.mjs',passes:passTypes,shots:shotTypes,norms};
console.log(JSON.stringify(out,null,1));
if(write){model.playTypes={...(model.playTypes||{}),...out};fs.writeFileSync(modelPath,JSON.stringify(model));console.log('wrote model.playTypes')}
