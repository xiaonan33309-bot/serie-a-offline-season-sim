import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import '../Touchline/Resources/engine.js';
import '../Touchline/Resources/device.js';

// Exercise the exact DDL/DML embedded in the native repository with two independent connections.
const src=fs.readFileSync(new URL('../Touchline/Storage.swift',import.meta.url),'utf8');
const sql=[...src.matchAll(/execute\((?:"""\r?\n([\s\S]*?)\r?\n\s*"""|"([^"]+)")/g)]
 .map(r=>(r[1]??r[2]).trim().replace(/\s+/g,' '));
const query=prefix=>{const value=sql.find(q=>q.startsWith(prefix));assert.ok(value,prefix);return value};
function initialize(db){
 for(const q of sql.filter(s=>s.startsWith('PRAGMA')||s.startsWith('CREATE TABLE')))db.exec(q);
}
test('an abandoned match consumes its own attempt without a result, points or simulated player statistics',()=>{
 const db=new DatabaseSync(':memory:');initialize(db);
 try{
   const id='post-red-cards',reserve=db.prepare(query('INSERT INTO match_drafts'));
   const stop=db.prepare(query('INSERT OR IGNORE INTO abandoned_matches'));
   const raw=JSON.stringify({fixture:id,phase:'abandoned',start:42,elapsed:123,score:[2,0]});
   reserve.run(id,42,500,'initial');
   assert.equal(stop.run(id,raw,164).changes,0);
   db.exec('BEGIN IMMEDIATE');assert.equal(stop.run(id,raw,165).changes,1);
   db.prepare(query('DELETE FROM match_drafts WHERE')).run(id);db.exec('COMMIT');
   assert.equal(stop.run(id,raw,200).changes,0);assert.equal(reserve.run(id,170,500,'reroll').changes,0);
   for(const table of ['match_drafts','simulations','player_reports'])assert.equal(db.prepare('SELECT count(*) AS n FROM '+table).get().n,0);
 }finally{db.close()}
});
test('SQLite commits only at full time, is safe to retry and preserves both player reports',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'touchline-db-')),file=path.join(dir,'save.sqlite');
 let a,b;
 try{
   a=new DatabaseSync(file);initialize(a);
   b=new DatabaseSync(file);
   const reserve=query('INSERT INTO match_drafts'),player=query('INSERT INTO player_reports'),finish=query('INSERT INTO simulations');
   const checkpoint=query('UPDATE match_drafts SET state=?1,saved_at=?2 WHERE'),pause=query('UPDATE match_drafts SET state=?1,saved_at=?2,paused_at');
   const resume=query('UPDATE match_drafts SET state=?1,saved_at=?2,kickoff'),discard=query('DELETE FROM match_drafts');
   const id='26-CAG-MIL',end=JSON.stringify({fixture:id,phase:'final',start:12,elapsed:6800,score:[1,0]});
   a.prepare(reserve).run(id,12,100,'{"seed":24}');
   assert.throws(()=>b.prepare(reserve).run(id,13,100,'{"seed":25}'),/UNIQUE/);
   assert.equal(b.prepare('SELECT state FROM match_drafts').get().state,'{"seed":24}');
   assert.equal(b.prepare('SELECT * FROM simulations').get(),undefined);
   a.prepare(player).run('real',id,'q','MIL','{"goals":2}');
   a.prepare(checkpoint).run('minute 1',40,id);
   assert.equal(a.prepare(checkpoint).run('outdated',20,id).changes,0);
   a.prepare(pause).run('paused at 1',40,id);
   assert.equal(a.prepare(checkpoint).run('should not advance',50,id).changes,0);
   assert.equal(a.prepare(finish).run(1,0,end,id,9000,end).changes,0);
   assert.equal(a.prepare(resume).run('same state',99.9,100,id).changes,1);
   assert.equal(a.prepare(finish).run(1,0,end,id,6811,end).changes,0);
   assert.equal(a.prepare(finish).run(0,0,end,id,6812,end).changes,0);
   assert.equal(a.prepare(finish).run(1,0,end,'different fixture',9000,end).changes,0);
   a.exec('BEGIN IMMEDIATE');a.prepare(finish).run(1,0,end,id,6812,end);
   a.prepare(player).run('sim',id,'q','MIL','{"goals":0}');
   assert.throws(()=>a.prepare(player).run('sim',id,'q','MIL','{"goals":2}'),/UNIQUE/);
   a.exec('ROLLBACK');
   assert.equal(b.prepare('SELECT * FROM simulations').get(),undefined);
   assert.equal(b.prepare('SELECT COUNT(*) AS n FROM player_reports').get().n,1);
   a.exec('BEGIN IMMEDIATE');a.prepare(finish).run(1,0,end,id,6812,end);a.prepare(player).run('sim',id,'q','MIL','{"goals":0}');a.prepare(discard).run(id);a.exec('COMMIT');
   assert.equal(b.prepare(finish).run(9,9,end,id,9999,end).changes,0);
   assert.equal(b.prepare(reserve).run(id,20,100,'rerolled').changes,0);
   assert.equal(b.prepare('SELECT home FROM simulations').get().home,1);
   assert.equal(b.prepare('SELECT * FROM match_drafts').get(),undefined);
   assert.equal(b.prepare('SELECT COUNT(*) AS n FROM player_reports').get().n,2);
 }finally{b?.close();a?.close();for(const suffix of ['','-wal','-shm'])fs.rmSync(file+suffix,{force:true});fs.rmdirSync(dir)}
});
test('v1 migration preserves finished results and original unfinished snapshots; expiry leaves only reality',()=>{
 const db=new DatabaseSync(':memory:');
 try{
   initialize(db);
   const id='legacy-draft',state=JSON.stringify({fixture:id,start:1000,realKickoff:1500,elapsed:33,seed:23});
   const legacy=db.prepare('INSERT INTO simulations(fixture,start,final,home,away,state) VALUES(?,?,?,?,?,?)');
   legacy.run(id,1000,0,0,0,state);legacy.run('finished',12,1,2,0,'historic');
   db.prepare(query('INSERT INTO player_reports')).run('real',id,'q','MIL','{}');
   function migrate(){
     db.exec('BEGIN IMMEDIATE');db.exec(query('INSERT OR IGNORE INTO match_drafts'));db.exec(query('DELETE FROM simulations WHERE final=0'));db.exec('COMMIT');
   }
   migrate();migrate();
   const draft=db.prepare('SELECT * FROM match_drafts').get();
   assert.deepEqual([draft.fixture,draft.kickoff,draft.saved_at,draft.paused_at,draft.state],[id,1500,1033,null,state]);
   assert.equal(db.prepare('SELECT state FROM simulations').get().state,'historic');
   db.prepare(query('DELETE FROM match_drafts WHERE')).run(id);
   assert.equal(db.prepare('SELECT COUNT(*) AS n FROM match_drafts').get().n,0);
   assert.equal(db.prepare('SELECT COUNT(*) AS n FROM simulations WHERE fixture=?').get(id).n,0);
   assert.equal(db.prepare('SELECT origin FROM player_reports').get().origin,'real');
 }finally{db.close()}
});
test('a partial official refresh merges measured fields without losing known statistics or another player',()=>{
 const db=new DatabaseSync(':memory:');
 try{
   initialize(db);
   const insert=db.prepare(query('INSERT INTO player_reports VALUES'));
   insert.run('real','r','p1','MIL',JSON.stringify({stats:{goals:1,minutes:77}}));
   insert.run('real','r','p2','CAG',JSON.stringify({stats:{minutes:90}}));
   const merge=db.prepare(query('INSERT INTO player_reports VALUES(?,?,?,?,?) ON CONFLICT'));
   merge.run('real','r','p1','MIL',JSON.stringify({stats:{goals:0,assists:1}}));
   assert.deepEqual(JSON.parse(db.prepare("SELECT value FROM player_reports WHERE player='p1'").get().value).stats,{goals:0,minutes:77,assists:1});
   assert.equal(db.prepare('SELECT count(*) AS n FROM player_reports').get().n,2);
 }finally{db.close()}
});
test('a real engine checkpoint resumes from SQLite, crosses kickoff asleep and commits one matching full report',()=>{
 const db=new DatabaseSync(':memory:');
 const resource=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
 const league=resource('season'),id='test-background-clock';
 Engine.configure(resource('model'));
 const f={...league.fixtures[0],id,kickoff:100000,status:'scheduled',score:null};
 const clubs=[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id));
 const players=clubs.map(c=>league.players.filter(p=>p.club===c.id).map(p=>({...p,statsCovered:true,availability:'available'})));
 try{
   initialize(db);
   const initial=Device.start({f,clubs,players,verified:true,controlled:0,seed:81,now:99400});
   db.prepare(query('INSERT INTO match_drafts')).run(id,99400,f.kickoff,initial);Device.restore(initial);
   Device.command(id,99520,0,'shape','3-5-2');
   const before=Device.tick(id,99521);
   db.prepare(query('UPDATE match_drafts SET state=?1,saved_at=?2,paused_at')).run(Device.interrupt(id,99521),99521,id);
   Device.release(id);
   Device.restore(db.prepare('SELECT state FROM match_drafts WHERE fixture=?').get(id).state);
   assert.deepEqual(Device.tick(id,99988),before);
   const resumed=Device.resume(id,99999,f);
   db.prepare(query('UPDATE match_drafts SET state=?1,saved_at=?2,kickoff')).run(resumed,99999,f.kickoff,id);
   Device.release(id);Device.restore(db.prepare('SELECT state FROM match_drafts WHERE fixture=?').get(id).state);
   const deadline=Device.finishTime(id);
   assert.notEqual(Device.tickQuiet(id,deadline-.1).phase,'final');
   assert.equal(db.prepare('SELECT count(*) AS n FROM simulations').get().n,0);
   assert.equal(db.prepare('SELECT count(*) AS n FROM player_reports').get().n,0);
   const {score,phase}=Device.tickQuiet(id,deadline+130);assert.equal(phase,'final');
   const final=Device.save(id),report=Device.report(id);
   db.exec('BEGIN IMMEDIATE');
   assert.equal(db.prepare(query('INSERT INTO simulations')).run(...score,final,id,deadline+130,final).changes,1);
   const insert=db.prepare(query('INSERT INTO player_reports VALUES'));
   for(const p of report)insert.run('sim',id,p.id,p.club,JSON.stringify(p));
   db.prepare(query('DELETE FROM match_drafts WHERE')).run(id);db.exec('COMMIT');
   assert.equal(db.prepare(query('INSERT INTO simulations')).run(...score,final,id,deadline+200,final).changes,0);
   assert.equal(db.prepare('SELECT count(*) AS n FROM player_reports').get().n,report.length);
   assert.deepEqual(JSON.parse(db.prepare('SELECT state FROM simulations').get().state).score,score);
   assert.equal(Device.log(id).filter(e=>e.kind==='full').length,1);
 }finally{Device.release(id);db.close()}
});

test('a paused simulation can be resumed long after the real kickoff',()=>{
 const db=new DatabaseSync(':memory:');initialize(db);
 try{
   const id='26-JUV-UDI';
   db.prepare(query('INSERT INTO match_drafts')).run(id,12,100,'initial');
   db.prepare(query('UPDATE match_drafts SET state=?1,saved_at=?2,paused_at')).run('paused',40,id);
   assert.equal(db.prepare(query('UPDATE match_drafts SET state=?1,saved_at=?2,kickoff')).run('resumed',90000,100,id).changes,1);
   assert.equal(db.prepare('SELECT paused_at FROM match_drafts').get().paused_at,null);
 }finally{db.close()}
});
