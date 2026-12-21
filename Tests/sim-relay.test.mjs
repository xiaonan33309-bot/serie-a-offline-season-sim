import assert from 'node:assert/strict';
import test from 'node:test';
import {accept,clean} from '../Tools/sim-relay/worker.js';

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
