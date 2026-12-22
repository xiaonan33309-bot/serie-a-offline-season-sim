import test from 'node:test'
import assert from 'node:assert/strict'
import '../Tools/card-core.mjs'
import {baseModel,fixtureInput} from '../Tools/card-core.mjs'
import {readRound,ratingOf,roundRatings,mergeRatings} from '../Tools/build-match-ratings.mjs'

const row=(role,stats,extra={})=>({id:'a',club:'MIL',role,appeared:true,stats:{minutes:90,...stats},...extra})
const rate=(...args)=>Engine.matchRatings([row(...args)])[0]

test('goals, assists and saves raise a rating; cards, own goals and goals conceded lower it',()=>{
  const plain=rate('FW',{passes:10,completed:8})
  assert.ok(rate('FW',{passes:10,completed:8,goals:1})>=plain+1)
  assert.ok(rate('MF',{assists:1})>rate('MF',{}))
  assert.ok(rate('GK',{saves:6})>rate('GK',{saves:1}))
  assert.ok(rate('GK',{conceded:4})<rate('GK',{conceded:0}))
  assert.ok(rate('DF',{concededOnPitch:3})<rate('DF',{concededOnPitch:0}))
  assert.ok(rate('DF',{red:1})<rate('DF',{yellow:1}))
  assert.ok(rate('DF',{ownGoals:1})<rate('DF',{}))
  assert.ok(rate('FW',{goals:9})<=10&&rate('GK',{conceded:30})>=3)
})

test('unused players and short, uneventful appearances have no rating',()=>{
  assert.equal(rate('MF',{minutes:0},{appeared:false}),null)
  assert.equal(rate('MF',{minutes:9}),null)
  assert.equal(typeof rate('FW',{minutes:9,goals:1}),'number')
  // Reports saved before some counts existed are rated from what they have.
  assert.equal(typeof Engine.matchRatings([{role:'DF',stats:{minutes:90}}])[0],'number')
})

test('simulated ratings centre on 6.6 in every line with a realistic spread',()=>{
  Engine.configure(baseModel)
  const by={}
  for(let n=0;n<380;n+=8){
    const g=Engine.make(fixtureInput(n,3));Engine.advance(g,110000)
    const rows=Engine.report(g)
    Engine.matchRatings(rows).forEach((v,i)=>{if(v!=null)(by[rows[i].role]??=[]).push(v)})
  }
  for(const role of ['GK','DF','MF','FW']){
    const list=by[role],mean=list.reduce((a,b)=>a+b,0)/list.length,sd=Math.sqrt(list.reduce((a,b)=>a+(b-mean)**2,0)/list.length)
    assert.ok(Math.abs(mean-6.6)<.25,role+' mean '+mean)
    assert.ok(sd>.45&&sd<.95,role+' sd '+sd)
  }
})

const line=(club,name,marks)=>`<tr><td><a href="https://www.fantacalcio.it/serie-a/squadre/${club}/x/1"><span>${name}</span></a></td>${marks.map(m=>`<td><span class="player-grade " data-value="${m}"></span></td>`).join('')}</tr>`
test('a round page gives the average mark of each player',()=>{
  const rows=readRound('<table>'+line('milan','Leao R.',['7,5','7','6,5'])+line('inter','Bastoni',['55'])+line('nowhere','X',['6'])+'</table>')
  assert.deepEqual(rows,[{club:'MIL',name:'R. Leao',mark:7}])
  assert.equal(ratingOf(5.98),6.6);assert.equal(ratingOf(2),3);assert.equal(ratingOf(10),10)
})

test('only played fixtures with real marks for both sides are published',()=>{
  const side=(club,same)=>Array.from({length:13},(_,i)=>({club,name:club+i,mark:same?6:5+i/5}))
  const find=r=>({id:r.name}),f={id:'x',home:'MIL',away:'INT',kickoff:1000,day:'2026-08-22'}
  const both=[...side('MIL'),...side('INT')]
  assert.equal(Object.keys(roundRatings(both,[f],1e6,find).fixtures.x.MIL).length,13)
  assert.deepEqual(roundRatings(both,[f],2000,find).fixtures,{})
  assert.deepEqual(roundRatings(side('MIL'),[f],1e6,find).fixtures,{})
  // Token marks for a match that was not played.
  assert.deepEqual(roundRatings([...side('MIL',true),...side('INT',true)],[f],1e6,find).fixtures,{})
})

test('new marks correct old ones and keep players who have since left',()=>{
  const old={x:{MIL:{gone:7,stays:6}}}
  assert.deepEqual(mergeRatings(old,{x:{MIL:{stays:6.5}}}),{x:{MIL:{gone:7,stays:6.5}}})
  assert.deepEqual(old.x.MIL.stays,6)
})
