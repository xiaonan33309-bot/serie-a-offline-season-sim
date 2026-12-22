import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import '../Touchline/Resources/feeds.js';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const seed=read('season'),model=read('model');Engine.configure(model);
const f={...seed.fixtures.find(f=>f.id==='26-CAG-MIL'),status:'scheduled',kickoff:100000};
function game(opts={}){
 const clubs=[f.home,f.away].map(id=>seed.clubs.find(c=>c.id===id));
 const players=clubs.map(c=>seed.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available',stats:{minutes:750}})));
 return {f,now:99400,seed:19970721,verified:true,clubs,players,controlled:1,...opts};
}
test('bundled league and local names are complete',()=>{
 assert.equal(seed.clubs.length,20);assert.equal(seed.fixtures.length,380);
 assert.equal(new Set(seed.fixtures.map(f=>f.id)).size,380);
 for(const c of seed.clubs){
   assert.equal(seed.fixtures.filter(f=>f.home===c.id).length,19);
   assert.equal(seed.fixtures.filter(f=>f.away===c.id).length,19);
   assert.ok(seed.players.filter(p=>p.club===c.id).length>=18);
 }
 for(let i=1;i<=38;i++)assert.equal(seed.fixtures.filter(f=>f.round===i).length,10);
 assert.ok(seed.players.every(p=>p.en&&/[\u3400-\u9fff]/.test(p.zh)&&/[\u3040-\u30ff\u3400-\u9fff]/.test(p.ja)));
 assert.equal(new Date(seed.fixtures.find(m=>m.id===f.id).kickoff*1000).toISOString(),'2026-11-30T19:45:00.000Z');
});
test('Chinese script-specific player labels survive partial source updates, match snapshots and reports',()=>{
 const input=game(),original=input.players[0][0],name='盧卡',labels={[original.qid||original.id]:{labels:{
   'zh-hans':{value:'卢卡'},'zh-hant':{value:name},'zh-tw':{value:'其他譯名'}}}};
 const [p]=Feeds.localized([{...original,qid:original.qid||original.id}],labels);
 assert.equal(p.zh,'卢卡');assert.equal(p.zhHant,name);
 const [retained]=Feeds.localized([p],{});
 const open=Feeds.openPlayers(p.club,seed.players,[retained]).find(x=>x.id===p.id);
 assert.equal(open.zhHant,name);
 input.players[0][0]=retained;
 const raw=Device.start(input);
 Device.restore(raw);
 assert.equal(Device.tick(f.id,input.now).teams[0].players.find(row=>row.id===p.id).zhHant,name);
 assert.equal(Engine.report(JSON.parse(raw)).find(row=>row.id===p.id).zhHant,name);
 Device.release(f.id);
});
test('any fixture can be simulated at any time, but only once',()=>{
 for(const offset of [-30*86400,-86400.1,-600,0,1,90*86400])assert.equal(Engine.windowReason(f,f.kickoff+offset,false),'open');
 for(const status of ['final','live','postponed','unconfirmed'])assert.equal(Engine.windowReason({...f,status},f.kickoff-1,false),'open');
 assert.equal(Engine.windowReason({...f,kickoff:null},f.kickoff-1,false),'open');
 for(const status of ['scheduled','final'])assert.equal(Engine.windowReason({...f,status},f.kickoff+1,true),'used');
 assert.equal(Engine.windowReason({...f,away:f.home},f.kickoff-1,false),'closed');
 // Before, during or long after the real match.
 for(const now of [f.kickoff-20*86400,f.kickoff,f.kickoff+40*86400]){
   const state=Engine.make(game({now,verifiedAt:now}));
   assert.equal(state.phase,'playing');
 }
 assert.ok(Engine.make(game({f:{...f,kickoff:null,status:'roundDate'}})));
 assert.throws(()=>Engine.make(game({verified:false})),/coverage/);
});
test('a registered open roster can play a full match without a provider account or made-up absences',()=>{
 const fixture=seed.fixtures.find(item=>item.id==='26-JUV-UDI');
 const clubs=[fixture.home,fixture.away].map(id=>seed.clubs.find(club=>club.id===id));
 const players=clubs.map(club=>Feeds.openPlayers(club.id,seed.players,[]));
 const now=fixture.kickoff-3600;
 const input={f:fixture,clubs,players,now,verifiedAt:now,verified:true,seed:42007,controlled:0,
   rosterAsOf:seed.rosterDate,dataMode:'open',dataChannel:'cached',usedCachedData:true};
 const state=Engine.make(input);
 assert.equal(state.dataChannel,'cached');
 assert.equal(state.teams[0].ids.filter(Boolean).length,11);
 assert.equal(state.teams[1].ids.filter(Boolean).length,11);
 for(const team of state.teams)assert.ok(Object.values(team.squad).every(p=>p.availability==='unknown'));
 Engine.advance(state,now+3*3600);
 assert.equal(state.phase,'final');
 assert.ok(Engine.report(state).filter(p=>p.stats.minutes>0).length>=22);
 assert.throws(()=>Engine.make({...input,rosterAsOf:new Date((now+60)*1000).toISOString()}),/roster/);
 assert.throws(()=>Engine.make({...input,players:[players[1],players[0]]}),/roster/);
 assert.ok(Engine.make({...input,now:fixture.kickoff+86400,verifiedAt:fixture.kickoff+86400}));
 assert.ok(Engine.make({...input,f:{...fixture,status:'final'}}));
});
test('background deadline is non-mutating and incremental and single-wake runs reach identical full time',()=>{
 const input=game(),id=input.f.id,raw=Device.start(input);
 Device.restore(raw);Device.tick(id,input.now+257);
 Device.command(id,input.now+257,1,'shape','3-5-2');
 const checkpoint=Device.save(id),deadline=Device.finishTime(id);
 assert.equal(Device.save(id),checkpoint);
 assert.ok(deadline>input.f.kickoff && deadline>=input.now+6300);
 assert.notEqual(Device.tickQuiet(id,deadline-0.01).phase,'final');
 assert.equal(Device.tickQuiet(id,deadline).phase,'final');
 const final=Device.save(id),stats=Device.report(id);
 Device.restore(checkpoint);
 for(let at=input.now+260;at<deadline;at+=11)Device.tickQuiet(id,at);
 Device.tickQuiet(id,deadline);
 assert.equal(Device.save(id),final);assert.deepEqual(Device.report(id),stats);
 Device.restore(checkpoint);Device.tickQuiet(id,deadline+7200);
 assert.equal(Device.save(id),final);
});
test('offline or explicit exit freezes score, personnel, pending changes and RNG until a permitted resume',()=>{
 const input=game(),id=input.f.id;
 const stop=input.now+220.5,resumed=input.f.kickoff-1;
 Device.restore(Device.start(input));
 Device.command(id,stop,1,'shape','4-4-2');
 const team=Device.tick(id,stop).teams[1];
 const sub=team.players.find(p=>team.bench.includes(p.id)&&p.role!=='GK'&&p.number);
 Device.command(id,stop,1,'sub',[{out:team.ids[2],in:sub.id}]);
 const before=Device.tick(id,stop),frozen=Device.interrupt(id,stop);
 assert.deepEqual(Device.tick(id,stop+10000),before);
 assert.throws(()=>Device.command(id,stop+1,1,'shape','5-3-2'),/control/);
 assert.throws(()=>Device.finishTime(id),/paused/);
 Device.release(id);Device.restore(frozen);
 assert.equal(Device.save(id),frozen);
 const state=JSON.parse(Device.resume(id,resumed,input.f)),prior=JSON.parse(frozen);
 assert.equal(state.seed,prior.seed);assert.equal(state.rng,prior.rng);assert.deepEqual(state.pending,prior.pending);
 assert.deepEqual(state.teams,prior.teams);assert.deepEqual(state.score,prior.score);
 assert.deepEqual({...Device.tick(id,resumed),start:before.start},before);
 assert.throws(()=>Device.resume(id,resumed,input.f),/used/);
 const end=Device.finishTime(id);Device.tickQuiet(id,end);
 const uninterrupted=JSON.parse(frozen);delete uninterrupted.pausedAt;Engine.advance(uninterrupted,uninterrupted.start+10000);
 assert.deepEqual(Device.log(id),uninterrupted.events.slice().reverse());
 assert.deepEqual(Device.report(id),Engine.report(uninterrupted));
});
test('late interruption finishes an elapsed match and an AI fixture rejects tactical input',()=>{
 const input=game({controlled:-1}),id=input.f.id;
 Device.restore(Device.start(input));const end=Device.finishTime(id);
 assert.throws(()=>Device.command(id,input.now,-1,'shape','3-5-2'),/control/);
 const finished=JSON.parse(Device.interrupt(id,end+240));
 assert.equal(finished.phase,'final');assert.equal(finished.pausedAt,undefined);
 assert.throws(()=>Device.resume(id,end+241,input.f),/used/);
});
test('a public result advances an old linked fixture while preserving a professional correction',()=>{
 const linked={...f,providerID:88},doc={matches:[{team1:'Cagliari',team2:'Milan',date:'2026-11-30',score:{ft:[2,1]}}]};
 const at=Date.UTC(2026,11,1)/1000;
 const [updated]=Feeds.publicFixtures(seed.clubs,[linked],doc,at);
 assert.equal(updated.status,'final');assert.equal(updated.providerID,88);assert.deepEqual(updated.score,[2,1]);
 const [corrected]=Feeds.publicFixtures(seed.clubs,[{...updated,score:[0,3]}],doc,at);
 assert.deepEqual(corrected.score,[0,3]);
});
test('real provider examples, partial stats, injuries and keeper colors',()=>{
 const raw={id:99,league_id:384,season_id:1,state:{state:'FT'},starting_at_timestamp:100000,
 participants:[{id:4,name:'Milan',meta:{location:'away'}},{id:3,name:'Cagliari',meta:{location:'home'}}],
 scores:[{participant_id:4,description:'CURRENT',score:{goals:2}},{participant_id:3,description:'CURRENT',score:{goals:1}}],
 metadata:[{type_id:161,values:{kit:'#AA2211,#000000'}},{type_id:162,values:{kit:'#EEEEEE,#000000'}}]};
 const done=Feeds.fixture(seed.clubs,f,raw);assert.deepEqual(done.score,[1,2]);assert.equal(done.status,'final');
 assert.equal(Feeds.fixture(seed.clubs,f,{...raw,league_id:99}),null);
 const mapped=Feeds.schedule(seed.clubs,[f],[{rounds:[{fixtures:[raw]}]}]);assert.equal(mapped[0].providerID,99);
 assert.deepEqual(Feeds.kits(raw,done),['AA2211','EEEEEE']);
 const lone=seed.players.find(p=>p.club===f.home);
 const pl={player_id:70,team_id:3,jersey_number:9,position_id:27,player:{id:70,name:lone.original,statistics:[{season_id:1,team_id:3,details:[{type_id:119,value:{total:600}}]}]}};
 assert.throws(()=>Feeds.squad(f.home,[pl],null,seed.players,1),/coverage/);
 const [p]=Feeds.squad(f.home,[pl],[{player_id:70,type:{developer_name:'SUSPENDED'}}],seed.players,1);
 assert.equal(p.availability,'suspended');assert.equal(p.id,lone.id);assert.equal(p.stats.minutes,600);assert.equal(p.stats.goals,undefined);
 const [r]=Feeds.report(done,{lineups:[{player_id:70,team_id:3,jersey_number:9,position_id:27,player_name:lone.original,details:[{type_id:52,data:{value:0}},{type_id:51,data:{value:2}}]}]},[p]);
 assert.equal(r.stats.offsides,2);
 assert.equal(r.stats.goals,0);assert.equal(r.stats.assists,undefined);
});
test('official substitutes and dismissals preserve player identities and do not turn a bench card into an appearance',()=>{
 const fixture={...f,homeID:7,awayID:8};
 const raw={lineups:[{player_id:1,type_id:11,team_id:7},{player_id:2,type_id:12,team_id:7},{player_id:3,type_id:12,team_id:8}],
   events:[{id:44,sort_order:4,type_id:21,player_id:2,minute:90,extra_minute:4},
           {id:33,sort_order:3,type_id:19,player_id:2,minute:84},{id:33,sort_order:3,type_id:19,player_id:2,minute:84},
           {id:22,sort_order:2,type_id:18,player_id:2,related_player_id:1,minute:66},
           {id:11,sort_order:1,type_id:20,player_id:3,minute:42}]};
 const [out,incoming,bench]=Feeds.report(fixture,raw,[]);
 assert.deepEqual([out.entered,out.exited,incoming.entered,incoming.exited],[0,3960,3960,5640]);
 assert.deepEqual([incoming.stats.yellow,incoming.stats.red,bench.stats.red],[2,1,1]);
 assert.equal(bench.entered,null);assert.equal(bench.exited,null);assert.notEqual(bench.appeared,true);
});
test('public squad updates keep verified injuries for the same team and registration uses pre-match time in Rome',()=>{
 const team=seed.clubs.find(c=>c.id===f.home);
 const player=seed.players.find(p=>p.club===f.home&&p.qid);
 const row={club:team.en,name:player.original||player.en,qid:player.qid,number:9,role:'FW'};
 const checked={...player,availability:'suspended',reason:'Suspended',availabilityUpdatedAt:100,statsCovered:true,stats:{minutes:90}};
 const [same]=Feeds.publicPlayers(seed.clubs,[row],{},[checked]);
 assert.equal(same.availability,'suspended');assert.equal(same.availabilityUpdatedAt,100);assert.equal(same.stats.minutes,90);
 const [moved]=Feeds.publicPlayers(seed.clubs,[{...row,club:seed.clubs.find(c=>c.id===f.away).en}],{},[checked]);
 assert.equal(moved.availability,'unknown');assert.equal(moved.availabilityUpdatedAt,null);assert.deepEqual(moved.stats,{});
 const registered={team_id:1,player_id:1,start:'2026-11-29',end:'2026-11-30',player:{name:player.en,statistics:[]},position_id:27};
 const last=Date.parse('2026-11-30T22:59:59Z')/1000;
 const linked=Feeds.squad(team.id,[registered],[],[checked],1,last);
 assert.equal(linked.length,1);assert.equal(linked[0].availabilityUpdatedAt,last);
 assert.equal(Feeds.squad(team.id,[registered],[],[checked],1,last+1).length,0);
 assert.equal(Feeds.squad(team.id,[registered],[],[checked],1,Date.parse('2026-11-28T21:00:00Z')/1000).length,0);
});
test('calendar parses Rome DST, footnotes, carry-forward dates and a missing time',()=>{
 const past=Feeds.publicFixtures(seed.clubs,[f],{matches:[{team1:'Cagliari',team2:'Milan',date:'2026-11-30',time:'20:45',score:[0,0]}]},Date.UTC(2026,11,1)/1000);
 assert.deepEqual(past[0].score,[0,0]);assert.equal(past[0].status,'final');assert.equal(new Date(past[0].kickoff*1000).toISOString(),'2026-11-30T19:45:00.000Z');
 const sample=seed.fixtures.slice(0,10),lines=sample.map((r,i)=>'| '+(i===0?'bgcolor=#fff | 23 ago. || ':'')+seed.clubs.find(c=>c.id===r.home).en+'-'+seed.clubs.find(c=>c.id===r.away).en+'<ref>x</ref> || '+(i===0?'18:30':'1-0'));
 const doc={query:{pages:[{title:'Serie A 2026-2027',revisions:[{slots:{main:{content:"=== Calendario ===\n| '''1ª giornata'''\n"+lines.join('\n')}}}]}]}};
 const out=Feeds.communityCalendar(seed.clubs,sample.map(r=>({...r,status:'scheduled',kickoff:null,score:null})),doc,Date.UTC(2026,11,1)/1000);
 assert.equal(new Date(out[0].kickoff*1000).toISOString(),'2026-08-23T16:30:00.000Z');assert.deepEqual(out[1].score,[1,0]);
});
test('same seed, 1:1 time, mid-match cold restore and autonomous full time',()=>{
 const a=Engine.make(game()),b=Engine.make(game());
 const wait=a.start+600;Engine.advance(a,wait);assert.equal(a.phase,'playing');assert.ok(a.play<=600&&a.play>=590);
 const restored=JSON.parse(JSON.stringify(a));for(let i=620;i<7600;i+=20)Engine.advance(restored,b.start+i);
 Engine.advance(b,b.start+7600);assert.deepEqual(restored,b);
 assert.equal(b.phase,'final');assert.ok(b.elapsed>=90*60+900);
 assert.equal(b.events.filter(e=>e.kind==='half').length,1);assert.equal(b.events.filter(e=>e.kind==='full').length,1);
 const report=Engine.report(b);
 for(let i=0;i<2;i++)assert.equal(report.reduce((sum,p)=>sum+(p.club===b.teams[i].club?p.stats.goals:p.stats.ownGoals),0),b.score[i]);
 assert.ok(b.events.every(e=>!e.a||b.teams.some(t=>t.squad[e.a]?.number)));
 assert.ok(b.motion.to.every(p=>Number.isFinite(p.x)&&p.x>=0&&p.x<=105));
});
test('formation, red/absent players, grouped substitutions and interval allowances',()=>{
 const s=Engine.make(game());Engine.advance(s,s.start);
 assert.throws(()=>Engine.tactics(s,0,'shape','5-3-2'),/control/);
 Engine.tactics(s,1,'shape','3-5-2');assert.equal(s.teams[1].shape,'3-5-2');
 assert.throws(()=>Engine.tactics(s,1,'pressure','high'),/control/);
 const t=s.teams[1];
 const available=Object.values(t.squad).filter(p=>!p.appeared&&p.number&&p.role!=='GK'&&!t.ids.some(id=>t.squad[id].number===p.number));
 const batch=[{out:t.ids[3],in:available[0].id},{out:t.ids[4],in:available[1].id}];
 Engine.tactics(s,1,'sub',batch);assert.equal(t.subs,0);
 Engine.advance(s,s.start+500);assert.equal(t.subs,2);assert.equal(t.windows,1);assert.equal(t.ids.includes(batch[0].in),true);
 for(let t=2700;s.phase!=='break'&&t<3900;t+=5)Engine.advance(s,s.start+t);
 assert.equal(s.phase,'break');const end=s.next;Engine.advance(s,s.start+end-1);assert.equal(s.phase,'break');assert.equal(s.next-s.elapsed,900);
 const third={out:s.teams[1].ids[5],in:available[2].id};Engine.tactics(s,1,'sub',[third]);assert.equal(s.teams[1].windows,1);assert.equal(s.teams[1].subs,3);
 Engine.advance(s,s.start+end);assert.equal(s.half,2);
 const bad=game();for(const p of bad.players[0])if(p.role==='GK')p.availability='suspended';assert.throws(()=>Engine.make(bad),/coverage/);
});
test('learned xG, threat and physical interception change play probabilities',()=>{
 assert.ok(Engine.xG({x:93,y:34},0,false)>Engine.xG({x:74,y:3},0,true));
 assert.ok(Engine.xT({x:101,y:34},0)>Engine.xT({x:50,y:2},0));
 const a={x:32,y:34},b={x:58,y:34};
 assert.ok(Engine.threatOnPass(a,b,[{x:46,y:34}])>Engine.threatOnPass(a,b,[{x:46,y:65}]));
 assert.ok(model.actionValidation.xgBrier<model.actionValidation.constantBrier);
 assert.ok(model.teamValidation.dcLogLoss<model.teamValidation.baselineLogLoss);
});
test('real and simulated tables use only their own completed records',()=>{
 const teams=seed.clubs;const rows=[{...f,status:'final',score:[2,0]},{...f,id:'future',status:'live',score:[0,1]}];
 const real=Engine.table(teams,rows),sim=Engine.table(teams,[]);
 const row=real.find(r=>r.club===f.home);assert.deepEqual([row.gp,row.w,row.gf,row.ga,row.gd,row.pts],[1,1,2,0,2,3]);
 assert.ok(sim.every(r=>r.gp===0&&r.pts===0));
});
test('embedded bridge uses neither Node nor a browser',()=>{
 const ctx=vm.createContext({});for(const js of ['js-shim','roster-reader','feeds','engine','device'])vm.runInContext(fs.readFileSync(new URL('../Touchline/Resources/'+js+'.js',import.meta.url),'utf8'),ctx);
 assert.equal(ctx.callJSON('Device','eligible',JSON.stringify([f,99500,false])),'"open"');
 assert.equal(typeof ctx.RosterReader.decode,'function');
});

test('preserves pre-match evidence, official bench, model coefficients and event reveal time',()=>{
 const input=game();const p=input.players[0].find(x=>x.role==='FW');p.stats={minutes:900,goals:9,shots:48,saves:0};p.recent={minutes:310,goals:4,shots:15};
 const xi=Engine.lineup(input.players[0],'4-3-3');
 const chosen=input.players[0].filter(p=>p.number&&!xi.includes(p.id)).slice(0,3);
 input.drafts=[{shape:'4-3-3',ids:xi,bench:chosen.map(p=>p.id)},{}];
 const raw=Device.start(input),initial=JSON.parse(raw);
 assert.equal(initial.seed,input.seed);assert.equal(initial.teams[0].squad[p.id].pregameStats.goals,9);assert.equal(initial.teams[0].squad[p.id].stats.goals,0);
 assert.deepEqual(initial.teams[0].bench,chosen.map(p=>p.id));assert.deepEqual(initial.coefficients.xg,model.xg);
 Device.restore(raw);let view=Device.tick(f.id,input.now);
 assert.equal(view.events[0].kind,'kickoff');
 const saved=JSON.parse(Device.save(f.id));const at=saved.reveal.at;
 view=Device.tick(f.id,input.now+at);assert.ok(view.events.length>=2);
 const copy=JSON.parse(raw),control=JSON.parse(raw);Engine.advance(control,input.now+8000);
 try{Engine.configure({...model,xg:[100,0,0,0],xt:model.xt.map(()=>0)});Engine.advance(copy,input.now+8000);assert.deepEqual(copy.score,control.score);assert.deepEqual(copy.events,control.events)}finally{Engine.configure(model)}
});
test('professional standings keep official points, goal totals and state corrections',()=>{
 const [row]=Feeds.officialTable(seed.clubs,[{position:2,points:10,participant:{name:'Milan'},details:[129,130,131,132,133,134].map((type_id,i)=>({type_id,value:[5,4,0,1,10,3][i]})),form:[{sort_order:1,form:'W'},{sort_order:2,form:'L'}]}]);
 assert.deepEqual([row.club,row.rank,row.gp,row.w,row.d,row.l,row.gf,row.ga,row.gd,row.pts,row.form],['MIL',2,5,4,0,1,10,3,7,10,'WL']);
 const source={id:1,league_id:384,season_id:1,starting_at_timestamp:100000,participants:[{id:1,name:'Cagliari',meta:{location:'home'}},{id:2,name:'AC Milan',meta:{location:'away'}}]};
 for(const [code,status] of [[1,'scheduled'],[2,'live'],[5,'final'],[10,'postponed'],[13,'unconfirmed'],[14,'final']])assert.equal(Feeds.fixture(seed.clubs,f,{...source,state_id:code}).status,status);
});
test('five replacements and three non-interval windows are enforced by the engine',()=>{
 const s=Engine.make(game()),side=1,t=s.teams[side];Engine.advance(s,s.start);
 const options=()=>t.bench.filter(id=>!t.squad[id].appeared&&t.squad[id].role!=='GK');
 for(let turn=0;turn<3;turn++){
   const count=turn<2?2:1,pairs=options().slice(0,count).map((id,index)=>({in:id,out:t.ids[1+index+turn*2]}));
   Engine.tactics(s,side,'sub',pairs);
   // The change waits for the next stoppage, whenever that comes.
   let at=480*(turn+1);do Engine.advance(s,s.start+at);while(s.pending[side]&&(at+=60)<2600);
   assert.equal(s.pending[side],null);assert.notEqual(s.phase,'break');
 }
 assert.equal(t.subs,5);assert.equal(t.windows,3);
 assert.throws(()=>Engine.tactics(s,side,'sub',[{out:t.ids[8],in:options()[0]}]),/subs/);
 const another=Engine.make(game());another.teams[1].windows=3;
 assert.throws(()=>Engine.tactics(another,1,'sub',[{out:'x',in:'y'}]),/windows/);
});

