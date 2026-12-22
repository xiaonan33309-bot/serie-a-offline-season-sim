import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import worker,{accept,clean} from '../Tools/sim-relay/worker.js';
import {exportNew} from '../Tools/export-sim-data.mjs';

const record={schema:1,fixture:'2026-27-r5-int-mil',score:[2,1],seed:9,events:[],report:[]};

test('the relay keeps only known fields of valid records',()=>{
  const out=clean({...record,deviceId:'abc',email:'x@y.z'});
  assert.deepEqual(Object.keys(out).sort(),['events','fixture','report','schema','score','seed']);
  assert.equal(clean({...record,schema:2}),null);
  assert.equal(clean({...record,fixture:'../../main'}),null);
  assert.equal(clean({...record,score:[1]}),null);
  assert.equal(clean({...record,report:'x'.repeat(70000)}),null);
});

test('the relay rejects oversized, malformed and empty uploads',()=>{
  assert.equal(accept('nope').status,400);
  assert.equal(accept(JSON.stringify({records:[]})).status,400);
  assert.equal(accept(JSON.stringify({records:Array(21).fill(record)})).status,400);
  assert.equal(accept(JSON.stringify({records:[{schema:1}]})).status,422);
  assert.equal(accept('x'.repeat(600*1024)).status,413);
  assert.equal(accept(JSON.stringify({records:[record,{bad:1}]})).records.length,1);
});

test('free text, links and addresses never reach the public records',()=>{
  assert.ok(clean({...record,app:'1.4.4 (19)',events:[{kind:'goal',a:'UDI-edoardopiana',b:null}],rosterAsOf:'2026-12-20T09:00:00Z'}));
  for(const bad of ['hello there','https://x.y/z','x@y.z','<script>','你好','a'.repeat(49)]){
    assert.equal(clean({...record,events:[{kind:bad}]}),null,bad);
    assert.equal(clean({...record,report:[{[bad]:1}]}),null,bad);
    assert.equal(clean({...record,app:bad}),null,bad);
  }
  assert.equal(accept(`{"records":[${JSON.stringify(record).slice(0,-1)},"plan":${'['.repeat(5000)}${']'.repeat(5000)}}]}`).status,422);
});

test('an export page returns the stored records without parsing them',async()=>{
  const rows=[{id:3,received:'2026-12-22',body:JSON.stringify(record)}];let asked;
  const DB={prepare:sql=>({run:async()=>{},bind:(...a)=>({all:async()=>{asked=a;return {results:rows}}})})};
  const reply=await worker.fetch(new Request('https://relay.test/v1/export?after=2&limit=500'),{DB});
  assert.deepEqual(await reply.json(),{records:[{id:3,received:'2026-12-22',record}]});
  assert.deepEqual(asked,[2,20]);
});

test('the daily export pages, refuses bad records, splits files and keeps progress on failure',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sim-data-'));
  const rows=Array.from({length:25},(_,i)=>({id:i+1,received:'2026-12-22',record:i===4?{...record,events:[{kind:'buy now!'}]}:{...record,seed:i}}));
  let down=true;
  const get=async url=>{
    const after=+new URL(url).searchParams.get('after');
    if(down&&after>=20)return {ok:false,status:503};
    return {ok:true,json:async()=>({records:rows.filter(r=>r.id>after).slice(0,10)})};
  };
  const lines=()=>fs.readdirSync(path.join(dir,'2026-12')).sort().map(f=>fs.readFileSync(path.join(dir,'2026-12',f),'utf8').trim().split('\n').length);
  const first=await exportNew(dir,'https://relay.test',{get,pause:0,fileBytes:1500});
  assert.deepEqual([first.total,first.refused,first.after,first.error.message],[19,1,20,'relay 503']);
  down=false;
  const second=await exportNew(dir,'https://relay.test',{get,pause:0,fileBytes:1500});
  assert.deepEqual([second.total,second.after,second.error],[5,25,null]);
  assert.ok(lines().length>1);
  assert.equal(lines().reduce((a,b)=>a+b),24);
  fs.rmSync(dir,{recursive:true});
});
