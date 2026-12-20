// Collects the English text of every l.tr/league.tr/language.text/text(zh,en,ja) call in the app.
// Each literal becomes a key; "\(expr)" interpolations become {0}, {1}, ... placeholders.
// Translations for the catalog languages live in Tools/ui-translations.tsv (en, fr, de, es, it, pt, ko).
// Usage: node Tools/ui-strings.mjs           -> lists English keys that have no translation row
//        node Tools/ui-strings.mjs --write   -> rebuilds Touchline/Resources/ui-translations.json from the TSV
//        node Tools/ui-strings.mjs --audit   -> lists calls whose English argument is not a plain literal
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root=path.join(path.dirname(fileURLToPath(import.meta.url)),'..')
const appDir=path.join(root,'Touchline')
export const languages=['fr','de','es','it','pt','ko']
export const tsvPath=path.join(root,'Tools','ui-translations.tsv')
export const jsonPath=path.join(root,'Touchline','Resources','ui-translations.json')
// English text that reaches Language.text without a literal at the call site:
// position names from player-positions.json / PlayerPosition.slot (Named.name looks them up),
// the stat table in LeagueViews, and PlayingTendency's "More …"/"Fewer …" phrases.
const tendencies=['Shot attempts','Completed passes','Take-on attempts','Long passes attempted','Crosses attempted','Key passes','Pass interceptions']
export const extraKeys=[
  'Minutes','Goals','Assists','Shots','On target','Passes','Tackles','Fouls','Yellow cards','Red cards','Saves',
  'Goalkeeper','Centre-back','Left-back','Right-back','Left wing-back','Right wing-back','Full-back','Defender',
  'Defensive midfielder','Central midfielder','Left midfielder','Right midfielder','Wide midfielder','Midfielder',
  'Attacking midfielder','Playmaker','Wing half','Left winger','Right winger','Winger','Inside forward',
  'Striker','Centre-forward','Forward',
  ...tendencies.flatMap(a=>[a,'More '+a.toLowerCase(),'Fewer '+a.toLowerCase()]),
]

// Reads one Swift string literal starting at src[i]=='"'. Returns {end, parts:[string|{expr}]}.
function readLiteral(src,i){
  let hashes=0
  while(src[i]==='#'){hashes++;i++}
  if(src.startsWith('"""',i)) return null // multi-line literals are not UI keys here
  i++
  const parts=[];let text=''
  const close='"'+'#'.repeat(hashes)
  const esc='\\'+'#'.repeat(hashes)
  while(i<src.length){
    if(src.startsWith(close,i)){ if(text) parts.push(text); return {end:i+close.length,parts} }
    if(src.startsWith(esc,i)){
      i+=esc.length
      const c=src[i]
      if(c==='('){
        let depth=1,j=i+1
        while(j<src.length&&depth){
          if(src[j]==='"'){const lit=readLiteral(src,j); j=lit?lit.end:j+1; continue}
          if(src[j]==='(')depth++
          else if(src[j]===')')depth--
          j++
        }
        if(text){parts.push(text);text=''}
        parts.push({expr:src.slice(i+1,j-1)})
        i=j;continue
      }
      if(c==='n')text+='\n'
      else if(c==='t')text+='\t'
      else if(c==='0')text+='\0'
      else if(c==='u'&&src[i+1]==='{'){const e=src.indexOf('}',i);text+=String.fromCodePoint(parseInt(src.slice(i+2,e),16));i=e}
      else text+=c
      i++;continue
    }
    text+=src[i];i++
  }
  return null
}
// Splits the argument list of a call whose "(" is at src[open]; returns array of [start,end] per argument.
function splitArgs(src,open){
  const args=[];let depth=0,start=open+1,i=open+1
  while(i<src.length){
    const c=src[i]
    if(c==='"'||(c==='#'&&/#+"/.test(src.slice(i,i+4)))){const lit=readLiteral(src,i); if(!lit) return null; i=lit.end; continue}
    if(c==='('||c==='['||c==='{')depth++
    else if(c===')'||c===']'||c==='}'){ if(depth===0){args.push([start,i]);return args} depth--}
    else if(c===','&&depth===0){args.push([start,i]);start=i+1}
    i++
  }
  return null
}
export function template(parts){
  let n=0
  return parts.map(p=>typeof p==='string'?p.replace(/[{}]/g,m=>m+m):`{${n++}}`).join('')
}
// Every literal at the top level of an argument (ternary branches included).
function literalsIn(src,[s,e]){
  const out=[];let i=s,depth=0
  while(i<e){
    const c=src[i]
    if(c==='"'){
      const lit=readLiteral(src,i); if(!lit) break
      // A literal glued to other text with + is a fragment, not the string that reaches Language.text.
      const joined=/\+\s*$/.test(src.slice(s,i))||/^\s*\+/.test(src.slice(lit.end,e))
      if(depth===0&&!joined) out.push(lit.parts)
      i=lit.end; continue
    }
    if(c==='('||c==='['||c==='{')depth++
    else if(c===')'||c===']'||c==='}')depth--
    i++
  }
  return out
}
export function collect(){
  const keys=new Map()
  const call=/(?:\b(?:l|league|language|store|self)\.tr|\btr|\b(?:language|l|resolved|self)\.text|(?<![.\w])text)\(/g
  for(const file of fs.readdirSync(appDir).filter(f=>f.endsWith('.swift')).sort()){
    const src=fs.readFileSync(path.join(appDir,file),'utf8')
    for(const m of src.matchAll(call)){
      const open=m.index+m[0].length-1
      // skip the declarations themselves
      if(/func\s+$/.test(src.slice(Math.max(0,m.index-6),m.index))) continue
      const args=splitArgs(src,open)
      if(!args||args.length!==3) continue
      for(const parts of literalsIn(src,args[1])){
        if(!parts.some(p=>typeof p==='string'&&/[A-Za-z]/.test(p))) continue
        const key=template(parts)
        if(!keys.has(key)) keys.set(key,{key,file,example:parts.map(p=>typeof p==='string'?p:`\\(${p.expr})`).join('')})
      }
    }
  }
  return [...keys.values()]
}
export function audit(){
  const out=[]
  const call=/(?:\b(?:l|league|language|store|self)\.tr|\btr|\b(?:language|l|resolved|self)\.text|(?<![.\w])text)\(/g
  for(const file of fs.readdirSync(appDir).filter(f=>f.endsWith('.swift')).sort()){
    const src=fs.readFileSync(path.join(appDir,file),'utf8')
    for(const m of src.matchAll(call)){
      const open=m.index+m[0].length-1
      const args=splitArgs(src,open)
      if(!args){out.push(file+': unparsed at '+src.slice(m.index,m.index+80));continue}
      if(args.length!==3) continue
      const a=src.slice(...args[1]).trim()
      if(!/^"/.test(a)||/"\s*\+|\+\s*"/.test(a)) out.push(file+': '+a.slice(0,120).replace(/\n/g,' '))
    }
  }
  return out
}
if(process.argv[1]===fileURLToPath(import.meta.url)&&process.argv[2]==='--audit') console.log(audit().join('\n'))

export function readTSV(){
  const rows=new Map()
  for(const line of fs.readFileSync(tsvPath,'utf8').split('\n')){
    if(!line||line.startsWith('#')) continue
    const cols=line.split('\t')
    if(cols.length!==languages.length+1) throw new Error('bad row: '+line.slice(0,80))
    rows.set(cols[0],cols.slice(1))
  }
  return rows
}
export function requiredKeys(){ return [...new Set([...collect().map(k=>k.key),...extraKeys])] }
export const placeholders=s=>new Set([...s.replace(/\{\{|\}\}/g,'').matchAll(/\{(\d+)\}/g)].map(m=>m[1]))
export function build(){
  const rows=readTSV(), required=new Set(requiredKeys())
  const strings={}
  for(const [key,values] of [...rows].sort(([a],[b])=>a<b?-1:a>b?1:0)) if(required.has(key)) strings[key]=values
  return {languages,strings}
}
const main=process.argv[1]===fileURLToPath(import.meta.url)
if(main&&process.argv[2]==='--write'){
  fs.writeFileSync(jsonPath,JSON.stringify(build())+'\n')
  console.log('wrote',path.relative(root,jsonPath))
}else if(main&&!process.argv[2]){
  const rows=readTSV()
  for(const key of requiredKeys()) if(!rows.has(key)) console.log(key)
}
