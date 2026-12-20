import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {build,readTSV,requiredKeys,placeholders,languages,jsonPath} from '../Tools/ui-strings.mjs'

test('every interface string has French, German, Spanish, Italian, Portuguese and Korean text', () => {
  const rows=readTSV()
  const missing=requiredKeys().filter(key=>!rows.has(key))
  assert.deepEqual(missing,[],'add these to Tools/ui-translations.tsv')
  for(const key of requiredKeys()){
    rows.get(key).forEach((value,i)=>{
      assert.ok(value.trim(),`${languages[i]} is empty for ${JSON.stringify(key)}`)
      const extra=[...placeholders(value)].filter(n=>!placeholders(key).has(n))
      assert.deepEqual(extra,[],`${languages[i]} uses a placeholder the English text lacks: ${JSON.stringify(key)}`)
      if(/\s$/.test(key)) assert.match(value,/\s$/,`${languages[i]} drops the trailing space of ${JSON.stringify(key)}`)
      if(/^\s/.test(key)) assert.match(value,/^\s/,`${languages[i]} drops the leading space of ${JSON.stringify(key)}`)
    })
  }
})

test('bundled ui-translations.json matches the TSV (run node Tools/ui-strings.mjs --write)', () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(jsonPath,'utf8')),build())
})

// Same matching rule as UICatalog.translate in Models.swift.
function translator(table){
  const unescape=s=>s.replace(/\{\{/g,'{').replace(/\}\}/g,'}')
  const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
  const exact=new Map(), templates=[]
  for(const [key,values] of Object.entries(table.strings)){
    if(!/\{\d+\}/.test(key.replace(/\{\{|\}\}/g,''))){exact.set(unescape(key),values);continue}
    const literals=key.split(/\{\d+\}/).map(unescape)
    const regex=new RegExp('^'+literals.map(escape).join('(.*?)')+'$','s')
    templates.push({key,regex,length:literals.join('').length,values})
  }
  templates.sort((a,b)=>b.length-a.length||(a.key<b.key?-1:a.key>b.key?1:0))
  return (english,lang)=>{
    const column=table.languages.indexOf(lang)
    if(exact.has(english)) return {text:exact.get(english)[column]}
    for(const t of templates){
      const m=english.match(t.regex); if(!m) continue
      let out=t.values[column]
      for(let i=m.length-1;i>=1;i--) out=out.split(`{${i-1}}`).join(m[i])
      return {text:unescape(out),key:t.key}
    }
    return {text:english}
  }
}

test('interpolated text finds its own template and fills the values', () => {
  const table=build(), tr=translator(table)
  assert.equal(tr('Matchday 7','fr').text,'Journée 7')
  assert.equal(tr('Matchday 7','ko').text,'7라운드')
  assert.equal(tr('Rossi sets up Bianchi, who scores with a volley!','it').key,'{0} sets up {1}, who scores with {2}!')
  assert.equal(tr('Kickoff in 2h 5m','de').text,'Anstoß in 2h 5m')
  for(const key of Object.keys(table.strings)){
    if(!/\{\d+\}/.test(key)) continue
    const sample=key.replace(/\{(\d+)\}/g,(_,n)=>`Name${n}`)
    assert.equal(tr(sample,'es').key,key,`"${sample}" is caught by another template`)
  }
})
