// Lock pre-match predictions one minute before each real kickoff (see predictions-core.mjs).
//
//   node Tools/lock-predictions.mjs --lock            lock what starts within 2 min, record results
//   node Tools/lock-predictions.mjs --plan=2400       print {wait,kickoff} of the next lock within 40 min
//
// Run by .github/workflows/predictions.yml every 10 minutes: it locks and records, then, if a
// kickoff is near, sleeps until 75 s before it, pulls the latest injury list and locks again,
// committing each lock before the match starts. Options for tests: --now=ISO --doc=file --wiki=file.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {emptyFile,realSchedule,update,nextLock,summary} from './predictions-core.mjs';

const root=new URL('../',import.meta.url);
const arg=name=>process.argv.find(a=>a===`--${name}`||a.startsWith(`--${name}=`))?.split('=').slice(1).join('=')??(process.argv.includes(`--${name}`)?'':undefined);
const read=(path,fallback)=>{const u=new URL(path,root);return existsSync(u)?JSON.parse(readFileSync(u,'utf8')):fallback};
const agent={'User-Agent':'TouchlineFootball/0.1 (Serie A; public season snapshot)'};

async function getJSON(url){
  for(let i=0;i<3;i++){
    try{const r=await fetch(url,{headers:agent});if(r.ok)return await r.json();console.error(String(url),r.status)}catch(e){console.error(String(url),e.message)}
    await new Promise(r=>setTimeout(r,2000*(i+1)));
  }
  return null;
}
async function sources(){
  if(arg('doc')!==undefined)return [JSON.parse(readFileSync(arg('doc'),'utf8')),arg('wiki')?JSON.parse(readFileSync(arg('wiki'),'utf8')):null];
  const wiki=new URL('https://it.wikipedia.org/w/api.php');
  for(const [k,v] of Object.entries({action:'query',titles:'Serie A 2026-2027',prop:'revisions',rvprop:'content|ids|timestamp',rvslots:'main',formatversion:'2',format:'json'}))wiki.searchParams.set(k,v);
  return Promise.all([getJSON('https://raw.githubusercontent.com/openfootball/football.json/master/2026-27/it.1.json?t='+Date.now()),getJSON(wiki)]);
}

const now=arg('now')?Date.parse(arg('now'))/1000:Date.now()/1000;
const season=read('Touchline/Resources/season.json');
const [doc,wiki]=await sources();
if(!doc&&!wiki){console.error('No schedule source answered');process.exit(1)}
const schedule=realSchedule(season,doc,wiki,now);
const path='Models/predictions.json',file=read(path,null)??emptyFile(now);

if(arg('plan')!==undefined){
  const next=nextLock(file,schedule,now,Number(arg('plan'))||2400);
  console.log(JSON.stringify(next));
}else{
  const ctx={season,schedule,model:read('Touchline/Resources/model.json'),history:read('Touchline/Resources/ratings-history.json'),
    availability:read('Models/availability.json',null),ratingInput:read('Tools/rating-input.json',null)};
  const changes=update(file,ctx,now);
  for(const c of changes){
    const [kind,id]=c.split(' '),e=file.predictions[id];
    console.log(kind,id,e?.score?e.score.join('-'):'',e?.probs?e.probs.map(v=>(v*100).toFixed(0)).join('/'):'',e?.actual?'real '+e.actual.join('-'):'');
  }
  if(changes.length)writeFileSync(new URL(path,root),JSON.stringify(file,null,0).replace(/("[\w-]+":\{"round")/g,'\n$1')+'\n');
  const s=summary(file);
  console.log(`settled ${s.n}: result ${s.correct}, exact ${s.exact}${s.rps!=null?', RPS '+s.rps.toFixed(4):''}`);
}
