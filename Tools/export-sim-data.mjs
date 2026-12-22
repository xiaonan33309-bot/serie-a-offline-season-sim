// Copies new shared simulations from the relay (Tools/sim-relay) into the sim-data branch
// checkout given as the first argument: JSONL files per day under YYYY-MM/, and the last
// exported row id in cursor.json. Run daily by .github/workflows/sim-data-export.yml.
// Usage: node Tools/export-sim-data.mjs <sim-data checkout> [relay base URL]
import fs from 'node:fs'
import path from 'node:path'
import {pathToFileURL} from 'node:url'
import {clean} from './sim-relay/worker.js'

// A page is small because the relay's free plan allows 10 ms of CPU per request.
const PAGE=10
const FILE_BYTES=40e6   // GitHub refuses files over 100 MB: a busy day continues in <day>-2.jsonl
const RUN_MS=7*60e3     // the job stops at 10 minutes; what is left waits for the next run

export async function exportNew(dir,base,{get=fetch,fileBytes=FILE_BYTES,runMs=RUN_MS,pause=2000}={}){
  const cursorFile=path.join(dir,'cursor.json'),started=Date.now()
  let after=fs.existsSync(cursorFile)?JSON.parse(fs.readFileSync(cursorFile,'utf8')).after:0
  let total=0,refused=0,error=null
  const page=async()=>{
    for(let attempt=1;;attempt++){
      try{
        const response=await get(`${base}/v1/export?after=${after}&limit=${PAGE}`)
        if(!response.ok)throw Error(`relay ${response.status}`)
        return (await response.json()).records
      }catch(e){if(attempt===3)throw e;await new Promise(r=>setTimeout(r,pause*attempt))}
    }
  }
  const target=(day,size)=>{
    for(let part=1;;part++){
      const file=path.join(dir,day.slice(0,7),day+(part>1?'-'+part:'')+'.jsonl')
      if(!fs.existsSync(file)||fs.statSync(file).size+size<=fileBytes)return file
    }
  }
  while(Date.now()-started<runMs){
    let records
    // Records already copied are kept, with their cursor, when the relay stops answering.
    try{records=await page()}catch(e){error=e;break}
    if(!records.length)break
    for(const {id,received,record} of records){
      after=Math.max(after,id)
      // Checked again here: this is the last step before the records are public.
      const valid=/^\d{4}-\d{2}-\d{2}$/.test(received)&&clean(record)
      if(!valid){refused++;continue}
      const line=JSON.stringify({...valid,receivedDay:received})+'\n',file=target(received,Buffer.byteLength(line))
      fs.mkdirSync(path.dirname(file),{recursive:true})
      fs.appendFileSync(file,line)
      total++
    }
  }
  fs.writeFileSync(cursorFile,JSON.stringify({after},null,1)+'\n')
  return {total,refused,after,error}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const dir=process.argv[2],base=(process.argv[3]||process.env.SIM_RELAY_URL||'').replace(/\/$/,'')
  if(!dir||!base)throw Error('usage: export-sim-data.mjs <dir> <relay url>')
  const {total,refused,after,error}=await exportNew(dir,base)
  console.log(`exported ${total} record(s), refused ${refused}, cursor ${after}`)
  if(error){
    // Some records were copied: publish them and try the rest tomorrow. None: fail visibly.
    console.log(`::warning::relay stopped answering: ${error.message}`)
    if(!total)process.exitCode=1
  }
}
