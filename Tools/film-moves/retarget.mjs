// Turns captured human movement (CMU Graphics Lab Motion Capture Database as bones-only FBX, for example
// https://huggingface.co/datasets/gbionics/cmu-fbx) onto the skeleton of the players in the goal films.
// Needs playwright and three (npm) next to it: node retarget.mjs FBX_DIR THREE_DIR OUT.json , then build.py.
import {chromium} from 'playwright';import http from 'node:http';import fs from 'node:fs';import path from 'node:path';
const [,,clips,three,out]=process.argv,film=path.resolve(import.meta.dirname,'../../Touchline/Resources/Film'),names=fs.readdirSync(clips).filter(f=>f.endsWith('.fbx')).map(f=>f.slice(0,-4));
const html=`<script type="importmap">{"imports":{"three":"/nm/three/build/three.module.js","three/addons/":"/nm/three/examples/jsm/"}}</script><script type="module">
import * as T from 'three';import {FBXLoader} from 'three/addons/loaders/FBXLoader.js';import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
const m=(await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync('/players.glb')).scene;m.updateMatrixWorld(true);const V=n=>n.getWorldPosition(new T.Vector3()),Q=n=>n.getWorldQuaternion(new T.Quaternion()),B=n=>m.getObjectByName(n);
const map=[['Hips','hip'],['Spine','abdomen'],['Spine1','abdomen','chest'],['Spine2','chest'],['Neck','neck'],['Head','head'],...['Left','Right'].flatMap(s=>{const p=s[0].toLowerCase();return [[s+'Shoulder',p+'Collar',,s+'Arm',p+'Shldr'],[s+'Arm',p+'Shldr',,s+'ForeArm',p+'ForeArm'],[s+'ForeArm',p+'ForeArm',,s+'Hand',p+'Hand'],[s+'Hand',p+'Hand',,s+'HandMiddle1',p+'Mid1'],[s+'UpLeg',p+'Thigh',,s+'Leg',p+'Shin'],[s+'Leg',p+'Shin',,s+'Foot',p+'Foot'],[s+'Foot',p+'Foot']]})];
const rest=new Map(map.map(([t])=>[t,Q(B(t))])),out={};window.bones=map.map(q=>q[0]);
for(const name of ${JSON.stringify(names)}){try{
 const g=await new FBXLoader().loadAsync('/cmu/'+name+'.fbx');g.updateMatrixWorld(true);const S=n=>g.getObjectByName(n),s0=new Map();g.traverse(n=>s0.set(n.name,Q(n)));
 const align=new Map(map.map(([t,s,,tc,sc])=>{const a=new T.Quaternion();if(tc)a.setFromUnitVectors(V(B(tc)).sub(V(B(t))).normalize(),V(S(sc)).sub(V(S(s))).normalize());return [t,a]}));
 const feet0=Math.min(V(S('lFoot')).y,V(S('rFoot')).y),scale=(0.97-.09)/(V(S('lThigh')).y-feet0);
 const x=new T.AnimationMixer(g),c=g.animations[0],a=x.clipAction(c);a.play();const n=Math.floor(c.duration*30),F=[];
 for(let k=0;k<n;k++){x.setTime(k/30);g.updateMatrixWorld(true);const w=new Map(),row=[];const h=V(S('hip'));
  for(const [t,s,s2] of map){let r=Q(S(s)).multiply(s0.get(s).clone().invert());if(s2)r.slerp(Q(S(s2)).multiply(s0.get(s2).clone().invert()),.5);w.set(t,r.multiply(align.get(t)).multiply(rest.get(t)))}
  for(const t of ['LeftShoulder','RightShoulder'])w.get(t).slerp(Q(S('chest')).multiply(s0.get('chest').clone().invert()).multiply(rest.get(t)),.6);
  for(const [t] of map){let p=B(t).parent;while(p&&!w.has(p.name))p=p.parent;const l=(p?w.get(p.name).clone():Q(B('Hips').parent)).invert().multiply(w.get(t));row.push(l.x,l.y,l.z,l.w)}
  F.push([(h.x)*scale,(h.y-V(S('hip')).y*0)*scale,h.z*scale,...row].map(v=>+v.toFixed(5)))}
 out[name]=F}catch(e){console.log(name,e.message)}}
window.rig=(()=>{const o={off:{},parent:{}};for(const n of [...map.map(q=>q[0]),'LeftToeBase','RightToeBase','LeftToe_End','RightToe_End']){const b=m.getObjectByName(n);o.off[n]=b.position.toArray();o.parent[n]=b.parent.name;o.off[n+'q']=b.quaternion.toArray()}return o})();window.out=out;window.done=1</script>`;
const server=http.createServer((q,r)=>{const u=decodeURIComponent(q.url.split('?')[0]);if(u==='/'){r.setHeader('content-type','text/html');return r.end(html)}
  const f=u.startsWith('/cmu/')?path.join(clips,u.slice(5)):u.startsWith('/nm/three/')?path.join(three,u.slice(10)):path.join(film,u);if(!fs.existsSync(f)){r.statusCode=404;return r.end()}
  r.setHeader('content-type',f.endsWith('.js')?'text/javascript':'application/octet-stream');fs.createReadStream(f).pipe(r)}).listen(0);
const browser=await chromium.launch(),tab=await browser.newPage();tab.on('console',m=>console.log(m.text()));await tab.goto(`http://localhost:${server.address().port}/`);await tab.waitForFunction('window.done',null,{timeout:0});
fs.writeFileSync(out,JSON.stringify({bones:await tab.evaluate('window.bones'),clips:await tab.evaluate('window.out'),rig:await tab.evaluate('window.rig')}));await browser.close();server.close();
