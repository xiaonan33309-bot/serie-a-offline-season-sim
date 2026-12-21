// Copies new shared simulations from the relay (Tools/sim-relay) into the sim-data branch
// checkout given as the first argument: one JSONL file per day under YYYY-MM/, and the last
// exported row id in cursor.json. Run daily by .github/workflows/sim-data-export.yml.
// Usage: node Tools/export-sim-data.mjs <sim-data checkout> [relay base URL]
import fs from 'node:fs'
import path from 'node:path'

const dir=process.argv[2]
const base=(process.argv[3]||process.env.SIM_RELAY_URL||'').replace(/\/$/,'')
if(!dir||!base)throw Error('usage: export-sim-data.mjs <dir> <relay url>')
const cursorFile=path.join(dir,'cursor.json')
let after=fs.existsSync(cursorFile)?JSON.parse(fs.readFileSync(cursorFile,'utf8')).after:0
let total=0
for(let page=0;page<200;page++){
  const response=await fetch(`${base}/v1/export?after=${after}&limit=500`)
  if(!response.ok)throw Error(`relay ${response.status}`)
  const {records}=await response.json()
  if(!records.length)break
  for(const {id,received,record} of records){
    if(!/^\d{4}-\d{2}-\d{2}$/.test(received))continue
    const file=path.join(dir,received.slice(0,7),received+'.jsonl')
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.appendFileSync(file,JSON.stringify({...record,receivedDay:received})+'\n')
    after=Math.max(after,id);total++
  }
}
fs.writeFileSync(cursorFile,JSON.stringify({after},null,1)+'\n')
console.log(`exported ${total} record(s), cursor ${after}`)
