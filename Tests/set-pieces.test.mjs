import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import '../Touchline/Resources/engine.js';
const read=name=>JSON.parse(fs.readFileSync(new URL('../Touchline/Resources/'+name+'.json',import.meta.url)));
const league=read('season'),model=read('model');
const squad=id=>league.players.filter(p=>p.club===id).map(p=>({...p,statsCovered:true,availability:'available'}));
const strength={goals:[1.4,1.2],probs:[.42,.27,.31],asOf:'2026-11-30'};
function season(m,n=40){
  Engine.configure(m);let corners=0,shots=0,headers=0,fk=0,fkGoals=0,first=null;
  for(let i=0;i<n;i++){
    const f=league.fixtures[(i*5)%league.fixtures.length];
    const g=Engine.make({f:{...f,kickoff:100000,status:'scheduled'},clubs:[f.home,f.away].map(id=>league.clubs.find(c=>c.id===id)),players:[squad(f.home),squad(f.away)],now:99900,verified:true,seed:300+i,strength});
    Engine.advance(g,110000);first??=g;
    const ev=g.events;
    for(let k=0;k<ev.length;k++){const e=ev[k];
      if(e.shotOrigin==='freeKick'){fk++;if(e.kind==='goal')fkGoals++}
      if(e.kind!=='corner')continue;corners++;
      for(let j=k+1;j<ev.length&&ev[j].time-e.time<=10;j++){const x=ev[j];if(x.shotZone&&x.side===e.side){shots++;if(x.shotBody==='head')headers++;break}}}
  }
  return {corners,shots,headers,fk,fkGoals,first};
}

test('learned set pieces: corners lead to attempts, mostly headers, and free kicks are struck from range',()=>{
  const r=season(model);
  assert.equal(r.first.setPieceVersion,1);
  // Five leagues 2017/18: 27% of corners are followed by a shot within 10 s, 48% of those headed.
  assert.ok(r.shots/r.corners>.18&&r.shots/r.corners<.38,JSON.stringify(r));
  assert.ok(r.headers/r.shots>.3,JSON.stringify(r));
  assert.ok(r.fk>10,JSON.stringify(r));
});

test('without a set-piece model corners and free kicks play as before',()=>{
  const {setPieces,...without}=model;
  const a=season(without,6),b=season(without,6);
  assert.equal(a.first.setPieceVersion,undefined);
  assert.deepEqual([a.corners,a.shots,a.fk],[b.corners,b.shots,b.fk]);
});

test('a policy can carry set pieces, inside bounds',()=>{
  const v=(model.processModel.selfPlay?.version??0)+1,ok={format:1,version:v,requires:4,engine:{shotScale:.6},setPieces:{corner:{...model.setPieces.corner,firstShot:.3},freeKick:model.setPieces.freeKick}};
  assert.equal(Engine.withPolicy(model,ok).setPieces.corner.firstShot,.3);
  assert.equal(Engine.withPolicy(model,{...ok,setPieces:{...ok.setPieces,corner:{...ok.setPieces.corner,header:2}}}),null);
  assert.equal(Engine.withPolicy(model,{...ok,setPieces:{...ok.setPieces,freeKick:{...ok.setPieces.freeKick,xg:{intercept:0,dist:.5}}}}),null);
});
