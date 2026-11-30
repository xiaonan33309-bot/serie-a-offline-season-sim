// Compare the original full snapshots, first-round incremental bridge and current bridge.
// Run with Node or Bun (JavaScriptCore). This measures JSON traffic, not iPhone frame time.
import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

const read = name => JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/' + name + '.json', import.meta.url)));
const season = read('season');
Engine.configure(read('model'));
const f = {...season.fixtures[0], status:'scheduled', kickoff:100000};
const clubs = [f.home,f.away].map(id => season.clubs.find(club => club.id === id));
const players = clubs.map(club => season.players.filter(p => p.club === club.id)
  .map(p => ({...p, availability:'available', statsCovered:true})));
const start = 99400;
const initial = Device.start({f,clubs,players,now:start,seed:71429,verified:true,controlled:0});
function sample(method) {
  Device.restore(initial);
  let bytes=0,full=0,updates=0,revision='',milliseconds=0;
  for(let second=0;second<900;second++){
    const before=performance.now();
    const raw=callJSON('Device',method,JSON.stringify([f.id,start+second,revision]));
    const data=JSON.parse(raw);
    milliseconds+=performance.now()-before;
    bytes+=Buffer.byteLength(raw);
    if(method==='tick'||data.game)full++;
    if(data.update)updates++;
    revision=data.revision;
  }
  return {bytes,full,updates,ms:Math.round(milliseconds)};
}
const methods=['tick','tickDisplay','tickChanges'];
for(const method of methods)sample(method);
const runs=Object.fromEntries(methods.map(k=>[k,[]]));
for(let i=0;i<5;i++)for(const method of (i%2?methods.slice().reverse():methods)){
  runs[method].push(sample(method));
}
for(const [method,values] of Object.entries(runs)){
  console.log(JSON.stringify({method,seconds:900,...values.sort((a,b)=>a.ms-b.ms)[2]}));
}
