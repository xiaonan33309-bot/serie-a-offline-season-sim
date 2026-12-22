// Film-style replay of one shot. The bodies, their moves, the pitch and the stands are prepared;
// everything that makes this shot this shot (the pass before it, where everybody ran, the angle,
// where the ball went, who dived where, kits and numbers) comes from the match itself.
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';
import {clone} from 'three/addons/utils/SkeletonUtils.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';
import {ShaderPass} from 'three/addons/postprocessing/ShaderPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {Moves} from './moves.js';

const V3=(x,y,z)=>new T.Vector3(x,y,z),lerp=(a,b,k)=>a+(b-a)*k,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const ease=k=>{k=clamp(k,0,1);return k*k*(3-2*k)},step=(a,b,v)=>ease((v-a)/(b-a));
const noise=(i,k)=>{const v=Math.sin(i*127.1+k*311.7)*43758.5453;return v-Math.floor(v)};
const canvas=(w,h,draw)=>{const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);return c};
const texture=(c,srgb=true)=>{const t=new T.CanvasTexture(c);if(srgb)t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;return t};

const wrap=a=>((a+Math.PI*5)%(Math.PI*2))-Math.PI;
// World: x along the pitch (0-105, the attacked goal at 105), y up, z across (0-68), in metres.
class Script{
  constructor(clip,lib){
    this.lib=lib;
    const e=clip.event,last=clip.moves.at(-1);
    const flip=last.ballFrom.x<52.5,at=p=>flip?[105-p.x,68-p.y]:[p.x,p.y];
    this.kind=e.kind==='ownGoal'?'goal':e.kind;this.header=e.shotBody==='head';
    const moves=clip.moves.slice(-3);this.tracks=[];const by=new Map();
    for(const m of moves)m.to.forEach((q,i)=>{
      let t=by.get(q.id);
      if(!t){t={id:q.id,side:q.side,number:q.number,keeper:q.keeper,knots:[[m.begin,...at(m.from[i])]]};by.set(q.id,t);this.tracks.push(t)}
      const b=at(q),land=m.begin+m.delay+m.travel;
      if(q.id===m.receiverID&&m.end-land>.3)t.knots.push([land,...b]);
      t.knots.push([m.end,...b]);
    });
    this.by=by;
    this.moves=moves.map(m=>({begin:m.begin,release:m.begin+m.delay,land:m.begin+m.delay+m.travel,from:at(m.ballFrom),to:at(m.ballTo),source:m.sourceID,receiver:m.receiverID}));
    const s=this.moves.at(-1);
    // An own goal is struck by the last man in front of his own keeper.
    this.shooter=by.get(e.a)??this.tracks[1];
    this.attack=e.kind==='ownGoal'?1-this.shooter.side:this.shooter.side;
    this.keeper=this.tracks.find(t=>t.keeper&&t.side!==this.attack)??this.tracks[0];
    // Moments with a shape of their own: a free kick over the wall, a corner, a through ball, a penalty.
    const pass=this.moves.at(-2),dead=['freeKick','penalty'].includes(e.shotOrigin);
    this.scene=dead?e.shotOrigin:pass&&pass.from[0]>103.5&&Math.abs(pass.from[1]-34)>32?'corner':
      pass&&!this.header&&pass.source!==pass.receiver&&pass.receiver===this.shooter.id&&pass.to[0]-pass.from[0]>9&&pass.to[0]>80&&pass.from[0]>45&&s.from[0]<101?'through':null;
    if(dead)this.moves=[s];
    if(this.scene==='through'){
      // He runs in behind on to the ball, takes it in his stride and shoots within a second or so.
      const w=[s.from[0]-pass.from[0],s.from[1]-pass.from[1]],l=Math.hypot(...w);this.run=[w[0]/l*.92+.08,w[1]/l*.92];const k=Math.hypot(...this.run);this.run=this.run.map(v=>v/k);
      pass.to=[s.from[0]-this.run[0]*6.2,s.from[1]-this.run[1]*6.2];pass.land=pass.release+Math.hypot(pass.to[0]-pass.from[0],pass.to[1]-pass.from[1])/13.5;s.release=pass.land+1.2;s.begin=pass.end=pass.land;
    }
    this.start=V3(s.from[0],this.header?2.27:.11,s.from[1]);
    const seed=e.id*7+e.time;
    let z=s.to[0]>103?s.to[1]:34+(noise(seed,1)-.5)*5;const off=Math.abs(z-34);
    let h=.2+noise(seed,2)**1.3*2;
    if(this.kind==='miss')h=off<3.95?2.75+noise(seed,2)*1.3:.25+noise(seed,2)*2.2;else z=clamp(z,30.7,37.3);
    // The keeper stands on the line from the ball to the middle of his goal and comes out to a man close in.
    const sx=s.from[0],sz=s.from[1],out=dead?0:sx>101?0:this.scene==='through'?Math.min(clamp((24-Math.hypot(105-sx,34-sz))/9,0,1)*4.6,(105-sx)*.42):clamp((19-Math.hypot(105-sx,34-sz))/11,0,1)*1.9,kx=(this.scene==='penalty'?104.8:104.2)-out,kz=this.scene==='penalty'?34:34+(this.scene==='freeKick'?-Math.sign(sz-34)*.9:clamp((sz-34)*(105-kx)/Math.max(1,105-sx),-2.5,2.5)),px=this.plane=Math.max(sx+.3,kx-.15);this.post=[kx,kz];
    if(this.scene==='freeKick'&&this.kind==='goal')h=1.5+noise(seed,6)*.65;
    const line=(zc,x)=>sz+(zc-sz)/(px-sx)*(x-sx);
    if(this.kind==='goal'){
      // Goals go where he is not, inside the posts.
      const way=z>kz?1:-1,options=[way,-way].map(w=>{let c=kz+w*(1.8+noise(seed,4)*1.1);const g=line(c,105),o=clamp(g,31,37);if(o!==g)c=sz+(o-sz)/(105-sx)*(px-sx);return c}),c=Math.abs(options[0]-kz)>1.6?options[0]:options.reduce((a,b)=>Math.abs(b-kz)>Math.abs(a-kz)?b:a);
      let ex=106.5,ez=line(c,ex);if(Math.abs(ez-34)>3.55){ex=sx+(34+Math.sign(ez-34)*3.55-sz)/(ez-sz)*(ex-sx);ez=line(c,ex)}this.end=V3(Math.max(105.4,ex),h,ez);
    }else if(this.kind==='save')this.end=V3(px,h,kz+clamp(line(z,px)-kz+(noise(seed,5)-.5)*2.6,-2.6,2.6));
    else this.end=V3(108.5,h,z);
    this.release=s.release;this.flight=Math.max(.42,this.end.distanceTo(this.start)/(dead?23:25));this.arrive=this.release+this.flight;
    this.curl=0;this.rise=this.header?.1:.12+this.end.distanceTo(this.start)*.016;
    if(this.scene==='freeKick'){
      // Up over the wall, round it and down again.
      const far=Math.hypot(this.end.x-sx,this.end.z-sz),u=clamp(9.15/far,.1,.7);this.curl=Math.sign(sz-34||1)*(.7+noise(seed,8)*.7);if(far>13)this.rise=clamp((2.65-lerp(.11,this.end.y,u))/Math.sin(Math.PI*u),.3,2.6);
    }
    // The moment the ball reaches the keeper's plane.
    this.meet=this.release+this.flight*clamp((this.plane-this.start.x)/(this.end.x-this.start.x),.1,1);
    const served=this.moves.at(-2);
    if(this.header&&served){served.release=Math.max(served.release,this.release-1.8);served.land=this.release;served.to=[s.from[0],s.from[1]];if(served.source===e.a)served.source=null;served.receiver=null}
    // Whoever stood over the ball played it, also when a restart left him unnamed.
    for(const m of this.moves.slice(0,-1))if(m.source==null){let near=60;for(const t of this.tracks){if(t.side!==this.attack||t.keeper)continue;const q=this.spline(t,m.begin),d=Math.hypot(q[0]-m.from[0],q[1]-m.from[1]);if(d<near&&t.id!==m.receiver){near=d;m.source=t.id}}m.dead=near>1}
    // Only those who have a part in it: who passes, who receives, who shoots, the keeper, the three
    // defenders nearest to the chance and one team-mate in support.
    const part=new Set([this.shooter,this.keeper]);for(const m of this.moves)for(const id of [m.source,m.receiver]){const t=by.get(id);if(t&&(t.side===this.attack||!t.keeper))part.add(t)}
    const near=t=>{const q=this.spline(t,this.release-.4);return Math.hypot(q[0]-this.start.x,q[1]-this.start.z)},rest=this.tracks.filter(t=>!t.keeper&&!part.has(t)).sort((a,b)=>near(a)-near(b));
    const add2=(side,n)=>{for(const t of rest)if(n>0&&t.side===side){part.add(t);n--}};add2(1-this.attack,3-[...part].filter(t=>t.side!==this.attack&&!t.keeper).length);add2(this.attack,1);
    if(dead){
      part.clear();for(const t of [this.shooter,this.keeper])part.add(t);const free=rest.filter(t=>!part.has(t)),from=Math.hypot(105-sx,34-sz);
      if(this.scene==='freeKick'&&from<36){
        // The wall: ten paces off, between the ball and the near post, shoulder to shoulder.
        const wall=free.filter(t=>t.side!==this.attack).slice(0,from<24?4:3),post=[105,34+Math.sign(sz-34||1)*2.5],w=[(post[0]-sx)/Math.hypot(105-sx,post[1]-sz),(post[1]-sz)/Math.hypot(105-sx,post[1]-sz)];
        wall.forEach((t,i)=>{const o=(i-(wall.length-1)/2)*.6;t.wall=[Math.min(103.6,sx+w[0]*9.15)-w[1]*o,sz+w[1]*9.15+w[0]*o];part.add(t)});
      }
      for(const [side,n] of [[this.attack,this.scene==='penalty'?2:1],[1-this.attack,this.scene==='penalty'?2:0]])free.filter(t=>t.side===side&&!part.has(t)).slice(0,n).forEach(t=>part.add(t));
    }
    this.tracks=this.tracks.filter(t=>part.has(t));
    // The film opens on the pass that made the chance.
    this.begin=dead?this.release-3.1:this.scene==='through'?served.release-1.5:Math.max(moves[0].begin,Math.min(this.release-3.6,Math.max(this.release-7.4,(served?.source!==served?.receiver?served?.release:this.release)-1.1)));
    this.rehearse();
    // Directed as live television: the main camera carries the ball in play to its end; a goal cuts to
    // the scorer; a wipe opens the replays, slowed where boot meets ball, first from the same side of
    // the pitch, then from behind the goal.
    this.cuts=[];let f=0;const add=(name,parts,wipe=false)=>{const length=parts.reduce((s,q)=>s+(q[1]-q[0])/q[2],0);this.cuts.push({name,parts,wipe,at:f,length});f+=length};
    const R=this.release,A=this.arrive,goal=this.kind==='goal';
    add('move',[[clip.build===false?R-1.3:this.begin,A+(!goal&&this.shooter.deeds.length?2.3:1.05),1]]);
    if(goal)add('joy',[[A+1.05,A+4.1,1]]);
    if(this.scene==='freeKick')add('back',[[R-1.1,R-.2,.8],[R-.2,R+.12,.35],[R+.12,A+.5,.5]],true);
    else if(this.scene==='through')add('track',[[served.release-.6,served.release+.15,.6],[served.release+.15,R-.25,.8],[R-.25,R+.14,.35],[R+.14,A+.45,.55]],true);
    else add('side',[...(this.scene==='corner'&&this.header?[[R-1.9,R-1,.9]]:[]),[R-1,R-.22,.7],[R-.22,R+.14,.28],[R+.14,A+.45,.55]],true);
    add('goal',[...(this.scene==='corner'?[[R-1.2,R-.4,.8]]:[]),[R-.4,R+.05,.5],[R+.05,A+(goal?.7:.9),.42]]);
    this.direct();
    this.length=f;
  }
  // The main camera's operator: he frames ball and space ahead of it, never jerks, lags a fast ball
  // a little and tightens as the chance comes. Worked out once, twenty-five pictures a second.
  direct(){
    const d=.04,from=this.begin-.6,n=Math.ceil((this.arrive+2.6-from)/d);this.lens=[];let x,z,w,vx=0,vz=0,vw=0;
    for(let i=0;i<=n;i++){
      const time=Math.max(this.begin,from+i*d),b=this.ball(time),c=this.ball(time+.3),near=step(this.release-1.8,this.release-.2,time),shot=step(this.release,this.arrive,time),me=this.at(this.shooter,time),after=step(this.arrive+.3,this.arrive+1,time);
      let gx=b.x+clamp((c.x-b.x)*1.6,-5,5)+lerp(1.5,3.5,near)*(1-shot),gz=lerp(b.z+clamp((c.z-b.z)*1.2,-4,4),34,lerp(.12,.2,near));
      gx=Math.min(gx,103);if(this.kind==='goal'||this.shooter.deeds.length){gx=lerp(gx,me.x,after);gz=lerp(gz,me.z,after)}
      // Metres of pitch across the picture.
      let gw=lerp(lerp(22,17.5,step(62,84,b.x)),13.5,near);const pull=lerp(7,16,shot);
      // Before a dead ball the picture holds taker, wall and goal; at a corner, flag and box.
      const set=(this.scene==='freeKick'||this.scene==='penalty')?1-step(this.release+.05,this.release+.5,time):this.scene==='corner'?1-step(this.moves.at(-2).release+.2,this.moves.at(-2).release+1.1,time):0;
      if(set>0){const corner=this.scene==='corner';gx=lerp(gx,corner?100:lerp(this.start.x,105,.42),set);gz=lerp(gz,corner?lerp(this.moves.at(-2).from[1],34,.5):lerp(this.start.z,34,.5),set);gw=lerp(gw,corner?25:clamp((105-this.start.x)*.7+9,17,30),set)}
      if(x===undefined){x=gx;z=gz;w=gw}
      vx+=((gx-x)*pull-vx*2*Math.sqrt(pull))*d;vz+=((gz-z)*pull-vz*2*Math.sqrt(pull))*d;vw+=((gw-w)*2.2-vw*2*Math.sqrt(2.2))*d;x+=vx*d;z+=vz*d;w+=vw*d;this.lens.push([x,z,w]);
    }
    this.lensFrom=from;
  }
  spline(t,time){
    const k=t.knots;if(time<=k[0][0])return [k[0][1],k[0][2]];if(time>=k.at(-1)[0])return [k.at(-1)[1],k.at(-1)[2]];
    let i=1;while(k[i][0]<time)i++;const a=k[i-1],b=k[i],h=Math.max(.01,b[0]-a[0]),u=(time-a[0])/h;
    const slope=(j,n)=>{const p=k[Math.max(0,j-1)],q=k[Math.min(k.length-1,j+1)];return (q[n]-p[n])/Math.max(.01,q[0]-p[0])};
    return [1,2].map(n=>(2*u**3-3*u*u+1)*a[n]+(u**3-2*u*u+u)*h*slope(i-1,n)+(3*u*u-2*u**3)*b[n]+(u**3-u*u)*h*slope(i,n));
  }
  // Everybody's path, heading and stride every twentieth of a second, worked out together: runs are
  // smooth, nobody walks through anybody and feet keep pace with the ground.
  rehearse(){
    const D=.05,from=this.begin,n=Math.ceil((this.arrive+5-from)/D),strike=this.strikeSpot();
    const dir=[this.end.x-this.start.x,this.end.z-this.start.z],reach=Math.hypot(...dir);dir[0]/=reach;dir[1]/=reach;
    const raw=this.tracks.map(t=>{
      const line=Array.from({length:n+1},(_,i)=>this.spline(t,from+i*D));
      // Smooth over about a third of a second: changes of pace take time.
      return line.map((_,i)=>{let x=0,z=0,sum=0;for(let k=-8;k<=8;k++){const q=line[clamp(i+k,0,n)],w=Math.exp(-k*k/28);x+=q[0]*w;z+=q[1]*w;sum+=w}return [x/sum,z/sum]});
    });
    this.stage(raw,from,D,n);this.plan(raw,from,D,n,dir);
    const goal=this.kind==='goal',side=this.start.z<34?-1:1,runs=[...this.tracks.keys()].filter(i=>this.tracks[i].side===this.attack&&!this.tracks[i].keeper&&this.tracks[i]!==this.shooter);
    // The scorer runs towards the corner; the five nearest go to him, the rest follow at a jog.
    const party=[Math.min(98.5,strike[0]+1.5),clamp(strike[1]+side*6,3,65)],late=Math.min(n,Math.round((this.arrive-from)/D));
    runs.sort((a,b)=>Math.hypot(raw[a][late][0]-party[0],raw[a][late][1]-party[1])-Math.hypot(raw[b][late][0]-party[0],raw[b][late][1]-party[1]));
    const place=this.tracks.map(()=>null);runs.forEach((k,j)=>{const a=j*2.4+.6,d=j<5?1.6+.25*(j%2):4+j*.8;place[k]=[party[0]-Math.abs(Math.cos(a))*d,party[1]+Math.sin(a)*d]});
    const now=this.tracks.map(()=>null);for(const t of this.tracks)t.path=[];if(goal)this.shooter.leaps=[this.arrive+2.35,this.arrive+3.45];
    for(let i=0;i<=n;i++){
      const time=from+i*D,after=time-this.arrive;
      this.tracks.forEach((t,k)=>{
        t.push??=[0,0];let p=[...raw[k][i]];const last=now[k],old=last&&{...last,x:last.x-t.push[0],z:last.z-t.push[1]};
        if(t===this.shooter){
          if(this.header){
            // Three quick steps under the ball, through it and on.
            const u=time-this.release,k0=step(-2.4,-.95,u),in_=v=>v>-.55?v*1.3:-.715+(v+.55)*(1.3+2.6*Math.min(1,(-.55-v)/.5));
            const way=u<0?[strike[0]+dir[0]*in_(u),strike[1]+dir[1]*in_(u)]:[strike[0]+dir[0]*(u<.6?u*1.1*(1-u*.8):.35),strike[1]+dir[1]*(u<.6?u*1.1*(1-u*.8):.35)];
            p=u<.02?[lerp(p[0],way[0],k0),lerp(p[1],way[1],k0)]:way;
          }
          if(goal&&after>.1){const v=after<1.5?Math.min(4.5,old.pace+4.5*D):Math.max(0,4.5-(after-1.5)*7.5),l=Math.hypot(party[0]-old.x,party[1]-old.z)||1,s=Math.min(1,v*D/l);p=[old.x+(party[0]-old.x)*s,old.z+(party[1]-old.z)*s]}
        }else if(t===this.keeper){
          // He narrows the angle: on the line from the ball to the middle of the goal.
          const q=step(this.release-1.8,this.release-.25,time);p=[lerp(p[0],this.post[0],q),lerp(p[1],this.post[1],q)];
        }else if(goal&&after>.35&&old){
          const to=place[k]??[old.x-3,old.z+(34-old.z)*.02],dx=to[0]-old.x,dz=to[1]-old.z,d=Math.hypot(dx,dz),top=place[k]?(d>3?5:d*1.6):1.15,v=Math.min(top,old.pace+(place[k]?4:1.2)*D,Math.max(0,d*3));
          const s=Math.max(v,old.pace-5*D);p=d>.15?[old.x+dx/d*s*D,old.z+dz/d*s*D]:[old.x,old.z];
        }else if(after>.35&&old){const s=Math.max(.6,old.pace-3*D),l=Math.hypot(old.vx,old.vz)||1;p=[old.x+old.vx/l*s*D,old.z+old.vz/l*s*D]}
        // In the middle of a tackle or a fall the captured body decides where he goes.
        const d=t.deeds.find(d=>i>=d.at&&i<d.end);
        if(d){d.i0??=i;d.base??=old?[last.x,last.z]:d.place??p;d.turn??=d.heading??(old&&old.pace>.5?Math.atan2(old.vx,old.vz):old?.heading??0);const c=this.lib.list[this.lib.clipOf[Math.floor(d.frame)]],f=d.frame+(d.i0-d.at)*D*this.lib.fps*d.rate,g=this.lib.gone(f,(i-d.i0)*D*this.lib.fps*d.rate,c),x=g[0]*(d.mirror?-1:1),s=Math.sin(d.turn),e=Math.cos(d.turn);p=[d.base[0]+x*e+g[1]*s,d.base[1]-x*s+g[1]*e];t.push=[0,0];t.doing=d.turn+g[2]*(d.mirror?-1:1);t.done=[p[0]-raw[k][i][0],p[1]-raw[k][i][1]]}
        else{t.doing=null;if(t.done&&!(goal&&after>.35)&&after<=.35)p=[p[0]+t.done[0],p[1]+t.done[1]]}
        t.next=p;
      });
      // Shoulders need room.
      this.tracks.forEach((a,k)=>{for(let m=0;m<k;m++){const b=this.tracks[m];// A man on the ground takes up more of it, mostly in front of his hips.
        const spot=t=>{const o=t.doing!=null&&t.deeds.some(d=>d.ground)?.45:0;return [t.next[0]+t.push[0]+Math.sin(t.doing??0)*o,t.next[1]+t.push[1]+Math.cos(t.doing??0)*o,o]},A=spot(a),B=spot(b),room=.95+Math.max(A[2],B[2])*1.1;const dx=A[0]-B[0],dz=A[1]-B[1],d=Math.hypot(dx,dz)||.01;if(d>room)continue;
        const held=t=>t.doing!=null||(t===this.shooter||t===this.keeper)&&time>this.release-1.2,share=held(a)?0:held(b)?1:.5,f=(room-d)*.35;a.push[0]+=dx/d*f*share;a.push[1]+=dz/d*f*share;b.push[0]-=dx/d*f*(1-share);b.push[1]-=dz/d*f*(1-share)}});
      const ball=this.ball(time,true);
      this.tracks.forEach((t,k)=>{
        const free=t.strikes.some(s=>time>s.at-1.3&&time<s.at+.4)?.8:.985;t.push[0]*=free;t.push[1]*=free;
        const old=now[k];
        // After the ball has gone in, legs still need time to change pace and direction.
        if(t.doing==null&&goal&&after>.05&&old&&t!==this.keeper&&!t.strikes.some(s=>time<s.at+.45)){const f=[(t.next[0]+t.push[0]-old.x)/D-old.vx,(t.next[1]+t.push[1]-old.z)/D-old.vz],l=Math.hypot(...f),m=7*D;if(l>m){t.next=[old.x+(old.vx+f[0]/l*m)*D-t.push[0],old.z+(old.vz+f[1]/l*m)*D-t.push[1]]}}
        const x=t.next[0]+t.push[0],z=t.next[1]+t.push[1],vx=old?(x-old.x)/D:0,vz=old?(z-old.z)/D:0;
        const q=old?{x,z,vx:lerp(old.vx,vx,.4),vz:lerp(old.vz,vz,.4)}:{x,z,vx,vz};q.pace=Math.hypot(q.vx,q.vz);q.ax=old?lerp(old.ax,clamp((q.vx-old.vx)/D,-9,9),.25):0;q.az=old?lerp(old.az,clamp((q.vz-old.vz)/D,-9,9),.25):0;
        let want;const toBall=Math.atan2(ball.x-x,ball.z-z),along=Math.atan2(q.vx,q.vz);
        const hit=t.strikes.find(s=>time>s.at+s.way[0].u-.3&&time<s.at+s.way.at(-1).u);
        if(t.doing!=null)want=t.doing;
        else if(hit)want=hit.way[clamp(Math.round((time-hit.at-hit.way[0].u)/D),0,hit.way.length-1)].h;
        else if(this.header&&t===this.shooter&&time>this.release-.9&&time<this.arrive+.1)want=Math.atan2(dir[0],dir[1]);
        else if(t===this.keeper&&time>this.release-1.4)want=Math.atan2(this.start.x-x,this.start.z-z);
        else if(goal&&after>1.45&&t===this.shooter)want=Math.PI*1.04;
        else if(goal&&after>.35&&place[k]&&q.pace<1){const c=now[this.tracks.indexOf(this.shooter)];want=Math.atan2(c.x-x,c.z-z)}
        // A defender near the ball stays goal-side and half-turned towards it, on his toes, and gives ground.
        else if(t.side!==this.attack&&!t.keeper&&!t.wall&&q.pace<4&&Math.hypot(ball.x-x,ball.z-z)<11)want=toBall+(z<ball.z?1:-1)*.5;
        // Short adjustments are made facing the play; longer runs facing the way.
        else want=q.pace>1.5||after>.5&&q.pace>.4?along:toBall;
        const turn=old?((want-old.heading+Math.PI*5)%(Math.PI*2))-Math.PI:0;q.spin=old?lerp(old.spin,clamp(turn*7,-6.5,6.5),.35):0;q.heading=old?old.heading+q.spin*D:want;
        // The captured run-up brings its own turn of the body.
        if(hit&&old){const k=step(hit.way[0].u-.3,hit.way[0].u+.1,time-hit.at);q.heading=old.heading+lerp(q.spin*D,wrap(want-old.heading),k)}
        if(t.doing!=null&&old)q.heading=old.heading+wrap(t.doing-old.heading)*.5;
        // Defenders near the ball and the keeper wait low, on bent knees.
        const d=Math.hypot(ball.x-x,ball.z-z);q.low=t===this.keeper?(after>.6?0:time>this.release-2.2?.75:.82):t.side!==this.attack&&!t.wall&&!t.contest&&d<5.5&&q.pace<3.5&&after<.2?.79:0;
        const sin=Math.sin(q.heading),cos=Math.cos(q.heading);q.ahead=q.vx*sin+q.vz*cos;q.across=q.vx*cos-q.vz*sin;
        q.speed=q.pace;
        now[k]=q;t.path.push(q);
      });
    }
    for(const t of this.tracks)for(const s of t.strikes){const q=this.at(t,s.at),c=Math.cos(s.root),e=Math.sin(s.root);s.ball=s.spot?.clone()??V3(q.x+s.bx*c+s.bz*e,.11,q.z-s.bx*e+s.bz*c)}
    this.act();
  }
  // Every strike of the ball in the clip, and the run-up that carries the body to it.
  // Who stands and runs where in those moments.
  stage(raw,from,D,n){
    const S=this.scene,sx=this.start.x,sz=this.start.z,line=t=>raw[this.tracks.indexOf(t)],on=time=>clamp(Math.round((time-from)/D),0,n);
    const ten=q=>{const x=q[0]-sx,z=q[1]-sz,d=Math.hypot(x,z)||1;return d<9.6?[sx+x/d*9.6,sz+z/d*9.6]:q};
    if(S==='freeKick')for(const t of this.tracks){if(t===this.shooter||t===this.keeper)continue;const l=line(t);if(t.wall)for(let i=0;i<=n;i++)l[i]=[...t.wall];else if(t.side!==this.attack)for(let i=0;i<=n;i++)l[i]=ten(l[i]);else{const o=[sx-1.6,sz-Math.sign(sz-34||1)*3.4];for(let i=0;i<=n;i++)l[i]=[...o]}}
    if(S==='penalty'){let j=0;for(const t of this.tracks){if(t===this.shooter||t===this.keeper)continue;const l=line(t),o=[87.3-(j%2)*.8,34+[-6.5,-4.6,4.8,6.6][j%4]],go=on(this.release);for(let i=0;i<=n;i++)l[i]=[o[0]+Math.max(0,i-go)*D*2.4,o[1]];j++}}
    if(S==='through'){
      const pass=this.moves.at(-2),run=line(this.shooter),w=this.run,hit=on(this.release),land=on(pass.land),off=on(pass.release);
      // The runner: jogging on the shoulder of the last man, then away as the pass is hit.
      run[hit]=[sx,sz];for(let i=hit-1;i>=0;i--){const v=i>=land?lerp(5.6,4.4,(i-land)/Math.max(1,hit-land)):i>=off+4?6.4:lerp(1.6,6.4,step(off-14,off+4,i));run[i]=[run[i+1][0]-w[0]*v*D,run[i+1][1]-w[1]*v*D]}
      // The last two defenders hold the line on either side of the pass; it goes between them and they chase.
      const gap=run[off],back=this.tracks.filter(t=>t.side!==this.attack&&!t.keeper).sort((a,b)=>Math.hypot(line(a)[off][0]-gap[0],line(a)[off][1]-gap[1])-Math.hypot(line(b)[off][0]-gap[0],line(b)[off][1]-gap[1])).slice(0,2);
      const lane=pass.from[1]+(pass.to[1]-pass.from[1])*clamp((gap[0]+.8-pass.from[0])/(pass.to[0]-pass.from[0]),0,1);back.sort((a,b)=>line(a)[off][1]-line(b)[off][1]);
      back.forEach((t,j)=>{const l=line(t),o=j?1:-1;let x=gap[0]+.7,z=lane+o*(2.9+j*.5),vx=0,vz=0;for(let i=off;i>=0;i--)l[i]=[x-(off-i)*D*.5,z+o*(off-i)*D*.25];for(let i=off+1;i<=n;i++){const me=run[Math.min(i,hit)],late=i-off<7?0:1,gx=me[0]+(j?-1.4:-.6)-x,gz=me[1]+o*1.25-z,d=Math.hypot(gx,gz)||1,v=late*Math.min(6.3,d*2.2),ax=gx/d*v-vx,az=gz/d*v-vz,a=Math.hypot(ax,az)||1,m=Math.min(1,6*D/a);vx+=ax*m;vz+=az*m;x+=vx*D;z+=vz*D;l[i]=[x,z]}t.chase=true});
      const free=[...run],r=8;for(let i=0;i<=n;i++){if(Math.abs(i-hit)<9)continue;let x=0,z=0;for(let k=-r;k<=r;k++){const q=free[clamp(i+k,0,n)];x+=q[0]/(2*r+1);z+=q[1]/(2*r+1)}if(i<hit)run[i]=[x,z]}
    }
  }
  plan(raw,from,D,n,dir){
    for(const t of this.tracks){t.strikes=[];t.taps=[];t.deeds=[]}
    const pace=(line,i)=>{const a=line[clamp(i-3,0,n)],b=line[clamp(i+3,0,n)];return [(b[0]-a[0])/(6*D),(b[1]-a[1])/(6*D)]};
    this.moves.forEach((m,j)=>{
      const shot=j===this.moves.length-1,t=shot?this.shooter:this.by.get(m.source);
      if(!t||t.keeper||shot&&this.header||!shot&&(m.source===m.receiver||m.release<from-.2))return;
      const line=raw[this.tracks.indexOf(t)],at=shot?this.release:m.release,to=shot?[this.end.x,this.end.z]:m.to,fixed=shot||m.dead,own=shot?[this.start.x,this.start.z]:m.dead?m.from:line[clamp(Math.round((at-from)/D),0,n)];
      const heading=shot?Math.atan2(dir[0],dir[1]):Math.atan2(to[0]-own[0],to[1]-own[1]),far=Math.hypot(to[0]-own[0],to[1]-own[1]),name=shot||far>(m.dead?13:26)?'drive':'pass';
      // He comes at an angle, from the side his run brings him; that also decides the foot.
      const v=pace(line,Math.round((at-.8-from)/D)),speed=Math.hypot(...v),bend=speed>1?wrap(Math.atan2(v[0],v[1])-heading):0,foot=bend>.3&&bend<2.4?-1:1;
      // A captured kick, turned so that its ball goes to the target; the run-up and the steps after it are the real ones.
      const L=this.lib,kinds=name==='drive'?[2,3,4,5]:[0,1],[,contact,bx,bz,angle]=L.kicks[kinds[Math.floor(noise(this.release*13+j,t.number)*kinds.length)]],rate=name==='drive'?1.12:.98,c0=L.list[L.clipOf[Math.floor(contact)]],still=shot&&(this.scene==='freeKick'||this.scene==='penalty'),ahead=still||m.dead?.72:.45,out=still||m.dead?.6:name==='drive'?.4:.3;
      const root=heading-angle*foot,s={at,heading,foot,name,shot,spot:shot?this.start.clone():m.dead?V3(m.from[0],.11,m.from[1]):null,root,bx:bx*foot,bz,contact,rate,way:[]};t.strikes.push(s);
      const K=Math.round(ahead/D),A=Math.round(out/D),c=Math.cos(root),e=Math.sin(root),point=[0,0];
      // The captured men strolled up to the ball; in play he comes at a run and only checks for the last stride.
      const more=still||m.dead?0:name==='drive'?1.9:1.1,swift=Math.min(more,Math.max(.6,speed)),run=u=>u<0?-swift*u*u/ahead*.62:swift*.45*u;
      for(let i=-K;i<=A;i++){const g=L.gone(contact,i*D*L.fps*rate,c0),x=g[0]*foot,q=run(i*D);s.way.push({u:i*D,x:x*c+g[1]*e+Math.sin(heading)*q,z:-x*e+g[1]*c+Math.cos(heading)*q,h:root+g[2]*foot})}
      const way=s.way.map(w=>[w.x,w.z]);
      if(fixed){point[0]=s.spot.x-(s.bx*c+bz*e);point[1]=s.spot.z-(-s.bx*e+bz*c)}else{point[0]=own[0];point[1]=own[1]}
      const hit=Math.round((at-from)/D),old=line.map(q=>[...q]),at0=i=>[point[0]+way[i-hit+K][0],point[1]+way[i-hit+K][1]];
      // Earlier movement shifts gradually, so nobody has to turn back to find his run-up.
      const a=clamp(hit-K,0,n),z=clamp(hit+A,0,n);
      // Nobody shoots from a standstill: more than a second before, he is already on his way.
      if(shot&&!still&&a>4&&this.scene!=='through'){const p=at0(a),q=at0(Math.min(n,a+2)),w=[(q[0]-p[0])/2,(q[1]-p[1])/2],r=[...p],keep=old.map(o=>[...o]);for(let i=a-1;i>=0;i--){const k=step(1.7/D,.6/D,a-i),dx=keep[i+1][0]-keep[i][0],dz=keep[i+1][1]-keep[i][1];r[0]-=lerp(dx,w[0]*.95,k);r[1]-=lerp(dz,w[1]*.95,k);old[i]=[...r]}old[a]=[...p]}
      const lead=[at0(a)[0]-old[a][0],at0(a)[1]-old[a][1]],tail=[at0(z)[0]-old[z][0],at0(z)[1]-old[z][1]],back=Math.round(2.4/D);
      const g0=at0(a),g1=at0(Math.min(n,a+2)),v0=Math.hypot(g1[0]-g0[0],g1[1]-g0[1])/(2*D)||1;
      for(let i=0;i<=n;i++){
        // A dead ball: he waits a few paces back, then sets off.
        if(still&&i<a){const q=(a-i)*D,d=v0*(q<1.1?q:1.1+.35*(1-Math.exp(-(q-1.1)*3)));line[i]=[g0[0]-(g1[0]-g0[0])/(2*D)/v0*d,g0[1]-(g1[1]-g0[1])/(2*D)/v0*d]}
        else if(i<a){const w=m.dead?1:step(Math.min(0,a-back),a,i);line[i]=[old[i][0]+lead[0]*w,old[i][1]+lead[1]*w]}
        else if(i<=z)line[i]=at0(i);
        else{const w=fixed?1:1-step(z,z+back,i);line[i]=[old[i][0]+tail[0]*w,old[i][1]+tail[1]*w]}
      }
      // The joins are eased over a few tenths.
      const done=line.map(q=>[...q]);for(const q of [a,z])for(let i=Math.max(0,q-9);i<=Math.min(n,q+9);i++){const m=Math.min(i-hit>0?8:Math.max(4,K-2),K);if(Math.abs(i-hit)<=m)continue;let x=0,y=0,sum=0;const r=Math.min(6,Math.abs(i-hit)-m);for(let k=-r;k<=r;k++){const g=done[clamp(i+k,0,n)];x+=g[0];y+=g[1];sum++}line[i]=[x/sum,y/sum]}
    });
    // A header is met at the end of a run towards the ball's fall, not by a last-moment dash.
    if(this.header){const line=raw[this.tracks.indexOf(this.shooter)],e=clamp(Math.round((this.release-from)/D),0,n),s=this.strikeSpot(),g=[s[0]-line[e][0],s[1]-line[e][1]];for(let i=0;i<=n;i++){const w=step(0,e,i);line[i]=[line[i][0]+g[0]*w,line[i][1]+g[1]*w]}}
    // Defending: the nearest man closes the ball down goal-side, checks at two metres and shows the
    // shooter one way; the next one covers behind his shoulder.
    const own=raw[this.tracks.indexOf(this.shooter)],end=clamp(Math.round((this.release-from)/D),0,n),gone=q=>Math.hypot(q[0]-own[end][0],q[1]-own[end][1]);
    if(!this.scene||this.scene==='corner')this.tracks.map((t,k)=>[t,k]).filter(([t])=>t.side!==this.attack&&!t.keeper).sort((a,b)=>gone(raw[a[1]][end])-gone(raw[b[1]][end])).slice(0,2).forEach(([t,k],j)=>{
      const line=raw[k];if(gone(line[end])>(j?14:11))return;if(this.header&&!j)t.contest=true;
      const lateral=line[end][1]<own[end][1]?-1:1,want=i=>{const o=own[Math.min(i,end)],x=104-o[0],z=34-o[1],l=Math.hypot(x,z)||1,d=this.header?(j?2.4:.35):j?5:2.1,s=(this.header?(j?1.8:.95):j?2.4:1)*lateral;return [o[0]+x/l*d-z/l*s*Math.sign(x||1),o[1]+z/l*d+x/l*s]};
      const shift=line.map((q,i)=>{if(i>end)return null;const w=step(end-Math.round(3/D),end-Math.round((j?.6:1)/D),i)*(j?.55:.85),g=want(i);return [(g[0]-q[0])*w,(g[1]-q[1])*w]});
      for(let i=end+1;i<=n;i++){const w=1-step(end,end+44,i);shift[i]=[shift[end][0]*w,shift[end][1]*w]}
      for(let i=0;i<=n;i++){let x=0,y=0;for(let q=-5;q<=5;q++){const g=shift[clamp(i+q,0,n)];x+=g[0]/11;y+=g[1]/11}line[i]=[line[i][0]+x,line[i][1]+y]}
    });
    this.duels(raw,from,D,n,dir);
    // Nobody outruns a sprinter: where a run would be too fast he sets off from nearer.
    for(const line of raw)for(let i=n-1;i>=0;i--){const x=line[i][0]-line[i+1][0],y=line[i][1]-line[i+1][1],d=Math.hypot(x,y),top=7.4*D;if(d>top)line[i]=[line[i+1][0]+x/d*top,line[i+1][1]+y/d*top]}
  }
  // Man against man: a sliding tackle at the shooter's feet, a fall over it, a shirt held at a corner.
  duels(raw,from,D,n,dir){
    const L=this.lib,on=time=>clamp(Math.round((time-from)/D),0,n),line=t=>raw[this.tracks.indexOf(t)],sx=this.start.x,sz=this.start.z,seed=this.release*31+this.shooter.number;
    const add=(t,name,time,length,more={})=>t.deeds.push({at:Math.round((time-from)/D),end:Math.round((time+length)/D-from/D),frame:L.moves[name][0]+(more.skip??0)*L.fps,rate:1,mirror:false,...more});
    // Brings a man to a place by a certain time without a jump.
    const lead=(t,i,place,within)=>{const l=line(t),d=[place[0]-l[i][0],place[1]-l[i][1]];for(let k=0;k<=n;k++){const w=k<i?step(i-within/D,i,k):1;l[k]=[l[k][0]+d[0]*w,l[k][1]+d[1]*w]}};
    if(!this.header&&(this.scene===null||this.scene==='through')&&sx<99.5&&noise(seed,11)<.7){
      const i=on(this.release-.25),men=this.tracks.filter(t=>t.side!==this.attack&&!t.keeper).sort((a,b)=>Math.hypot(line(a)[i][0]-sx,line(a)[i][1]-sz)-Math.hypot(line(b)[i][0]-sx,line(b)[i][1]-sz)),t=men[this.scene==='through'?1:0];
      if(t&&i>20){
        // He goes to ground from the side and gets there a moment late.
        const trip=this.kind!=='goal'&&noise(seed,12)<.65,q=line(t)[i],side=Math.sign((q[0]-sx)*-dir[1]+(q[1]-sz)*dir[0])||1,ahead=trip?1.25:1.9,a=this.scene==='through'?.62:1.25,to=[sx+dir[0]*ahead,sz+dir[1]*ahead];
        const way=[dir[0]*Math.cos(a)+dir[1]*side*Math.sin(a),dir[1]*Math.cos(a)-dir[0]*side*Math.sin(a)],place=[to[0]-way[0]*3.9,to[1]-way[1]*3.9];
        if(Math.hypot(place[0]-q[0],place[1]-q[1])<7){lead(t,i,place,2.6);add(t,'slide',this.release-.25,2.1,{heading:Math.atan2(way[0],way[1]),mirror:side<0,ground:1.35});t.slides=true;
          if(trip)add(this.shooter,'128_11',this.release+.42,2.75,{ground:1.7,mirror:side>0})}
      }
    }
    if(this.scene==='corner'){
      // Before the ball comes in, a marker has hold of a shirt.
      const pass=this.moves.at(-2),a=this.tracks.find(t=>t.side===this.attack&&!t.keeper&&t!==this.shooter&&t.id!==pass.source),b=this.tracks.filter(t=>t.side!==this.attack&&!t.keeper&&!t.contest).sort((p,q)=>a?Math.hypot(line(p)[0][0]-line(a)[0][0],line(p)[0][1]-line(a)[0][1])-Math.hypot(line(q)[0][0]-line(a)[0][0],line(q)[0][1]-line(a)[0][1]):0)[0];
      if(a&&b){
        const until=clamp(this.release-from-.75,1,3.1),z=pass.from[1]<34?1:-1,h=z>0?2.2:.95,spot=[clamp(sx-3.2,92,98),clamp(sz+z*3.4,27,41)],[x,y,turn]=L.pair,s=Math.sin(h),c=Math.cos(h),skip=3.15-until;
        for(const [t,p,g,name] of [[b,spot,h,'18_05'],[a,[spot[0]+x*c+y*s,spot[1]-x*s+y*c],h+turn,'19_05']]){const l=line(t),d=[p[0]-l[0][0],p[1]-l[0][1]];for(let k=0;k<=n;k++)l[k]=[l[k][0]+d[0],l[k][1]+d[1]];add(t,name,from,until,{heading:g,skip:0,place:p,rate:3.15/until>1.25?1.25:3.15/until});t.holds=true}
      }
    }
  }
  // The ball is only ever moved by a boot: it rolls from touch to touch, quick at first and slowing,
  // and each touch falls on the beat where the right leg swings through.
  touches(){
    const waits=this.scene==='freeKick'||this.scene==='penalty';
    const D=.05,legs=this.legs=[],toe=(t,time)=>{const p=this.at(t,time),s=Math.sin(p.heading),c=Math.cos(p.heading),f=this.feet(t,time),k=f[1][2]>f[0][2]-.12?1:0,d=Math.max(.3,f[k][2]+.24);toe.foot=k?1:-1;return V3(p.x+s*d+c*f[k][0],.11,p.z+c*d-s*f[k][0])};
    let ball=null,from=this.begin;if(waits){legs.push({t0:from,t1:this.release,a:this.start,b:this.start});return}
    const carry=(id,end,goal,clear=.3)=>{
      const t=this.by.get(id);if(!t||end<=from)return;ball??=toe(t,from);let last=from;
      // The ball is played on the stride: whenever the better foot swings through in front of the body.
      const beats=[];for(let i=Math.ceil((from-this.begin)/D)+1;this.begin+i*D<end-clear;i++){const time=this.begin+i*D,a=this.feet(t,time-D),b=this.feet(t,time);if(time-last>.42&&a[1][2]<.12&&b[1][2]>=.12&&t.path[i]?.speed>.5){last=time+.04;beats.push(last)}}
      // The first touch waits for a boot too, unless he is standing on the ball already.
      let now=from;const stops=[...beats,end];
      for(const at of stops){const to=at===end&&goal?goal:toe(t,at);if(ball.distanceTo(to)<.22&&!(at===end&&goal)){legs.push({t0:now,t1:at,a:ball,b:ball});now=at;continue}legs.push({t0:now,t1:at,a:ball,b:to});ball=to;now=at;if(!(at===end&&goal))t.taps.push({at,ball:to.clone(),foot:toe.foot})}
      from=end;
    };
    this.moves.forEach((m,i)=>{
      const shot=i===this.moves.length-1,next=this.moves[i+1];
      if(shot){carry(this.shooter.id,this.release,this.start.clone(),this.header?.3:.75);return}
      if(m.source===m.receiver){if(m.source)carry(m.source,next.begin);return}
      const s0=this.by.get(m.source)?.strikes.find(q=>q.at===m.release&&q.spot);if(s0){ball=s0.ball.clone();legs.push({t0:from,t1:m.release,a:ball,b:ball})}
      else if(m.source){const s=this.by.get(m.source)?.strikes.find(q=>q.at===m.release);carry(m.source,m.release,s?.ball,.55)}
      const b=this.by.get(m.receiver),high=this.header&&i===this.moves.length-2,to=high?this.start.clone():b?toe(b,m.land):V3(m.to[0],.11,m.to[1]);
      const a=ball??V3(m.from[0],.11,m.from[1]),end=Math.max(m.land,m.release+.2);
      legs.push({t0:Math.max(from,m.release),t1:end,a,b:to,air:high?Math.max(2.6,a.distanceTo(to)*.16):Math.max(0,a.distanceTo(to)-13)*.17});ball=to;from=end;
      if(b&&!high&&!b.keeper)b.taps.push({at:end,ball:to.clone(),foot:toe.foot,soft:true});
      if(b&&!high)carry(b.id,next.begin);
    });
  }
  // Left and right foot at a moment, from the body: across, up, ahead.
  feet(t,time){const u=clamp((time-this.begin)/.05,0,t.track.length-1),k=t.track[Math.floor(u)],f=Math.floor(this.lib.within(k.frame+(u%1)*t.track.step,k)),m=k.mirror?-1:1;return (k.mirror?[1,0]:[0,1]).map(i=>{const p=this.lib.foot(f,i);return [p[0]*m,p[1],p[2]]})}
  // Gives everybody captured moves along his way: kicks, a jump to head the ball, and the running between.
  act(){
    const D=.05,L=this.lib,on=time=>Math.round((time-this.begin)/D);
    for(const t of this.tracks){
      const acts=t.strikes.map(s=>{const at=on(s.at+s.way[0].u);return {at:Math.max(0,at),end:on(s.at+s.way.at(-1).u),frame:s.contact+(Math.max(0,at)*D+this.begin-s.at)*L.fps*s.rate,rate:s.rate,mirror:s.foot<0,blend:5}});
      for(const d of t.deeds)acts.push({at:Math.max(0,d.at),end:d.end,frame:d.frame+(Math.max(0,d.at)-d.at)*D*L.fps*d.rate,rate:d.rate,mirror:d.mirror,blend:d.at>0?5:0});
      const jump=(name,peak,before,after,rate=1)=>acts.push({at:on(peak-before),end:on(peak+after),frame:L.apex[name]-before*L.fps*rate,rate,mirror:false,blend:5});
      if(t===this.shooter&&this.header)jump('124_06',this.release,1,.62);
      // His marker goes up with him; a wall jumps together.
      if(t.contest)jump('16_03',this.release+.12,.6,.6);if(t.wall)jump('16_03',this.release+.38+noise(t.number,4)*.06,.52,.55);
      // Two leaps of joy, fists up.
      for(const at of t.leaps??[])jump('13_39',at,.5,.55,1.1);
      t.track=L.follow(t.path,D,acts.sort((a,b)=>a.at-b.at));
    }
    this.touches();this.guard();
  }
  // The keeper's save: a step for a ball near him, a fall for a low one, a leap off the near foot for the rest.
  guard(){
    const p=this.at(this.keeper,this.meet),r=this.end.clone().lerp(this.start,0),m=this.way(this.meet)
    const reach=m.z-p.z,far=Math.abs(reach),side=Math.sign(reach)||1,saves=this.kind==='save',high=step(.35,1.05,m.y);
    // A shot that beats him is a hand's breadth or more away from his gloves.
    const goal=saves?far:far<.9?far*.6:clamp(far-.4,1.1,3),wide=this.kind==='miss'&&(Math.abs(this.end.z-34)>5.4||this.end.y>3.4);
    const near=goal<1.05,phase=near?.24:goal<1.7?lerp(.3,.45,(goal-1.05)/.65):lerp(.45,.7,clamp((goal-1.7)/.9,0,1));
    const start=saves?Math.max(this.meet-phase/1.05,this.release-.04):Math.max(this.release+(this.kind==='miss'?.2:.16),this.meet-phase/1.08+.06),rate=saves?clamp(phase/(this.meet-start),.8,1.7):clamp(phase/Math.max(.1,this.meet+.08-start),1.08,1.6);
    // How far hands are from the hips' starting place at that phase of the prepared fall.
    const body=near?.75:lerp(.95,1.08,clamp((goal-1.05)/1.2,0,1)),hips=near?.35:lerp(lerp(.5,.95,clamp((goal-1.05)/.65,0,1)),lerp(1.45,1.78,high),clamp((goal-1.7)/.9,0,1));
    this.save={start,rate,phase,side,high,near,wide,target:m,size:clamp((goal-body)/hips,.12,1.3),saves};
  }
  strikeSpot(){
    // Where he stands so that boot or forehead meets the ball (contact point of the prepared move).
    const a=Math.atan2(this.end.x-this.start.x,this.end.z-this.start.z),[ox,oz]=this.header?[0,.16]:[-.19,.56];
    return [this.start.x-(ox*Math.cos(a)+oz*Math.sin(a)),this.start.z-(-ox*Math.sin(a)+oz*Math.cos(a))];
  }
  at(t,time){const i=clamp((time-this.begin)/.05,0,t.path.length-1.001),a=t.path[Math.floor(i)],b=t.path[Math.floor(i)+1],k=i%1;return {ax:lerp(a.ax,b.ax,k),az:lerp(a.az,b.az,k),x:lerp(a.x,b.x,k),z:lerp(a.z,b.z,k),speed:lerp(a.speed,b.speed,k),heading:lerp(a.heading,b.heading,k)}}
  // The shot's way through the air.
  way(time){const u=clamp((time-this.release)/this.flight,0,1),p=this.start.clone().lerp(this.end,u),x=this.end.x-this.start.x,z=this.end.z-this.start.z,l=Math.hypot(x,z)||1,b=Math.sin(Math.PI*u);p.y+=b*this.rise;p.x-=z/l*b*this.curl*Math.sign(x||1);p.z+=x/l*b*this.curl;return p}
  ball(time,rough=false){
    if(time>=this.release){
      const u=(time-this.release)/this.flight,p=this.way(time);
      if(this.kind==='save'&&time>this.meet){const s=time-this.meet,m=this.way(this.meet),side=Math.sign(this.end.z-34)||1;return V3(m.x-s*2.4,Math.max(.11,m.y+1.7*s-4.9*s*s),m.z+side*s*6)}
      if(u>1){const s=time-this.arrive;if(this.kind==='goal'){p.y=Math.max(.11,this.end.y-3.4*s*s);p.x-=Math.min(.55,s*.8)}else{p.x+=s*13;p.y=Math.max(.11,this.end.y+.6*s-4.9*s*s)}}
      return p;
    }
    if(!rough&&this.legs){const l=this.legs.findLast(q=>time>=q.t0)??this.legs[0],u=clamp((time-l.t0)/Math.max(.01,l.t1-l.t0),0,1),k=l.air===undefined?1-(1-u)**1.7:u,p=l.a.clone().lerp(l.b,k);p.y+=4*u*(1-u)*(l.air??0);return p}
    const m=this.moves.findLast(q=>time>=q.begin)??this.moves[0];
    const foot=id=>{const t=this.by.get(id);if(!t)return null;const p=this.spline(t,time);return V3(p[0],.11,p[1])};
    const spot=q=>V3(q[0],.11,q[1]);
    if(m===this.moves.at(-1)&&time>this.release-.9){const k=ease((time-this.release+.9)/.9),p=(foot(this.shooter.id)??this.start.clone()).lerp(this.start,k);if(this.header){const u=(time-this.release+.9)/.9;p.y=lerp(3.8,2.27,u)+Math.sin(u*Math.PI)*.5;p.x-=(1-u)*5;p.z+=(this.start.z<34?-1:1)*(1-u)*6}return p}
    if(time<m.release)return foot(m.source)??spot(m.from);
    if(time>m.land)return foot(m.receiver)??spot(m.to);
    const u=(time-m.release)/Math.max(.05,m.land-m.release),a=spot(m.from),b=spot(m.to),p=a.clone().lerp(b,u);
    p.y+=4*u*(1-u)*Math.max(0,a.distanceTo(b)-13)*.17;return p;
  }
  cut(f){return this.cuts.findLast(c=>f>=c.at)??this.cuts[0]}
  time(f){const c=this.cut(f);let s=f-c.at;for(const [a,b,v] of c.parts){const l=(b-a)/v;if(s<=l)return a+s*v;s-=l}return c.parts.at(-1)[1]}
}

const fall={},leap={},rise={},spin=new T.Quaternion();

export class MatchFilm{
  constructor(target,{width,height,ratio=1,quality=1,assets='./'}){
    this.assets=assets;this.quality=quality;
    const r=this.renderer=new T.WebGLRenderer({canvas:target,antialias:false,powerPreference:'high-performance'});
    r.setPixelRatio(ratio);r.setSize(width,height,false);r.shadowMap.enabled=true;r.shadowMap.type=T.PCFShadowMap;
    r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.12;
    this.scene=new T.Scene();this.scene.background=new T.Color('#070c16');this.scene.fog=new T.FogExp2('#0e1620',.0021);
    this.camera=new T.PerspectiveCamera(40,width/height,.1,400);
    const buffer=new T.WebGLRenderTarget(width*ratio,height*ratio,{type:T.HalfFloatType,samples:4});
    const c=this.composer=new EffectComposer(r,buffer);c.addPass(new RenderPass(this.scene,this.camera));
    this.bloom=new UnrealBloomPass(new T.Vector2(width/2,height/2),.12,.6,.98);c.addPass(this.bloom);c.addPass(new OutputPass());
    // The lens: soft corners, a little grain, edge blur and a warm-cool grade.
    this.lens=new ShaderPass({uniforms:{tDiffuse:{value:null},time:{value:0},wipe:{value:-1},tint:{value:new T.Color('#1d4ed8')},blur:{value:1},size:{value:new T.Vector2(width*ratio,height*ratio)}},
      vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`varying vec2 v;uniform sampler2D tDiffuse;uniform float time,wipe,blur;uniform vec3 tint;uniform vec2 size;
        float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
        void main(){vec2 d=v-.5;float r=length(d*vec2(1.,.8));vec3 c=vec3(0.);float s=blur*smoothstep(.28,.72,r)*4.;
          for(int i=0;i<8;i++){float a=float(i)*.7854;c+=texture2D(tDiffuse,v+vec2(cos(a),sin(a))*s/size*1.6).rgb;}c/=8.;
          c=mix(texture2D(tDiffuse,v).rgb,c,smoothstep(.0,.8,s));
          float l=dot(c,vec3(.299,.587,.114));c=mix(vec3(l),c,1.08);c=mix(c,c*vec3(.93,1.,1.08),(1.-l)*.6);c*=mix(vec3(1.),vec3(1.05,1.01,.94),l);
          c*=1.-smoothstep(.45,.95,r)*.3;c+=(h(v*size+time)-.5)*.028;if(wipe>=0.){float d=v.x+(v.y-.5)*.22-(wipe*2.6-.8),e=abs(d);if(e<.66)c=e>.645?vec3(1.):e>.5?tint:mix(tint*.35,vec3(.02,.03,.05),.55+.45*sin(d*9.));}gl_FragColor=vec4(c,1.);}`});
    c.addPass(this.lens);
  }
  // Fewer pixels, down to two thirds of the points on screen.
  shrink(){
    const r=this.renderer,ratio=Math.max(.67,r.getPixelRatio()*.8);if(ratio===r.getPixelRatio())return;
    r.setPixelRatio(ratio);this.composer.setPixelRatio(ratio);const size=r.getDrawingBufferSize(new T.Vector2());this.lens.uniforms.size.value.copy(size);
  }
  async load(){
    const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    this.squad=await loader.loadAsync(this.assets+'players.glb');
    this.squad.scene.traverse(o=>{const m=o.material;if(!m)return;if(m.name==='Kit'&&m.emissiveMap){m.userData.parts=m.emissiveMap;m.userData.rest=m.metalnessMap;m.userData.parts.colorSpace=T.NoColorSpace;m.emissiveMap=m.metalnessMap=m.roughnessMap=null;m.emissive.set(0);m.roughness=.82;m.metalness=0;m.normalScale.set(1.2,1.2)}});
    this.moves=new Moves(await (await fetch(`${this.assets}moves.bin`)).arrayBuffer());
    this.stadium();return this;
  }
  stadium(){
    const s=this.scene,Q=this.quality;
    s.add(new T.HemisphereLight('#c3d6f0','#33502f',1.25));
    const sun=this.sun=new T.DirectionalLight('#fff4e2',3.1);sun.castShadow=true;sun.shadow.mapSize.set(2048,2048);sun.shadow.bias=-.0004;sun.shadow.normalBias=.025;
    const k=sun.shadow.camera;k.left=k.bottom=-17;k.right=k.top=17;k.near=5;k.far=90;s.add(sun,sun.target);
    const rim=this.rim=new T.DirectionalLight('#9cc4ff',1.5);s.add(rim,rim.target);
    // Reflections: a dark bowl with four banks of light.
    const env=new T.Scene();env.background=new T.Color('#0c1420');for(const [x,z] of [[-1,-1],[1,-1],[-1,1],[1,1]]){const m=new T.Mesh(new T.PlaneGeometry(9,5),new T.MeshBasicMaterial({color:new T.Color(9,9,8.4),side:T.DoubleSide}));m.position.set(x*16,12,z*16);m.lookAt(0,0,0);env.add(m)}
    const g=new T.Mesh(new T.CircleGeometry(40,24),new T.MeshBasicMaterial({color:'#17422a'}));g.rotation.x=-Math.PI/2;g.position.y=-3;env.add(g);
    const gen=new T.PMREMGenerator(this.renderer);s.environment=gen.fromScene(env,.03).texture;s.environmentIntensity=.55;
    // Turf: mowing bands, wear and chalk lines at five centimetres a pixel.
    const P=20,turf=canvas(75*P,84*P,(c,w,h)=>{
      const X=x=>(x-37)*P,Y=y=>(y+8)*P;c.fillStyle='#2d4825';c.fillRect(0,0,w,h);
      for(let i=0;i<14;i++){c.fillStyle=i%2?'#43642f':'#365427';c.fillRect(X(31.5+i*5.25),Y(0),5.25*P+1,68*P)}
      const id=c.getImageData(0,0,w,h),d=id.data;for(let i=0;i<d.length;i+=4){const n=(noise(i,.3)-.5)*20,p=i/4,m=Math.sin((p%w)*.031)*Math.sin(Math.floor(p/w)*.027)*5;d[i]+=n*.8+m;d[i+1]+=n+m;d[i+2]+=n*.5}c.putImageData(id,0,0);
      for(let i=0;i<900;i++){const x=X(96+(noise(i,1)+noise(i,2)-1)*13),y=Y(34+(noise(i,3)+noise(i,4)-1)*17);c.fillStyle=`rgba(98,92,46,${.03+noise(i,5)*.07})`;c.beginPath();c.ellipse(x,y,3+noise(i,6)*12,2+noise(i,7)*6,noise(i,8)*3,0,7);c.fill()}
      c.strokeStyle='rgba(248,250,246,.93)';c.lineWidth=.12*P;c.strokeRect(X(0),Y(0),105*P,68*P);c.strokeRect(X(88.5),Y(13.84),16.5*P,40.32*P);c.strokeRect(X(99.5),Y(24.84),5.5*P,18.32*P);
      c.beginPath();c.moveTo(X(52.5),Y(0));c.lineTo(X(52.5),Y(68));c.stroke();c.beginPath();c.arc(X(52.5),Y(34),9.15*P,0,7);c.stroke();
      c.beginPath();c.arc(X(94),Y(34),9.15*P,Math.PI-.925,Math.PI+.925);c.stroke();c.fillStyle='#f6f8f4';c.beginPath();c.arc(X(94),Y(34),.13*P,0,7);c.fill();
      for(const y of [0,68]){c.beginPath();c.arc(X(105),Y(y),P,y?Math.PI:Math.PI/2,y?Math.PI*1.5:Math.PI);c.stroke()}});
    const map=texture(turf);map.anisotropy=16;
    const fine=canvas(256,256,(c,w)=>{const id=c.createImageData(w,w);for(let i=0;i<id.data.length;i+=4){id.data[i]=108+noise(i,1)*40;id.data[i+1]=108+noise(i,2)*40;id.data[i+2]=235;id.data[i+3]=255}c.putImageData(id,0,0)});
    const bump=texture(fine,false);bump.wrapS=bump.wrapT=T.RepeatWrapping;bump.repeat.set(75/1.6,84/1.6);
    const ground=new T.Mesh(new T.PlaneGeometry(75,84),new T.MeshStandardMaterial({map,normalMap:bump,normalScale:new T.Vector2(.7,.7),roughness:.86,envMapIntensity:.35}));ground.rotation.x=-Math.PI/2;ground.position.set(74.5,0,34);ground.receiveShadow=true;s.add(ground);
    const apron=new T.Mesh(new T.PlaneGeometry(260,240),new T.MeshStandardMaterial({color:'#1b2a24',roughness:.95}));apron.rotation.x=-Math.PI/2;apron.position.set(60,-.02,34);s.add(apron);
    this.blades(turf,P);this.stands();this.goal();
    // Match ball: white with dark panels.
    const ball=canvas(512,256,(c,w,h)=>{c.fillStyle='#f4f5f3';c.fillRect(0,0,w,h);c.strokeStyle='#c4c8cc';c.lineWidth=2;for(let r=0;r<4;r++)for(let i=0;i<6;i++){const x=(i+(r%2)/2)*w/6+20,y=(r+.5)*h/4;c.fillStyle=r%3?'#15202e':'#c8102e';c.beginPath();for(let a=0;a<5;a++){const q=a*1.2566-1.57,R=17/Math.max(.5,Math.sin(Math.PI*(r+.5)/4));c.lineTo(x+Math.cos(q)*R,y+Math.sin(q)*17)}c.closePath();c.fill();c.stroke()}});
    this.ball=new T.Mesh(new T.SphereGeometry(.112,32,20),new T.MeshStandardMaterial({map:texture(ball),roughness:.38}));this.ball.castShadow=true;s.add(this.ball);
    this.trail=Array.from({length:16},(_,i)=>{const m=new T.Mesh(this.ball.geometry,new T.MeshBasicMaterial({color:'#ffffff',transparent:true,opacity:.055*(1-i/16),depthWrite:false}));s.add(m);return m});
    // Ticker tape after a goal.
    const soft=texture(canvas(64,128,(c,w,h)=>{const g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'rgba(0,0,0,.5)');g.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=g;c.filter='blur(5px)';c.beginPath();c.ellipse(w/2,h*.42,w*.2,h*.42,0,0,7);c.fill()})),flat=new T.PlaneGeometry(.9,2.6);flat.rotateX(-Math.PI/2);flat.translate(0,.012,1.1);
    this.shade=new T.InstancedMesh(flat,new T.MeshBasicMaterial({map:soft,color:'#000000',transparent:true,opacity:.55,depthWrite:false}),22*3);this.shade.frustumCulled=false;s.add(this.shade);
    const paper=this.paper=new T.InstancedMesh(new T.PlaneGeometry(.07,.12),new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.6}),420);paper.frustumCulled=false;paper.visible=false;s.add(paper);
  }
  // Real blades of grass around whatever the lens is close to.
  blades(turf,P){
    const n=Math.round(46000*this.quality),g=new T.InstancedBufferGeometry();g.instanceCount=n;
    g.setAttribute('position',new T.BufferAttribute(new Float32Array([-.006,0,0,.006,0,0,0,.042,.012]),3));g.setAttribute('normal',new T.BufferAttribute(new Float32Array([0,1,0,0,1,0,0,1,0]),3));
    const seed=new Float32Array(n*4);for(let i=0;i<n*4;i++)seed[i]=Math.random();g.setAttribute('seed',new T.InstancedBufferAttribute(seed,4));
    const m=new T.MeshStandardMaterial({color:'#ffffff',roughness:.75,side:T.DoubleSide,envMapIntensity:.4}),U=this.grass={centre:{value:V3(95,0,34)},turf:{value:texture(turf)}};
    m.onBeforeCompile=q=>{Object.assign(q.uniforms,U);
      q.vertexShader=q.vertexShader.replace('#include <common>','#include <common>\nattribute vec4 seed;uniform vec3 centre;varying vec2 field;varying float tip;')
        .replace('#include <begin_vertex>',`float R=6.5;vec2 b=mod(seed.xy*2.*R-centre.xz,2.*R)-R+centre.xz;float a=seed.z*6.283,fade=1.-smoothstep(R*.6,R,length(b-centre.xz));
          vec3 q0=position*vec3(1.,.55+seed.w*.75,1.);vec3 transformed=vec3(b.x+q0.x*cos(a)+q0.z*sin(a),q0.y*fade,b.y-q0.x*sin(a)+q0.z*cos(a));field=vec2((b.x-37.)/75.,1.-(b.y+8.)/84.);tip=position.y/.042;`);
      q.fragmentShader=q.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D turf;varying vec2 field;varying float tip;')
        .replace('#include <color_fragment>','diffuseColor.rgb=texture2D(turf,field).rgb*mix(.75,1.75,tip);').replace('#include <normal_fragment_begin>','vec3 normal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);vec3 nonPerturbedNormal=normal;')};
    const mesh=this.lawn=new T.Mesh(g,m);mesh.frustumCulled=false;mesh.receiveShadow=true;this.scene.add(mesh);
  }
  stands(){
    const s=this.scene,concrete=new T.MeshStandardMaterial({color:'#27303d',roughness:.9}),dark=new T.MeshStandardMaterial({color:'#121923',roughness:.8});
    // Spectators: a sheet of eight small figures, one card each.
    const people=canvas(1024,256,(c,w,h)=>{for(let i=0;i<8;i++){const x=i*128+64,up=i%4===3,lean=(noise(i,1)-.5)*10;
      const cloth=c.createLinearGradient(x-44,0,x+44,0);cloth.addColorStop(0,'#8d8d8d');cloth.addColorStop(.45,'#ffffff');cloth.addColorStop(1,'#777777');c.fillStyle=cloth;
      c.beginPath();c.moveTo(x-46,h);c.quadraticCurveTo(x-50,h-104,x-16+lean,h-122);c.lineTo(x+16+lean,h-122);c.quadraticCurveTo(x+50,h-104,x+46,h);c.fill();
      if(up){c.lineWidth=18;c.strokeStyle='#c9c9c9';c.lineCap='round';c.beginPath();c.moveTo(x-34,h-98);c.lineTo(x-46,h-200);c.moveTo(x+34,h-98);c.lineTo(x+44,h-196);c.stroke()}
      const skin=c.createLinearGradient(0,h-190,0,h-118);skin.addColorStop(0,'#c79a78');skin.addColorStop(1,'#6e4c38');c.fillStyle=skin;c.beginPath();c.ellipse(x+lean,h-150,19,25,0,0,7);c.fill();
      c.fillStyle=['#1d1510','#33241a','#121214','#5a4630'][i%4];c.beginPath();c.ellipse(x+lean,h-161,21,18,0,Math.PI,0);c.fill()}});
    const sheet=texture(people);const spots=[[],[],[]];
    const bank=(origin,along,out,length)=>{
      // Two steep tiers, a fascia of light between them and a roof.
      for(const [base,first,rows] of [[1.6,2,19],[13.5,17,20]])for(let r=0;r<rows;r++){
        const q=origin.clone().addScaledVector(along,length/2).addScaledVector(out,first+r*.86);const box=new T.Mesh(new T.BoxGeometry(length,.62,.9),r%2?concrete:dark);box.position.copy(q);box.position.y=base+r*.52-.3;box.lookAt(box.position.clone().add(out));s.add(box);
        for(let u=.4;u<length;u+=.62){const i=spots[0].length*3+r*31+u*7;if(noise(i,1)<.09||Math.abs((u%19)-9)<.55)continue;spots[Math.floor(noise(i,2)*3)].push([origin.x+along.x*u+out.x*(first+r*.86),base+r*.52,origin.z+along.z*u+out.z*(first+r*.86),out,noise(i,3),noise(i,4)])}
      }
      const strip=(y,off,h,color)=>{const m=new T.Mesh(new T.PlaneGeometry(length,h),new T.MeshBasicMaterial({color,side:T.DoubleSide}));m.position.copy(origin).addScaledVector(along,length/2).addScaledVector(out,off);m.position.y=y;m.lookAt(m.position.clone().sub(out));s.add(m);return m};
      this.fascia.push(strip(12.6,16.4,.75,'#1b4f9c'));strip(27.2,17,.32,new T.Color(3.4,3.5,3.8));
      const roof=new T.Mesh(new T.BoxGeometry(length+8,.7,26),dark);roof.position.copy(origin).addScaledVector(along,length/2).addScaledVector(out,29);roof.position.y=28;roof.lookAt(roof.position.clone().add(out));s.add(roof);
      // Pitch-side screens: moving bands in the scorers' colours, no advertising.
      const board=new T.Mesh(new T.PlaneGeometry(length,.95),new T.MeshBasicMaterial({map:this.boardMap,color:new T.Color(.8,.8,.8)}));board.position.copy(origin).addScaledVector(along,length/2).addScaledVector(out,-.9);board.position.y=.5;board.lookAt(board.position.clone().sub(out));s.add(board);
    };
    this.boardCanvas=canvas(1024,64,()=>{});this.boardMap=texture(this.boardCanvas);this.boardMap.wrapS=T.RepeatWrapping;this.boardMap.repeat.x=5;this.fascia=[];
    bank(V3(112,0,-9),V3(0,0,1),V3(1,0,0),86);bank(V3(28,0,-6.2),V3(1,0,0),V3(0,0,-1),86);bank(V3(28,0,74.2),V3(1,0,0),V3(0,0,1),86);
    const card=new T.PlaneGeometry(.62,1.15);card.translate(0,.57,0);
    this.crowd=spots.map(list=>{
      const m=new T.InstancedMesh(card,new T.MeshLambertMaterial({map:sheet,alphaTest:.5,side:T.DoubleSide}),list.length),o=new T.Object3D(),pick=new Float32Array(list.length*2);
      list.forEach((q,i)=>{o.position.set(q[0],q[1],q[2]);o.lookAt(q[0]-q[3].x,q[1],q[2]-q[3].z);o.scale.setScalar(.88+q[4]*.24);o.updateMatrix();m.setMatrixAt(i,o.matrix);pick[i*2]=Math.floor(q[5]*8)/8;pick[i*2+1]=q[4]});
      m.geometry=card.clone();m.geometry.setAttribute('pick',new T.InstancedBufferAttribute(pick,2));
      m.material.onBeforeCompile=c=>{c.vertexShader=c.vertexShader.replace('#include <common>','#include <common>\nattribute vec2 pick;').replace('#include <uv_vertex>','#include <uv_vertex>\nvMapUv=vec2(uv.x/8.+pick.x,uv.y);')};
      m.userData.list=list;s.add(m);return m;
    });
    // Floodlights in the corners of the roof.
    const glow=texture(canvas(128,128,(c,w)=>{const g=c.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'rgba(255,255,250,1)');g.addColorStop(.18,'rgba(230,240,255,.5)');g.addColorStop(1,'rgba(180,210,255,0)');c.fillStyle=g;c.fillRect(0,0,w,w)}));
    for(const [x,z] of [[112,-6],[112,74],[70,-22],[70,90],[36,-22],[36,90]]){for(let i=0;i<5;i++){const p=new T.Sprite(new T.SpriteMaterial({map:glow,color:new T.Color(2.1,2.1,2.1),transparent:true,depthWrite:false,fog:false}));p.position.set(x+(i-2)*1.7,29.5,z);p.scale.setScalar(5.2);s.add(p)}}
  }
  goal(){
    const s=this.scene,g=this.frame=new T.Group(),white=new T.MeshStandardMaterial({color:'#ffffff',roughness:.32}),post=(a,b)=>{const l=a.distanceTo(b),m=new T.Mesh(new T.CylinderGeometry(.06,.06,l+.1,20),white);m.position.copy(a).add(b).multiplyScalar(.5);m.quaternion.setFromUnitVectors(V3(0,1,0),b.clone().sub(a).normalize());m.castShadow=true;g.add(m)};
    const a=30.34,b=37.66,H=2.44;post(V3(105,0,a),V3(105,H,a));post(V3(105,0,b),V3(105,H,b));post(V3(105,H,a),V3(105,H,b));
    const cord=texture(canvas(128,128,(c,w)=>{c.clearRect(0,0,w,w);c.strokeStyle='#fff';c.lineWidth=7;c.beginPath();c.moveTo(0,0);c.lineTo(w,0);c.moveTo(0,0);c.lineTo(0,w);c.moveTo(0,w);c.lineTo(w,w);c.moveTo(w,0);c.lineTo(w,w);c.stroke()}));cord.wrapS=cord.wrapT=T.RepeatWrapping;
    const net=(w,h,u,v,place)=>{const q=new T.PlaneGeometry(1,1,u,v),p=q.attributes.position,uv=q.attributes.uv;for(let i=0;i<p.count;i++){const c=place(uv.getX(i),uv.getY(i));p.setXYZ(i,c.x,c.y,c.z);uv.setXY(i,uv.getX(i)*w/.12,uv.getY(i)*h/.12)}q.computeVertexNormals();const m=new T.Mesh(q,new T.MeshStandardMaterial({map:cord,transparent:true,alphaTest:.12,side:T.DoubleSide,color:'#f3f6fa',roughness:.7}));g.add(m);return m};
    const back=y=>lerp(107,106.15,y/H);
    this.net=net(7.32,2.5,48,18,(u,v)=>V3(back(v*H),v*H,lerp(a,b,u)));this.net.userData.rest=this.net.geometry.attributes.position.array.slice();
    net(7.32,1.2,24,4,(u,v)=>V3(lerp(105,106.15,v),H,lerp(a,b,u)));for(const z of [a,b])net(1.7,2.44,6,8,(u,v)=>V3(lerp(105,back(v*H),u),v*H,z));
    s.add(g);
  }
  dressing(v){this.dressed.push(v);return v}
  cast(clip){
    this.script=new Script(clip,this.moves);this.people?.forEach(p=>this.scene.remove(p.root));this.dressed?.forEach(v=>v.dispose());this.dressed=[];const kits=clip.kits;
    const lum=c=>{const q=new T.Color('#'+c);return q.r*.3+q.g*.59+q.b*.11};
    const keeperKit=['f2b632','7d6bd6'],shorts=kits.map(k=>lum(k)>.35?'1a2233':'f2f3f5'),number=new Map();
    // Numbers are printed into the shirt; shirt, shorts, socks, trim and boots take the club's colours in the shader.
    const patch=n=>{if(!number.has(n))number.set(n,this.dressing(texture(canvas(256,256,(c,w)=>{c.font='900 215px "Avenir Next Condensed","Helvetica Neue",Arial';c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff';c.fillText(n,w/2,w/2+12,w-20)}),false)));return number.get(n)};
    const dyed=c=>new T.Color('#'+c),dark=new T.Color('#10151f'),light=new T.Color('#f4f6f8');
    const dress=(base,t,skin)=>{const kit=t.keeper?keeperKit[t.side]:kits[t.side],pants=t.keeper?'20242c':shorts[t.side],m=this.dressing(base.clone());
      const U={parts:{value:base.userData.parts},rest:{value:base.userData.rest},number:{value:patch(String(t.number))},shirt:{value:dyed(kit)},pants:{value:dyed(pants)},sock:{value:dyed(kit)},trim:{value:lum(kit)>.5?dark:light},boot:{value:dyed(['f2f4f5','1c2026','e8472e','d9f04a'][Math.floor(noise(t.number,t.side+21)*3.99)])},ink:{value:lum(kit)>.42?dark:light},skin:{value:new T.Vector3(...skin.map((v,i)=>((v/255)**2.2)/(([193,136,109][i]/255)**2.2)))}};
      m.onBeforeCompile=s=>{Object.assign(s.uniforms,U);s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D parts,rest,number;uniform vec3 shirt,pants,sock,trim,boot,ink,skin;').replace('#include <map_fragment>',`#include <map_fragment>
        vec3 a=texture2D(parts,vMapUv).rgb,b=texture2D(rest,vMapUv).rgb,cloth=diffuseColor.rgb;
        vec2 n=(vec2(.5+.118,.28+.118)-vMapUv)/.236;float print=n.x>0.&&n.x<1.&&n.y>0.&&n.y<1.?texture2D(number,vec2(n.x,1.-n.y)).a*a.r:0.;
        vec3 dyed=cloth*(mix(shirt,ink,print)*a.r+pants*a.g+sock*a.b+trim*b.r+boot*b.g+skin*b.b);
        diffuseColor.rgb=mix(cloth,dyed,clamp(a.r+a.g+a.b+b.r+b.g+b.b,0.,1.));`);};
      m.customProgramCacheKey=()=>'kit';return m};
    this.people=this.script.tracks.map((t,i)=>{
      const root=new T.Group(),model=clone(this.squad.scene),face=Math.floor(noise(t.number+t.side*50,9)*6.999);root.add(model);
      let skin=[193,136,109];const spare=[];model.traverse(o=>{const h=/^head(\d)/.exec(o.name);if(h&&+h[1]!==face)spare.push(o)});spare.forEach(o=>o.removeFromParent());
      model.traverse(o=>{if(o.isMesh&&o.material.userData.skin)skin=o.material.userData.skin});
      model.traverse(o=>{if(!o.isMesh)return;o.castShadow=true;o.receiveShadow=true;o.frustumCulled=false;if(o.material.name==='Kit')o.material=dress(o.material,t,skin)});
      // Relaxed fingers from the prepared idle; everything else comes from the captured moves.
      for(const s of ['Left','Right'])for(const f of ['Index','Middle','Ring','Pinky'])for(let d=1;d<4;d++)model.getObjectByName(`${s}Hand${f}${d}`)?.rotateX(.28);
      root.scale.setScalar(.985+noise(t.number,t.side+7)*.06);this.scene.add(root);return {t,root,joints:this.moves.bones.map(n=>model.getObjectByName(n)),body0:{},legs:['Left','Right'].map(n=>({up:model.getObjectByName(n+'UpLeg'),low:model.getObjectByName(n+'Leg'),foot:model.getObjectByName(n+'Foot'),toe:model.getObjectByName(n+'ToeBase'),shift:V3(),lock:null})),undo:[],arms:['Left','Right'].map(n=>['Arm','ForeArm','Hand'].map(k=>model.getObjectByName(n+k))),body:{spine:['Spine','Spine1','Spine2'].map(n=>model.getObjectByName(n)).filter(Boolean),neck:model.getObjectByName('Neck'),head:model.getObjectByName('Head')},bones:{feet:['LeftFoot','RightFoot','LeftLeg','RightLeg','LeftHand','RightHand','Hips','Head'].map(n=>model.getObjectByName(n)).filter(Boolean),hands:['LeftHand','RightHand'].map(n=>model.getObjectByName(n)),hips:model.getObjectByName('Hips'),head:model.getObjectByName('Head')}};
    });
    const c=this.boardCanvas.getContext('2d'),A='#'+kits[this.script.attack];c.fillStyle='#0a0f18';c.fillRect(0,0,1024,64);c.font='800 40px "Helvetica Neue",Arial';c.textBaseline='middle';
    c.fillStyle='#e9edf2';c.fillText('TOUCHLINE',40,34);c.fillStyle=A;c.fillRect(330,0,360,64);c.fillStyle=lum(kits[this.script.attack])>.5?'#10151f':'#ffffff';c.fillText('TOUCHLINE',392,34);c.fillStyle='#8fa0b3';c.fillText('TOUCHLINE',740,34);this.boardMap.needsUpdate=true;this.lens.uniforms.tint.value.set(A).convertLinearToSRGB();
    this.fascia.forEach(m=>m.material.color.set(A).multiplyScalar(.45));
    const tint=new T.Color();this.crowd.forEach((m,k)=>{m.userData.list.forEach((q,i)=>{const r=noise(i,k+5);tint.set(r<.3?A:r<.42?'#c9ccd0':r<.8?'#2a2e36':r<.9?'#5b4a3c':'#394a63').multiplyScalar((.16+noise(i,k+8)*.42)*(q[1]>13?.62:1));m.setColorAt(i,tint)});m.instanceColor.needsUpdate=true});
    this.paperTint=[A,'#ffffff','#f5c842'];for(let i=0;i<this.paper.count;i++)this.paper.setColorAt(i,tint.set(this.paperTint[i%3]));this.paper.instanceColor.needsUpdate=true;
    this.script.caught=this.script.save.saves&&this.script.save.near&&this.script.end.y>.5;this.fit();this.length=this.script.length;return this;
  }
  // The body at a moment: captured moves along his way, and for the keeper his save on top.
  pose(p,time){
    const S=this.script,L=this.moves,q=S.at(p.t,time),b=L.at(p.t.track,(time-S.begin)/.05,p.body0),K=S.save;p.act=0;
    for(const [bone,rest] of p.undo.splice(0).reverse())bone.quaternion.copy(rest);
    if(p.t===S.keeper&&!K.wide&&time>K.start){
      const s=(time-K.start)*K.rate,m=K.side<0,at=K.near?Math.max(0,s<K.phase?s:K.phase*1.6-s*.6):Math.min(s,1.5),k=step(0,.16,s)*(K.near?1-step(K.phase*2.2,K.phase*2.2+.45,s):1);
      const low=L.sample(L.dives[0]+at*L.fps,m,fall),high=L.sample(L.dives[1]+at*L.fps,m,leap);low.q.forEach((v,i)=>v.slerp(high.q[i],K.high));for(let i=0;i<3;i++)low.hips[i]=lerp(low.hips[i],high.hips[i],K.high);low.hips[0]*=K.size;
      // Afterwards he gets back to his feet.
      const up=s-1.75;
      if(up>0&&!K.near){
        const [frame,flip,yaw,last]=L.getup,g=L.sample(Math.min(frame+up*L.fps*1.15,last-.01),m!==!!flip,rise),o=(this.first??=L.sample(frame,!!flip,{}).hips.slice()),t=m?-yaw:yaw,x=g.hips[0]-(m?-o[0]:o[0]),z=g.hips[2]-o[2],w=step(0,.4,up);
        g.q[0].premultiply(spin.setFromAxisAngle(V3(0,1,0),t));g.hips[0]=low.hips[0]+x*Math.cos(t)+z*Math.sin(t);g.hips[2]=low.hips[2]-x*Math.sin(t)+z*Math.cos(t);
        low.q.forEach((v,i)=>v.slerp(g.q[i],w));for(let i=0;i<3;i++)low.hips[i]=lerp(low.hips[i],g.hips[i],w);
      }
      b.q.forEach((v,i)=>v.slerp(low.q[i],k));for(let i=0;i<3;i++)b.hips[i]=lerp(b.hips[i],low.hips[i],k);p.act=k;
      // Along the goal line, whichever way he was turned.
      q.heading+=wrap(-Math.PI/2-q.heading)*k*.85;
    }
    p.joints.forEach((j,i)=>j.quaternion.copy(b.q[i]));p.bones.hips.position.set(...b.hips);
    p.root.position.set(q.x,0,q.z);p.root.rotation.set(0,q.heading,0,'YXZ');p.now=[q,p.act];
  }
  // Chest and eyes follow the ball; the keeper's gloves go to it.
  balance(p,q,act,time,ball){
    const B=p.body,S=this.script,at=p.root.position,turn=ball?wrap(Math.atan2(ball.x-at.x,ball.z-at.z)-q.heading):0,far=ball?Math.hypot(ball.x-at.x,ball.z-at.z):20,busy=p.t.strikes.some(v=>Math.abs(v.at-time)<.45)?.3:1;
    const look=clamp(turn,-1.2,1.2)*(1-step(2.1,2.7,Math.abs(turn)))*(1-act)*busy;p.look=(p.look??look)+(look-(p.look??look))*.25;
    const down=(far<2.5?.16:0)*(1-act)*busy,bend=(bone,x,y)=>{p.undo.push([bone,bone.quaternion.clone()]);bone.quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(x,y,0,'YXZ')))};
    for(const v of B.spine)bend(v,0,p.look*.09);bend(B.neck,down*.4,p.look*.22);bend(B.head,down*.6,p.look*.26);
    // A header is struck with the forehead: the trunk arches back, then whips through.
    if(p.t===S.shooter&&S.header){const u=time-S.release,k=step(-.45,-.12,u)*(1-step(-.1,.02,u))*-.2+step(-.09,.02,u)*(1-step(.08,.4,u))*.22;for(const v of B.spine)bend(v,k,0);bend(B.neck,k*.8,0);
      // The captured jumper looks straight up; he meets the ball with the brow, eyes on it.
      const f=step(-.6,-.12,u)*(1-step(.35,.75,u))*.85;bend(B.neck,f*.5,0);bend(B.head,f*.5,0)}
    const hands=(goals,w)=>{p.root.updateMatrixWorld(true);p.arms.forEach(([up,low,hand],i)=>{if(!goals[i]||w<=.01)return;const n=hand.getWorldPosition(V3()),e=low.getWorldPosition(V3()),o=up.getWorldPosition(V3()),c=goals[i].clone().sub(o).normalize(),out=V3((i?-1:1)*Math.cos(q.heading),-.35,(i?1:-1)*Math.sin(q.heading)),pole=e.sub(o).normalize().multiplyScalar(.4).add(out);pole.addScaledVector(c,-pole.dot(c));for(const v of [up,low,hand])p.undo.push([v,v.quaternion.clone()]);const tip=hand.children[0]??hand;this.reach({up,low,foot:hand,toe:tip},n.clone().lerp(goals[i],w),pole.normalize(),tip.getWorldPosition(V3()).sub(n).normalize())})};
    // In the air his arms are out for balance, below the ball: nobody handles it.
    if(p.t===S.shooter&&S.header){const u=time-S.release,w=step(-.5,-.28,u)*(1-step(.3,.6,u))*.92;if(w>0){p.root.updateMatrixWorld(true);const c=B.spine.at(-1).getWorldPosition(V3()),h=q.heading;hands([1,-1].map(s=>c.clone().add(V3(Math.cos(h)*.46*s+Math.sin(h)*.24,-.08+.1*s,-Math.sin(h)*.46*s+Math.cos(h)*.24))),w)}}
    // The scorer runs off with his arms spread, then throws both fists up as he leaps.
    if(p.t===S.shooter&&S.kind==='goal'){const u=time-S.arrive,w=step(.55,1,u);if(w>0){p.root.updateMatrixWorld(true);const c=B.neck.getWorldPosition(V3()),h=q.heading,up=step(1.95,2.3,u)*(1-.35*step(2.6,2.85,u)*(1-step(3.05,3.35,u))),beat=Math.sin(u*9)*.03;hands([1,-1].map(s=>c.clone().add(V3(Math.cos(h)*lerp(.72,.27,up)*s+Math.sin(h)*.1,lerp(.04+.05*s,.5,up)+beat,-Math.sin(h)*lerp(.72,.27,up)*s+Math.cos(h)*.1))),w*.95)}}
    // The chance is gone: hands to the head.
    if(p.t===S.shooter&&S.kind!=='goal'&&!p.t.deeds.length){const w=step(S.arrive+.25,S.arrive+.75,time);if(w>0){p.root.updateMatrixWorld(true);const c=B.head.getWorldPosition(V3()),h=q.heading;hands([1,-1].map(s=>c.clone().add(V3(Math.cos(h)*.13*s+Math.sin(h)*.04,.15,-Math.sin(h)*.13*s+Math.cos(h)*.04))),w)}}
    // A chasing defender gets a hand to the runner's shirt.
    if(p.t.chase&&!p.t.slides){const me=S.at(S.shooter,time),x=me.x-at.x,z=me.z-at.z,d=Math.hypot(x,z),w=step(S.release-1.5,S.release-1.2,time)*(1-step(S.release-.5,S.release-.25,time))*(1-step(1.15,1.6,d));if(w>0){const right=x*Math.cos(q.heading)-z*Math.sin(q.heading)<0?1:0,g=V3(me.x-Math.sin(me.heading)*.14,1.22,me.z-Math.cos(me.heading)*.14),l=[null,null];l[right]=g;hands(l,w)}}
    if(p.t===S.keeper&&S.save.saves){
      const K=S.save,w=step(S.meet-.3,S.meet-.02,time)*(1-(S.caught?step(S.meet+1.2,S.meet+1.8,time):step(S.meet+.06,S.meet+.4,time)));if(w<=0)return;
      p.root.updateMatrixWorld(true);const h=q.heading,to=K.target.clone();
      // A ball that sticks is brought to the chest.
      if(S.caught)to.lerp(p.body.spine.at(-1).getWorldPosition(V3()).add(V3(Math.sin(h)*.36,-.02,Math.cos(h)*.36)),step(S.meet,S.meet+.3,time));
      p.arms.forEach((a,i)=>{const [up,low,hand]=a,l={up,low,foot:hand,toe:hand.children[0]??hand},n=hand.getWorldPosition(V3()),e=low.getWorldPosition(V3()),o=up.getWorldPosition(V3()),apart=V3(Math.cos(h),0,-Math.sin(h)).multiplyScalar((i?-1:1)*.1*(1-act*.6)).add(V3(0,(i?-1:1)*K.side*act*.07,0)),goal=to.clone().add(apart).addScaledVector(V3(Math.sin(h),0,Math.cos(h)),-.1).lerp(n,1-w);
        for(const v of a)p.undo.push([v,v.quaternion.clone()]);const c=n.clone().sub(o).normalize(),pole=e.sub(o);pole.addScaledVector(c,-pole.dot(c)).addScaledVector(V3(0,-1,0),.05);this.reach(l,goal,pole.normalize(),l.toe.getWorldPosition(V3()).sub(n).normalize())});
    }
  }
  // How far each kick or touch of the captured moves is from this very ball; the leg makes up for it.
  fit(){
    for(const p of this.people)for(const v of [...p.t.strikes,...p.t.taps]){
      this.pose(p,v.at);p.root.updateMatrixWorld(true);const toe=p.legs[v.foot>0?1:0].toe.getWorldPosition(V3()),h=v.heading??p.now[0].heading;
      v.fix=v.ball.clone().add(V3(-Math.sin(h)*.14,0,-Math.cos(h)*.14)).setY(.1).sub(toe);const l=v.fix.length();v.off=l;if(l>.5)v.fix.multiplyScalar(.5/l);
    }
  }
  // Puts the ankle at `goal`, the knee towards `pole`, the toes along `toe` (or at an angle to the shin).
  reach(l,goal,pole,toe,angle){
    const spin=(bone,q)=>{const w=bone.parent.getWorldQuaternion(new T.Quaternion());bone.quaternion.premultiply(w.clone().invert().multiply(q).multiply(w));bone.updateMatrixWorld(true)};
    const aim=(bone,tip,to)=>spin(bone,new T.Quaternion().setFromUnitVectors(tip.getWorldPosition(V3()).sub(bone.getWorldPosition(V3())).normalize(),to));
    const a=l.up.getWorldPosition(V3()),b=l.low.getWorldPosition(V3()),c=l.foot.getWorldPosition(V3()),A=a.distanceTo(b),B=b.distanceTo(c),line=goal.clone().sub(a),R=clamp(line.length(),Math.abs(A-B)+.02,(A+B)*.995);line.normalize();
    const x=(A*A+R*R-B*B)/(2*R),y=Math.sqrt(Math.max(0,A*A-x*x)),side=pole.clone().addScaledVector(line,-pole.dot(line)).normalize(),knee=a.clone().addScaledVector(line,x).addScaledVector(side,y),end=a.clone().addScaledVector(line,R);
    const facing=l.foot.getWorldQuaternion(new T.Quaternion());aim(l.up,l.low,knee.clone().sub(a).normalize());aim(l.low,l.foot,end.clone().sub(l.low.getWorldPosition(V3())).normalize());
    if(toe){l.foot.quaternion.copy(l.foot.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(facing));l.foot.updateMatrixWorld(true)}
    else{const d=end.clone().sub(knee).normalize(),n=side.clone().addScaledVector(d,-side.dot(d)).normalize();toe=d.multiplyScalar(Math.cos(angle)).addScaledVector(n,Math.sin(angle))}
    aim(l.foot,l.toe,toe.clone().normalize());
  }
  // A planted foot stays where it was put down until the body has passed over it.
  plant(p,time){
    const S=this.script,dt=time-(p.last??-9);p.last=time;const fresh=dt<0||dt>.2;
    const air=p.t===S.keeper&&!S.save.wide&&time>S.save.start+.1||(p.t===S.shooter&&S.header||p.t.contest)&&Math.abs(time-S.release)<.34||p.t.wall&&Math.abs(time-S.release-.38)<.3||p.t.leaps?.some(v=>Math.abs(time-v)<.3)||p.t.deeds.some(d=>d.ground&&time>S.begin+d.at*.05-.02&&time<S.begin+d.at*.05+d.ground);
    p.root.updateMatrixWorld(true);const hit=p.t.strikes.find(v=>Math.abs(v.at-time)<.2)??p.t.taps.find(v=>Math.abs(v.at-time)<.2);
    p.legs.forEach((l,i)=>{
      if(fresh){l.lock=null;l.shift.set(0,0,0)}
      const n=l.foot.getWorldPosition(V3()),keep=()=>[l.up,l.low,l.foot].forEach(b=>p.undo.push([b,b.quaternion.clone()]));
      // The kicking leg goes through the ball where the ball is.
      if(hit&&(hit.foot>0)===(i===1)&&hit.fix){
        const w=1-step(.02,.2,Math.abs(hit.at-time)),a=l.up.getWorldPosition(V3()),pole=l.low.getWorldPosition(V3()).sub(a),d=n.clone().sub(a).normalize();pole.addScaledVector(d,-pole.dot(d));if(pole.lengthSq()<1e-5)pole.set(Math.sin(p.now[0].heading),0,Math.cos(p.now[0].heading));
        l.lock=null;l.shift.multiplyScalar(Math.exp(-dt/.07));keep();const goal=n.clone().addScaledVector(hit.fix,w).add(l.shift);goal.y=Math.max(goal.y,.1);this.reach(l,goal,pole.normalize(),l.toe.getWorldPosition(V3()).sub(n).normalize());return;
      }
      if(air){l.lock=null;l.shift.set(0,0,0);if(air)return}
      const down=n.y<(l.lock?.15:.125)*p.root.scale.x;
      if(down&&l.lock&&l.lock.distanceTo(n)>.42)l.lock=null;
      if(down){l.lock??=n.clone().add(l.shift);l.shift.copy(l.lock).sub(n).setY(0)}
      else{l.lock=null;l.shift.multiplyScalar(Math.exp(-dt/.07))}
      if(l.shift.lengthSq()<1e-6&&n.y>=.07)return;keep();n.y=Math.max(n.y,.07);
      const goal=n.clone().add(l.shift),facing=l.foot.getWorldQuaternion(new T.Quaternion()),turn=(bone,q)=>{const w=bone.parent.getWorldQuaternion(new T.Quaternion());bone.quaternion.premultiply(w.clone().invert().multiply(q).multiply(w));bone.updateMatrixWorld(true)};
      const a=l.up.getWorldPosition(V3()),b=l.low.getWorldPosition(V3()),ab=b.clone().sub(a),was=l.foot.getWorldPosition(V3()),bc=was.clone().sub(b),ac=was.clone().sub(a),A=ab.length(),B=bc.length(),R=clamp(goal.distanceTo(a),Math.abs(A-B)+.01,A+B-.002),angle=v=>Math.acos(clamp(v,-1,1));
      const axis=ac.clone().cross(ab);if(axis.lengthSq()<1e-7)return;axis.normalize();
      const hip=angle((A*A+R*R-B*B)/(2*A*R))-angle(ac.dot(ab)/(ac.length()*A)),knee=angle((A*A+B*B-R*R)/(2*A*B))-angle(-ab.dot(bc)/(A*B));
      turn(l.up,new T.Quaternion().setFromAxisAngle(axis,hip));turn(l.low,new T.Quaternion().setFromAxisAngle(axis,knee));
      const c=l.foot.getWorldPosition(V3()).sub(a).normalize();turn(l.up,new T.Quaternion().setFromUnitVectors(c,goal.sub(a).normalize()));
      l.foot.quaternion.copy(l.foot.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(facing));
    });
  }
  shot(f,time){
    const S=this.script,c=S.cut(f),k=(f-c.at)/c.length,b=S.ball(time),side=S.start.z<34?1:-1;let P,L,fov;
    if(c.name==='move'){
      // The main camera stands in the middle of the main stand and only turns and zooms.
      const i=clamp((time-S.lensFrom)/.04,0,S.lens.length-1.001),q=S.lens[Math.floor(i)],r=S.lens[Math.floor(i)+1],g=i%1;
      P=V3(68,14.5,-21.5);L=V3(lerp(q[0],r[0],g),.9,lerp(q[1],r[1],g));fov=2*Math.atan(lerp(q[2],r[2],g)/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI;
    }else if(c.name==='side'){
      // Pitch side, on the main stand's side like the live picture: it holds the striker, then goes with the ball.
      const q=step(S.release-.02,S.arrive,time);P=V3(S.start.x-5,2.9,-4.6);L=V3(lerp(S.start.x+.6,Math.min(103,b.x),q),lerp(1,1.2,q),lerp(S.start.z,b.z,q));const wide=lerp(9.5,13,q);fov=clamp(2*Math.atan(wide/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI,4,40);
    }else if(c.name==='back'){
      // Behind the taker: wall, goal and the bend of the ball in one picture.
      const x=105-S.start.x,z=34-S.start.z,l=Math.hypot(x,z),g=Math.sign(S.start.z-34)||1,q=step(S.release,S.arrive,time);P=V3(S.start.x-x/l*9-z/l*g*1.6,3.1,S.start.z-z/l*9+x/l*g*1.6);L=V3(lerp(S.start.x+x/l*6,103,q*.7),lerp(1.2,1.5,q),lerp(S.start.z+z/l*6,34,q*.7));fov=lerp(33,24,q);
    }else if(c.name==='track'){
      // Above and behind the passer: the gap, the run and the finish.
      const o=S.moves.at(-2),w=S.run,q=step(o.release,S.release,time),me=S.at(S.shooter,time);P=V3(lerp(o.from[0]-w[0]*11,S.start.x-w[0]*16,q),lerp(7.5,6,q),lerp(o.from[1]-w[1]*11,S.start.z-w[1]*16,q));L=V3(lerp((b.x+me.x)/2+2,lerp(S.start.x,104,.5),step(S.release-.4,S.arrive,time)),.9,lerp((b.z+me.z)/2,lerp(S.start.z,34,.5),step(S.release-.4,S.arrive,time)));fov=lerp(34,28,q);
    }else if(c.name==='goal'){
      // High behind the goal: the whole penalty area and the ball coming at the lens.
      const o=Math.sign(S.end.z-34)||1,q=ease(k);P=V3(118.5,8.6,34-o*7.5);L=V3(lerp(98.5,102.6,q),1,lerp(lerp(S.start.z,34,.4),lerp(34,S.end.z,.6),q));fov=lerp(31,24,q);
    }else{
      const at=S.at(S.shooter,time),lead=clamp(at.speed,0,4)*.18;P=V3(clamp(at.x-7,60,96),2.1,Math.min(-5,at.z-17));L=V3(at.x+Math.sin(at.heading)*lead,1.08,at.z+Math.cos(at.heading)*lead);fov=clamp(2*Math.atan(6.4/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI,3.2,16);
    }
    // Hand-held: a breath of movement.
    const m=c.name==='move'?0:.006;P.x+=Math.sin(f*1.7)*m;P.y+=Math.sin(f*2.3+1)*m;P.z+=Math.sin(f*1.3+2)*m;
    this.camera.position.copy(P);this.camera.fov=fov;this.camera.near=c.name==='move'?6:.5;this.camera.updateProjectionMatrix();this.camera.lookAt(L);return {c,L};
  }
  render(f){
    const S=this.script,time=S.time(f);for(const p of this.people){this.pose(p,time);this.balance(p,...p.now,time,S.ball(time));this.plant(p,time)}
    const spot=new T.Object3D();let used=0;for(const p of this.people)for(const a of [.7,2.6,4.5]){if(used>=66)break;spot.position.set(p.root.position.x,0,p.root.position.z);spot.rotation.y=a;spot.updateMatrix();this.shade.setMatrixAt(used++,spot.matrix)}
    this.shade.count=used;this.shade.instanceMatrix.needsUpdate=true;
    this.scene.updateMatrixWorld();const {c,L}=this.shot(f,time),cam=this.camera.position;
    // Nobody blocks the lens.
    for(const p of this.people){const main=p.t===S.shooter||p.t===S.keeper,d=Math.hypot(p.root.position.x-cam.x,p.root.position.z-cam.z);p.root.visible=main?d>.7:d>3}
    if(c.name==='joy'){const o=this.people.find(q=>q.t===S.shooter).root.position,ax=o.x-cam.x,az=o.z-cam.z,l=Math.hypot(ax,az);
      // Only the scorer between the lens and his celebration.
      for(const p of this.people){if(p.t===S.shooter)continue;if(p.t.side!==S.attack&&p.t!==S.keeper){p.root.visible=false;continue}const bx=p.root.position.x-cam.x,bz=p.root.position.z-cam.z,u=(bx*ax+bz*az)/l;if(u<l&&Math.abs(bx*az-bz*ax)/l<.8)p.root.visible=false}}
    const b=S.ball(time);
    if(S.caught&&time>S.release){
      // A shot straight at him stays in his gloves.
      const keeper=this.people.find(p=>p.t===S.keeper),hold=keeper.bones.hands.reduce((v,h)=>v.add(h.getWorldPosition(V3())),V3()).multiplyScalar(.5);
      hold.x-=.09;b.lerp(hold,ease(clamp((time-S.release)/(S.meet-S.release),0,1)));
    }
    this.ball.position.copy(b);const roll=S.ball(time-.05),v=b.clone().sub(roll);this.ball.rotation.z=-b.x/.112*.35;this.ball.rotation.x=b.z/.112*.35;
    const fast=time>S.release&&time<S.arrive+.05;this.trail.forEach((m,i)=>{const u=time-(i+1)*.004;m.visible=fast&&u>S.release&&c.name!=='joy';if(m.visible)m.position.copy(S.ball(u))});
    // The net gives where the ball hits it.
    const rest=this.net.userData.rest,a=this.net.geometry.attributes.position,u=time-S.arrive+.03,push=S.kind==='goal'&&u>0?.75*Math.exp(-u*1.9)*Math.min(1,u*14)*(1+.25*Math.sin(u*17)):0;
    if(push>.002||this.bulged){for(let i=0;i<a.count;i++){const y=rest[i*3+1],z=rest[i*3+2],d=(y-S.end.y)**2+(z-S.end.z)**2;a.setX(i,rest[i*3]+push*Math.exp(-d*.95)*Math.min(1,y*3))}a.needsUpdate=true;this.bulged=push>.002}
    // Crowd on its feet after a goal.
    const joy=S.kind==='goal'&&time>S.arrive?Math.min(1,(time-S.arrive)*2):.12;this.crowd.forEach((m,i)=>{m.position.y=Math.abs(Math.sin(time*(5.2+i*.7)+i*2))*.32*joy});
    this.boardMap.offset.x=f*.02;
    this.paper.visible=S.kind==='goal'&&c.name==='joy';if(this.paper.visible){const o=new T.Object3D(),s=time-S.arrive;for(let i=0;i<this.paper.count;i++){const h=5.5-((noise(i,3)*6+s*(.75+noise(i,4)*.6))%6);o.position.set(L.x+(noise(i,1)-.5)*13+Math.sin(s*1.6+i)*.25,h,L.z+(noise(i,2)-.5)*13);o.rotation.set(s*3+i,i,s*2.2+i*2);o.updateMatrix();this.paper.setMatrixAt(i,o.matrix)}this.paper.instanceMatrix.needsUpdate=true}
    const focus=c.name==='goal'?V3(103,0,34):L;this.sun.position.set(focus.x-13,30,focus.z+(S.start.z<34?-20:20));this.sun.target.position.set(focus.x,0,focus.z);this.rim.position.set(focus.x+24,16,focus.z+(S.start.z<34?18:-18));this.rim.target.position.copy(focus);
    // Blades where the lens is low and near.
    const d=L.clone().sub(cam).setY(0).normalize();this.grass.centre.value.set(cam.x+d.x*5,0,cam.z+d.z*5);this.lawn.visible=cam.y<3&&c.name!=='joy';
// The wipe covers the picture at the moment it changes.
    const turn=S.cuts.find(q=>q.wipe&&Math.abs(f-q.at)<.34);this.lens.uniforms.wipe.value=turn?(f-turn.at+.34)/.68:-1;this.lens.uniforms.time.value=(f*24|0)%97;this.lens.uniforms.blur.value=c.name==='joy'?.8:c.name==='move'?.04:.2;
    this.composer.render();
  }
}
