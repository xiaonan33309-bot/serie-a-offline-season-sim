import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import '../Touchline/Resources/engine.js';
import {buildRatings,engineValues,outfieldAttributes,keeperAttributes} from '../Tools/player-ratings.mjs';

const file=p=>JSON.parse(readFileSync(new URL(p,import.meta.url)));
const league=file('../Touchline/Resources/season.json');
function sample(){
  let seed=7;const r=()=>(seed=(seed*16807)%2147483647)/2147483647;
  // The open squad file's players only: the algorithm checks below don't move when the club
  // pages add a player (Feeds.wikiSquadRows).
  const players=league.players.filter(p=>p.listedBy!=='wikipedia').map(p=>({id:p.id,qid:p.qid,club:p.club,role:p.role,positions:[],heightCm:170+Math.floor(r()*25),birthDate:`${1992+Math.floor(r()*14)}-05-01`}));
  const stats={};
  for(const p of players){const g=Math.floor(r()*15),st=Math.floor(g*r());stats[p.id]={games:g,starts:st,minutes:st*84+(g-st)*22,
    goals:p.role==='FW'?Math.floor(r()*7):Math.floor(r()*2),assists:Math.floor(r()*3),yellow:Math.floor(r()*4),red:0,conceded:p.role==='GK'?Math.floor(r()*22):null}}
  const clubs=Object.fromEntries(league.clubs.map(c=>[c.id,{attack:r()-.5,defence:r()-.5}]));
  return {asOf:'2026-12-09',players,seasons:[{season:'2026-2027',weight:1,stats,clubGames:Object.fromEntries(league.clubs.map(c=>[c.id,15]))}],
    career:Object.fromEntries(players.map(p=>[p.id,{apps:Math.floor(r()*300),caps:Math.floor(r()*40)}])),clubs};
}

test('every player gets an overall out of 100 and the attributes of his position',()=>{
  const input=sample(),out=buildRatings(input),list=Object.values(out);
  assert.equal(list.length,input.players.length);
  for(const o of list){
    assert.ok(o.overall>=1&&o.overall<=100);
    assert.deepEqual(Object.keys(o.attrs).sort(),[...(o.group==='GK'?keeperAttributes:outfieldAttributes)].sort());
    for(const v of Object.values(o.attrs))assert.ok(Number.isInteger(v)&&v>=1&&v<=100);
  }
  const mean=list.reduce((t,o)=>t+o.overall,0)/list.length;
  assert.ok(Math.abs(mean-70)<1,`league mean ${mean}`);
});

test('more goals per minute mean better finishing, all else equal',()=>{
  const input=sample(),fw=input.players.filter(p=>p.role==='FW').slice(0,2);
  for(const p of fw)Object.assign(input.seasons[0].stats[p.id],{games:15,starts:15,minutes:1260,goals:2});
  input.seasons[0].stats[fw[1].id].goals=10;input.career[fw[1].id]=input.career[fw[0].id];
  Object.assign(fw[1],{heightCm:fw[0].heightCm,birthDate:fw[0].birthDate,club:fw[0].club});
  const out=buildRatings(input);
  assert.ok(out[fw[1].id].attrs.finishing>=out[fw[0].id].attrs.finishing+5,`${out[fw[1].id].attrs.finishing} vs ${out[fw[0].id].attrs.finishing}`);
});

test('a squad member with no evidence (no minutes, career or caps) rates below the regulars, whatever his club or generic position',()=>{
  const input=sample(),slot={DF:['CB'],FW:['ST']};
  for(const p of input.players)p.positions=slot[p.role]||[];
  const top=Object.entries(input.clubs).sort((a,b)=>(b[1].attack-b[1].defence)-(a[1].attack-a[1].defence))[0][0];
  // Unproven youths at the strongest club, some known only as "Defender" or "Forward".
  const youths=['DF','DF','FW','MF'].map((role,i)=>({id:'youth'+i,qid:null,club:top,role,positions:[],heightCm:null,birthDate:null}));
  input.players.push(...youths);
  const out=buildRatings(input),regulars=input.players.filter(p=>(input.seasons[0].stats[p.id]?.starts||0)>=10).map(p=>out[p.id].overall).sort((a,b)=>a-b);
  const median=regulars[Math.floor(regulars.length/2)];
  for(const y of youths)assert.ok(out[y.id].overall<median&&out[y.id].overall<=67,`${y.role} youth ${out[y.id].overall} vs regulars' median ${median}`);
});

test('a typical rating plays exactly like the engine defaults',()=>{
  const typical={group:'CM',overall:70,attrs:Object.fromEntries(outfieldAttributes.map(a=>[a,65]))};
  assert.deepEqual(engineValues(typical),{pass:.8,finish:.1,work:0,rating:.5});
  const base=Engine.ability({role:'MF'}),rated=Engine.ability({role:'MF',ratings:{engine:engineValues(typical)}});
  assert.deepEqual(rated,base);
  const strong=Engine.ability({role:'MF',ratings:{engine:{pass:.86,finish:.13,work:.05,rating:.7}}});
  assert.ok(strong.pass>base.pass&&strong.finish>base.finish&&strong.work>base.work&&strong.rating>base.rating);
});

test('the bundled ratings cover the registered squads',()=>{
  const url=new URL('../Touchline/Resources/player-ratings.json',import.meta.url);
  if(!existsSync(url))return;
  const ratings=JSON.parse(readFileSync(url));
  assert.equal(ratings.format,1);
  const covered=league.players.filter(p=>ratings.players[p.id]).length;
  assert.ok(covered>=league.players.length*.95,`${covered} of ${league.players.length}`);
});
