import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

// Every tracked text file must be free of merge-conflict markers, and every
// tracked JSON file must parse: calibration records and models are read by tools.
const files=execFileSync('git',['ls-files'],{encoding:'utf8'}).split('\n').filter(Boolean)
 .filter(f=>/\.(json|js|mjs|py|swift|md|ya?ml)$/.test(f)&&fs.existsSync(f));
const marker=/^(<{7,}|>{7,}) |^={7,}$/m;

test('no tracked file contains merge-conflict markers',()=>{
 const bad=files.filter(f=>marker.test(fs.readFileSync(f,'utf8')));
 assert.deepEqual(bad,[]);
});

test('every tracked JSON file parses',()=>{
 const bad=[];
 for(const f of files.filter(f=>f.endsWith('.json'))){
  try{JSON.parse(fs.readFileSync(f,'utf8'))}catch(e){bad.push(`${f}: ${e.message}`)}
 }
 assert.deepEqual(bad,[]);
});
