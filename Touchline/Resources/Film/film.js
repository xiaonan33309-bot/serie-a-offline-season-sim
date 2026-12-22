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

const V3=(x,y,z)=>new T.Vector3(x,y,z),lerp=(a,b,k)=>a+(b-a)*k,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const ease=k=>{k=clamp(k,0,1);return k*k*(3-2*k)},step=(a,b,v)=>ease((v-a)/(b-a));
const noise=(i,k)=>{const v=Math.sin(i*127.1+k*311.7)*43758.5453;return v-Math.floor(v)};
const canvas=(w,h,draw)=>{const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);return c};
const texture=(c,srgb=true)=>{const t=new T.CanvasTexture(c);if(srgb)t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;return t};

// How a ball is struck, as measured on skilled players (Lees et al. 2010 and Kellis & Katis 2007, reviews of
// kicking): two to four quick steps at 30-45 degrees to the target, the standing foot down about an eighth of a second
// before the strike, 30 cm beside the ball and 10 cm behind it, on a knee that gives from 26 to 42 degrees;
// the kicking hip drawn back 30 degrees and the heel up behind, then thigh, shank and foot in turn; the trunk
// leaning back and over the standing leg, the opposite arm flung back and swept across.
// Rows: seconds from the strike, then metres from the ball: towards the standing side, up, towards the target.
const technique={
  drive:{from:-.42,full:-.29,hold:.32,to:.54,
    kick:[[-.42,.12,.11,-1.62],[-.3,.1,.17,-1.52],[-.22,.04,.4,-1.38],[-.15,-.04,.6,-1.2],[-.09,-.09,.56,-1.02],[-.045,-.07,.37,-.72],[0,0,.18,-.2],[.04,.03,.28,.34],[.09,.09,.54,.6],[.16,.16,.78,.78],[.25,.14,.62,.82],[.36,.02,.28,.84],[.44,-.06,.12,.82],[.6,-.06,.11,.82]],
    stand:[[-.42,.3,.42,-1.75],[-.32,.3,.36,-1.2],[-.22,.32,.24,-.58],[-.13,.32,.12,-.13],[-.1,.32,.105,-.12],[.14,.32,.105,-.12],[.24,.31,.16,-.09],[.36,.28,.34,.05],[.5,.24,.3,.5]],
    // Hip height, then degrees: pelvis turned, leaning back, leaning over the standing leg; shoulders against pelvis.
    body:[[-.42,.95,-24,-6,0,6],[-.28,.93,-32,-2,5,20],[-.15,.9,-36,6,11,34],[0,.89,-6,11,14,6],[.1,.91,14,4,10,-12],[.22,.95,16,-8,5,-14],[.4,.95,6,-6,0,-4],[.6,.96,0,-4,0,0]],
    // The angle of the foot to the shin; the opposite arm, then the arm of the kicking side: out, up, forward.
    foot:[[-.42,55],[-.2,38],[0,30],[.12,36],[.3,55],[.44,68]],
    arm:[[-.42,.5,-.75,.1],[-.28,.8,-.35,-.35],[-.15,.92,.05,-.5],[-.04,.85,.1,.1],[.06,.55,-.1,.75],[.18,.05,-.45,.8],[.4,.2,-.85,.3]],
    near:[[-.42,.3,-.85,-.3],[-.15,.4,-.7,.6],[0,.6,-.6,-.35],[.12,.65,-.5,-.6],[.4,.35,-.85,-.2]]},
  // Side-footed: a shorter swing on an outward-turned hip, the ankle locked, the ball met by the inside of the foot.
  pass:{from:-.38,full:-.24,hold:.24,to:.42,
    kick:[[-.38,.02,.11,-.95],[-.27,.02,.17,-.92],[-.18,-.02,.31,-.88],[-.11,-.03,.3,-.74],[-.05,-.02,.18,-.44],[0,.02,.12,-.17],[.05,.04,.15,.14],[.12,.06,.27,.36],[.2,.05,.25,.42],[.3,-.02,.13,.42],[.42,-.04,.11,.42]],
    stand:[[-.38,.27,.22,-.75],[-.27,.28,.2,-.4],[-.16,.28,.12,-.08],[-.13,.28,.105,-.07],[.18,.28,.105,-.07],[.3,.27,.16,-.03],[.42,.26,.2,.12]],
    body:[[-.38,.95,-10,-5,0,3],[-.18,.92,-22,-3,5,14],[0,.9,-14,-1,8,5],[.12,.92,-2,-4,5,-5],[.42,.95,0,-4,0,0]],
    foot:[[-.38,66],[.42,66]],
    arm:[[-.38,.35,-.9,.05],[-.18,.65,-.65,-.3],[0,.6,-.65,.25],[.12,.35,-.75,.5],[.42,.25,-.92,.1]],
    near:[[-.38,.3,-.9,0],[-.18,.35,-.8,.4],[0,.5,-.75,-.2],[.12,.5,-.75,-.35],[.42,.25,-.92,0]]},
};
// A smooth curve through the rows.
const curve=(rows,u)=>{
  if(u<=rows[0][0])return rows[0].slice(1);if(u>=rows.at(-1)[0])return rows.at(-1).slice(1);
  let i=1;while(rows[i][0]<u)i++;const a=rows[i-1],b=rows[i],h=b[0]-a[0],s=(u-a[0])/h,o=rows[i-2],n=rows[i+1];
  return a.slice(1).map((v,k)=>{k++;const m=o?(b[k]-o[k])/(b[0]-o[0]):(b[k]-a[k])/h,w=n?(n[k]-a[k])/(n[0]-a[0]):(b[k]-a[k])/h;
    return (2*s**3-3*s*s+1)*a[k]+(s**3-2*s*s+s)*h*m+(3*s*s-2*s**3)*b[k]+(s**3-s*s)*h*w});
};
const wrap=a=>((a+Math.PI*5)%(Math.PI*2))-Math.PI;
// World: x along the pitch (0-105, the attacked goal at 105), y up, z across (0-68), in metres.
class Script{
  constructor(clip){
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
    this.start=V3(s.from[0],this.header?2.02:.11,s.from[1]);
    const seed=e.id*7+e.time;
    let z=s.to[0]>103?s.to[1]:34+(noise(seed,1)-.5)*5;const off=Math.abs(z-34);
    let h=.2+noise(seed,2)**1.3*2;
    if(this.kind==='miss')h=off<3.95?2.75+noise(seed,2)*1.3:.25+noise(seed,2)*2.2;else z=34+clamp(z-34,-3.3,3.3);
    this.end=V3(this.kind==='save'?104.45:this.kind==='goal'?106.55:108.5,h,z);
    this.release=s.release;this.flight=Math.max(.42,this.end.distanceTo(this.start)/25);this.arrive=this.release+this.flight;
    // The moment the ball reaches the keeper's plane.
    this.meet=this.release+this.flight*clamp((104.45-this.start.x)/(this.end.x-this.start.x),.3,1);
    const served=this.moves.at(-2);
    if(this.header&&served){served.release=Math.max(served.release,this.release-1.8);served.land=this.release;served.to=[s.from[0],s.from[1]];if(served.source===e.a)served.source=null;served.receiver=null}
    // Whoever stood over the ball played it, also when a restart left him unnamed.
    for(const m of this.moves.slice(0,-1))if(m.source==null){let near=60;for(const t of this.tracks){if(t.side!==this.attack||t.keeper)continue;const q=this.spline(t,m.begin),d=Math.hypot(q[0]-m.from[0],q[1]-m.from[1]);if(d<near&&t.id!==m.receiver){near=d;m.source=t.id}}m.dead=near>1}
    // The film opens on the pass that made the chance.
    this.begin=Math.max(moves[0].begin,Math.min(this.release-3.6,Math.max(this.release-7.4,(served?.source!==served?.receiver?served?.release:this.release)-1.1)));
    this.rehearse();
    // Directed as live television: the main camera carries the ball in play to its end; a goal cuts to
    // the scorer; a wipe opens the replays, slowed where boot meets ball, first from the same side of
    // the pitch, then from behind the goal.
    this.cuts=[];let f=0;const add=(name,parts,wipe=false)=>{const length=parts.reduce((s,q)=>s+(q[1]-q[0])/q[2],0);this.cuts.push({name,parts,wipe,at:f,length});f+=length};
    const R=this.release,A=this.arrive,goal=this.kind==='goal';
    add('move',[[clip.build===false?R-1.3:this.begin,A+1.05,1]]);
    if(goal)add('joy',[[A+1.05,A+4.1,1]]);
    add('side',[[R-1,R-.22,.7],[R-.22,R+.14,.28],[R+.14,A+.45,.55]],true);
    add('goal',[[R-.4,R+.05,.5],[R+.05,A+(goal?.7:.9),.42]]);
    this.direct();
    this.length=f;
  }
  // The main camera's operator: he frames ball and space ahead of it, never jerks, lags a fast ball
  // a little and tightens as the chance comes. Worked out once, twenty-five pictures a second.
  direct(){
    const d=.04,from=this.begin-.6,n=Math.ceil((this.arrive+2-from)/d);this.lens=[];let x,z,w,vx=0,vz=0,vw=0;
    for(let i=0;i<=n;i++){
      const time=Math.max(this.begin,from+i*d),b=this.ball(time),c=this.ball(time+.3),near=step(this.release-1.8,this.release-.2,time),shot=step(this.release,this.arrive,time),me=this.at(this.shooter,time),after=step(this.arrive+.3,this.arrive+1,time);
      let gx=b.x+clamp((c.x-b.x)*1.6,-5,5)+lerp(1.5,3.5,near)*(1-shot),gz=lerp(b.z+clamp((c.z-b.z)*1.2,-4,4),34,lerp(.12,.2,near));
      gx=Math.min(gx,103);if(this.kind==='goal'){gx=lerp(gx,me.x,after);gz=lerp(gz,me.z,after)}
      // Metres of pitch across the picture.
      const gw=lerp(lerp(27,21,step(62,84,b.x)),16.5,near),pull=lerp(7,16,shot);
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
    this.plan(raw,from,D,n,dir);
    const goal=this.kind==='goal',side=this.start.z<34?-1:1,runs=[...this.tracks.keys()].filter(i=>this.tracks[i].side===this.attack&&!this.tracks[i].keeper&&this.tracks[i]!==this.shooter);
    // The scorer runs towards the corner; the five nearest go to him, the rest follow at a jog.
    const party=[Math.min(98.5,strike[0]+1.5),clamp(strike[1]+side*6,3,65)],late=Math.min(n,Math.round((this.arrive-from)/D));
    runs.sort((a,b)=>Math.hypot(raw[a][late][0]-party[0],raw[a][late][1]-party[1])-Math.hypot(raw[b][late][0]-party[0],raw[b][late][1]-party[1]));
    const place=this.tracks.map(()=>null);runs.forEach((k,j)=>{const a=j*2.4+.6,d=j<5?1.6+.25*(j%2):4+j*.8;place[k]=[party[0]-Math.abs(Math.cos(a))*d,party[1]+Math.sin(a)*d]});
    const now=this.tracks.map(()=>null);for(const t of this.tracks)t.path=[];
    for(let i=0;i<=n;i++){
      const time=from+i*D,after=time-this.arrive;
      this.tracks.forEach((t,k)=>{
        t.push??=[0,0];let p=[...raw[k][i]];const last=now[k],old=last&&{...last,x:last.x-t.push[0],z:last.z-t.push[1]};
        if(t===this.shooter){
          if(this.header){
            // Three quick steps under the ball, through it and on.
            const u=time-this.release,k0=step(-1.15,-.45,u);
            const way=u<0?[strike[0]+dir[0]*(u*3.1+u*u*1.6*Math.sign(-u)),strike[1]+dir[1]*(u*3.1+u*u*1.6*Math.sign(-u))]:[strike[0]+dir[0]*(u<.57?u*3.1*(1-u*.87):.9),strike[1]+dir[1]*(u<.57?u*3.1*(1-u*.87):.9)];
            p=u<.02?[lerp(p[0],way[0],k0),lerp(p[1],way[1],k0)]:way;
          }
          if(goal&&after>.1){const v=after<1.5?Math.min(4.5,old.pace+4.5*D):Math.max(0,4.5-(after-1.5)*7.5),l=Math.hypot(party[0]-old.x,party[1]-old.z)||1,s=Math.min(1,v*D/l);p=[old.x+(party[0]-old.x)*s,old.z+(party[1]-old.z)*s]}
        }else if(t===this.keeper){
          // He narrows the angle: on the line from the ball to the middle of the goal.
          const q=step(this.release-1.8,this.release-.25,time);p=[lerp(p[0],103.9,q),lerp(p[1],34+clamp((this.start.z-34)*.13,-1.7,1.7),q)];
        }else if(goal&&after>.35&&old){
          const to=place[k]??[old.x-3,old.z+(34-old.z)*.02],dx=to[0]-old.x,dz=to[1]-old.z,d=Math.hypot(dx,dz),top=place[k]?(d>3?5:d*1.6):1.15,v=Math.min(top,old.pace+(place[k]?4:1.2)*D,Math.max(0,d*3));
          const s=Math.max(v,old.pace-5*D);p=d>.15?[old.x+dx/d*s*D,old.z+dz/d*s*D]:[old.x,old.z];
        }else if(after>.35&&old){const s=Math.max(.6,old.pace-3*D),l=Math.hypot(old.vx,old.vz)||1;p=[old.x+old.vx/l*s*D,old.z+old.vz/l*s*D]}
        t.next=p;
      });
      // Shoulders need room.
      this.tracks.forEach((a,k)=>{for(let m=0;m<k;m++){const b=this.tracks[m];const dx=a.next[0]+a.push[0]-b.next[0]-b.push[0],dz=a.next[1]+a.push[1]-b.next[1]-b.push[1],d=Math.hypot(dx,dz)||.01;if(d>.95)continue;
        const held=t=>(t===this.shooter||t===this.keeper)&&time>this.release-1.2,share=held(a)?0:held(b)?1:.5,f=(.95-d)*.35;a.push[0]+=dx/d*f*share;a.push[1]+=dz/d*f*share;b.push[0]-=dx/d*f*(1-share);b.push[1]-=dz/d*f*(1-share)}});
      const ball=this.ball(time,true);
      this.tracks.forEach((t,k)=>{
        const free=t.strikes.some(s=>time>s.at-1.3&&time<s.at+.4)?.8:.985;t.push[0]*=free;t.push[1]*=free;
        const old=now[k];
        // After the ball has gone in, legs still need time to change pace and direction.
        if(goal&&after>.05&&old&&t!==this.keeper&&!t.strikes.some(s=>time<s.at+.45)){const f=[(t.next[0]+t.push[0]-old.x)/D-old.vx,(t.next[1]+t.push[1]-old.z)/D-old.vz],l=Math.hypot(...f),m=7*D;if(l>m){t.next=[old.x+(old.vx+f[0]/l*m)*D-t.push[0],old.z+(old.vz+f[1]/l*m)*D-t.push[1]]}}
        const x=t.next[0]+t.push[0],z=t.next[1]+t.push[1],vx=old?(x-old.x)/D:0,vz=old?(z-old.z)/D:0;
        const q=old?{x,z,vx:lerp(old.vx,vx,.4),vz:lerp(old.vz,vz,.4)}:{x,z,vx,vz};q.pace=Math.hypot(q.vx,q.vz);q.ax=old?lerp(old.ax,clamp((q.vx-old.vx)/D,-9,9),.25):0;q.az=old?lerp(old.az,clamp((q.vz-old.vz)/D,-9,9),.25):0;
        let want;const toBall=Math.atan2(ball.x-x,ball.z-z),along=Math.atan2(q.vx,q.vz);
        const hit=t.strikes.find(s=>time>s.at-.55&&time<s.at+.35);
        if(hit)want=hit.heading-hit.foot*hit.slant*(1-step(-.3,0,time-hit.at));
        else if(this.header&&t===this.shooter&&time>this.release-.9&&time<this.arrive+.1)want=Math.atan2(dir[0],dir[1]);
        else if(t===this.keeper&&time>this.release-1.4)want=Math.atan2(this.start.x-x,this.start.z-z);
        else if(goal&&after>1.45&&t===this.shooter)want=side<0?0:Math.PI;
        else if(goal&&after>.35&&place[k]&&q.pace<1){const c=now[this.tracks.indexOf(this.shooter)];want=Math.atan2(c.x-x,c.z-z)}
        // A defender near the ball stays goal-side and half-turned towards it, on his toes, and gives ground.
        else if(t.side!==this.attack&&!t.keeper&&q.pace<4&&Math.hypot(ball.x-x,ball.z-z)<11)want=toBall+(z<ball.z?1:-1)*.5;
        // Short adjustments are made facing the play; longer runs facing the way.
        else want=q.pace>1.5||after>.5&&q.pace>.4?along:toBall;
        const turn=old?((want-old.heading+Math.PI*5)%(Math.PI*2))-Math.PI:0;q.spin=old?lerp(old.spin,clamp(turn*7,-6.5,6.5),.35):0;q.heading=old?old.heading+q.spin*D:want;
        const sin=Math.sin(q.heading),cos=Math.cos(q.heading);q.ahead=q.vx*sin+q.vz*cos;q.across=q.vx*cos-q.vz*sin;
        // Metres covered in one full cycle of the legs, by pace (measured on the prepared moves).
        const across=Math.abs(q.across)/Math.max(.01,Math.abs(q.ahead)+Math.abs(q.across)),cycle=lerp(1.56*Math.max(.3,step(.05,.9,q.pace))*(1-across*.5),lerp(2.5,2.95,step(3.4,7.5,q.pace)),step(1.8,3.1,q.pace));q.stride=(old?.stride??noise(t.number,t.side+3))+q.pace*D/cycle;q.speed=q.pace;
        now[k]=q;t.path.push(q);
      });
    }
    // The run-up falls into step: the standing foot comes down as the technique has it.
    for(const t of this.tracks)for(const s of t.strikes){
      const i=clamp(Math.round((s.at-.13-from)/D),0,n),delta=((((s.foot>0?.03:.53)-t.path[i].stride)%1)+1.5)%1-.5;
      t.path.forEach((q,k)=>{q.stride+=delta*step(i-30,i,k)});
      const q=this.at(t,s.at),c=Math.cos(s.heading),e=Math.sin(s.heading),[l,f]=s.body;
      s.ball=s.spot?.clone()??V3(q.x-s.foot*l*c-f*e,.11,q.z+s.foot*l*e-f*c);
    }
    this.touches();
  }
  // Every strike of the ball in the clip, and the run-up that carries the body to it.
  plan(raw,from,D,n,dir){
    for(const t of this.tracks){t.strikes=[];t.taps=[]}
    const pace=(line,i)=>{const a=line[clamp(i-3,0,n)],b=line[clamp(i+3,0,n)];return [(b[0]-a[0])/(6*D),(b[1]-a[1])/(6*D)]};
    this.moves.forEach((m,j)=>{
      const shot=j===this.moves.length-1,t=shot?this.shooter:this.by.get(m.source);
      if(!t||t.keeper||shot&&this.header||!shot&&(m.source===m.receiver||m.release<from-.2))return;
      const line=raw[this.tracks.indexOf(t)],at=shot?this.release:m.release,to=shot?[this.end.x,this.end.z]:m.to,fixed=shot||m.dead,own=shot?[this.start.x,this.start.z]:m.dead?m.from:line[clamp(Math.round((at-from)/D),0,n)];
      const heading=shot?Math.atan2(dir[0],dir[1]):Math.atan2(to[0]-own[0],to[1]-own[1]),far=Math.hypot(to[0]-own[0],to[1]-own[1]),name=shot||far>(m.dead?13:24)?'drive':'pass';
      // He comes at an angle, from the side his run brings him; that also decides the foot.
      const v=pace(line,Math.round((at-.8-from)/D)),speed=Math.hypot(...v),bend=speed>1?wrap(Math.atan2(v[0],v[1])-heading):0,foot=bend>.3&&bend<2.4?-1:1,slant=name==='drive'?clamp(Math.abs(bend),.45,.75):clamp(Math.abs(bend)*.5,.1,.4);
      const s={at,heading,foot,slant,name,shot,spot:shot?this.start.clone():m.dead?V3(m.from[0],.11,m.from[1]):null,body:name==='drive'?[.17,-.4]:[.14,-.34]};t.strikes.push(s);
      // Pace through the ball: quick into it, checked by the standing leg, a few steps on.
      const early=name==='drive'?1.25:.8,start=shot?clamp(speed,2.6,5):fixed?3.4:clamp(speed,.8,4.5),mid=name==='drive'?2.7:clamp(speed*.6,.9,2.2),way=[];
      const point=[0,0],K=Math.round(early/D),A=Math.round(.85/D),c=Math.cos(heading),e=Math.sin(heading);
      const speedAt=u=>u<0?mid+(start-mid)*Math.min(1,-u/early):mid*Math.max(.25,1-u*1.05),angle=u=>heading-foot*slant*(1-step(-.12,.2,u));
      way[K]=[0,0];for(let i=1;i<=K;i++){const u=-(i-.5)*D,g=way[K-i+1];way[K-i]=[g[0]-Math.sin(angle(u))*speedAt(u)*D,g[1]-Math.cos(angle(u))*speedAt(u)*D]}
      for(let i=1;i<=A;i++){const u=(i-.5)*D,g=way[K+i-1];way[K+i]=[g[0]+Math.sin(angle(u))*speedAt(u)*D,g[1]+Math.cos(angle(u))*speedAt(u)*D]}
      if(fixed){point[0]=s.spot.x+foot*s.body[0]*c+s.body[1]*e;point[1]=s.spot.z-foot*s.body[0]*e+s.body[1]*c}else{point[0]=own[0];point[1]=own[1]}
      const hit=Math.round((at-from)/D),old=line.map(q=>[...q]),at0=i=>[point[0]+way[i-hit+K][0],point[1]+way[i-hit+K][1]];
      // Earlier movement shifts gradually, so nobody has to turn back to find his run-up.
      const a=clamp(hit-K,0,n),z=clamp(hit+A,0,n),lead=[at0(a)[0]-old[a][0],at0(a)[1]-old[a][1]],tail=[at0(z)[0]-old[z][0],at0(z)[1]-old[z][1]],back=Math.round(2.4/D);
      for(let i=0;i<=n;i++){
        if(i<a){const w=m.dead?1:step(Math.min(0,a-back),a,i);line[i]=[old[i][0]+lead[0]*w,old[i][1]+lead[1]*w]}
        else if(i<=z)line[i]=at0(i);
        else{const w=fixed?1:1-step(z,z+back,i);line[i]=[old[i][0]+tail[0]*w,old[i][1]+tail[1]*w]}
      }
      // The joins are eased over a few tenths.
      const done=line.map(q=>[...q]);for(const q of [a,z])for(let i=Math.max(0,q-9);i<=Math.min(n,q+9);i++){if(Math.abs(i-hit)<7)continue;let x=0,y=0,sum=0;const r=Math.min(6,Math.abs(i-hit)-6);for(let k=-r;k<=r;k++){const g=done[clamp(i+k,0,n)];x+=g[0];y+=g[1];sum++}line[i]=[x/sum,y/sum]}
    });
    // A header is met at the end of a run towards the ball's fall, not by a last-moment dash.
    if(this.header){const line=raw[this.tracks.indexOf(this.shooter)],e=clamp(Math.round((this.release-from)/D),0,n),s=this.strikeSpot(),g=[s[0]-line[e][0],s[1]-line[e][1]];for(let i=0;i<=n;i++){const w=step(0,e,i);line[i]=[line[i][0]+g[0]*w,line[i][1]+g[1]*w]}}
    // Defending: the nearest man closes the ball down goal-side, checks at two metres and shows the
    // shooter one way; the next one covers behind his shoulder.
    const own=raw[this.tracks.indexOf(this.shooter)],end=clamp(Math.round((this.release-from)/D),0,n),gone=q=>Math.hypot(q[0]-own[end][0],q[1]-own[end][1]);
    this.tracks.map((t,k)=>[t,k]).filter(([t])=>t.side!==this.attack&&!t.keeper).sort((a,b)=>gone(raw[a[1]][end])-gone(raw[b[1]][end])).slice(0,2).forEach(([t,k],j)=>{
      const line=raw[k];if(gone(line[end])>(j?14:11))return;
      const lateral=line[end][1]<own[end][1]?-1:1,want=i=>{const o=own[Math.min(i,end)],x=104-o[0],z=34-o[1],l=Math.hypot(x,z)||1,d=j?5:2.1,s=(j?2.4:1)*lateral;return [o[0]+x/l*d-z/l*s*Math.sign(x||1),o[1]+z/l*d+x/l*s]};
      const shift=line.map((q,i)=>{if(i>end)return null;const w=step(end-Math.round(3/D),end-Math.round((j?.6:1)/D),i)*(j?.55:.85),g=want(i);return [(g[0]-q[0])*w,(g[1]-q[1])*w]});
      for(let i=end+1;i<=n;i++){const w=1-step(end,end+44,i);shift[i]=[shift[end][0]*w,shift[end][1]*w]}
      for(let i=0;i<=n;i++){let x=0,y=0;for(let q=-5;q<=5;q++){const g=shift[clamp(i+q,0,n)];x+=g[0]/11;y+=g[1]/11}line[i]=[line[i][0]+x,line[i][1]+y]}
    });
    // Nobody outruns a sprinter: where a run would be too fast he sets off from nearer.
    for(const line of raw)for(let i=n-1;i>=0;i--){const x=line[i][0]-line[i+1][0],y=line[i][1]-line[i+1][1],d=Math.hypot(x,y),top=7.4*D;if(d>top)line[i]=[line[i+1][0]+x/d*top,line[i+1][1]+y/d*top]}
  }
  // The ball is only ever moved by a boot: it rolls from touch to touch, quick at first and slowing,
  // and each touch falls on the beat where the right leg swings through.
  touches(){
    const D=.05,legs=this.legs=[],toe=(t,time)=>{const p=this.at(t,time),s=Math.sin(p.heading),c=Math.cos(p.heading),d=.42+.02*Math.min(6,p.speed);return V3(p.x+s*d-c*.13,.11,p.z+c*d+s*.13)};
    let ball=null,from=this.begin;
    const carry=(id,end,goal,clear=.3)=>{
      const t=this.by.get(id);if(!t||end<=from)return;ball??=toe(t,from);let last=from;
      const beats=[];for(let i=Math.ceil((from-this.begin)/D)+1;this.begin+i*D<end-clear;i++){const a=t.path[i-1],b=t.path[i];if(a&&b&&Math.floor(b.stride-.5)>Math.floor(a.stride-.5)&&this.begin+i*D-last>.38&&b.speed>.5){last=this.begin+i*D;beats.push(last)}}
      // The first touch waits for a boot too, unless he is standing on the ball already.
      let now=from;const stops=[...beats,end];
      for(const at of stops){const to=at===end&&goal?goal:toe(t,at);if(ball.distanceTo(to)<.22&&!(at===end&&goal)){legs.push({t0:now,t1:at,a:ball,b:ball});now=at;continue}legs.push({t0:now,t1:at,a:ball,b:to});ball=to;now=at;if(!(at===end&&goal))t.taps.push({at,ball:to.clone(),foot:1})}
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
      if(b&&!high&&!b.keeper){const q=(this.at(b,end).stride+.63)%1;b.taps.push({at:end,ball:to.clone(),foot:q<.35||q>.85?1:-1,soft:true})}
      if(b&&!high)carry(b.id,next.begin);
    });
  }
  strikeSpot(){
    // Where he stands so that boot or forehead meets the ball (contact point of the prepared move).
    const a=Math.atan2(this.end.x-this.start.x,this.end.z-this.start.z),[ox,oz]=this.header?[0,.4]:[-.19,.56];
    return [this.start.x-(ox*Math.cos(a)+oz*Math.sin(a)),this.start.z-(-ox*Math.sin(a)+oz*Math.cos(a))];
  }
  at(t,time){const i=clamp((time-this.begin)/.05,0,t.path.length-1.001),a=t.path[Math.floor(i)],b=t.path[Math.floor(i)+1],k=i%1;return {ax:lerp(a.ax,b.ax,k),az:lerp(a.az,b.az,k),ahead:lerp(a.ahead,b.ahead,k),across:lerp(a.across,b.across,k),x:lerp(a.x,b.x,k),z:lerp(a.z,b.z,k),speed:lerp(a.speed,b.speed,k),heading:lerp(a.heading,b.heading,k),stride:lerp(a.stride,b.stride,k)}}
  ball(time,rough=false){
    if(time>=this.release){
      const u=(time-this.release)/this.flight,p=this.start.clone().lerp(this.end,clamp(u,0,1));
      p.y+=Math.sin(Math.PI*clamp(u,0,1))*(this.header?.1:.12+this.end.distanceTo(this.start)*.016);
      if(this.kind==='save'&&time>this.meet){const s=time-this.meet,m=this.start.clone().lerp(this.end,(this.meet-this.release)/this.flight),side=Math.sign(this.end.z-34)||1;return V3(m.x-s*2.4,Math.max(.11,m.y+1.7*s-4.9*s*s),m.z+side*s*6)}
      if(u>1){const s=time-this.arrive;if(this.kind==='goal'){p.y=Math.max(.11,this.end.y-3.4*s*s);p.x-=Math.min(.55,s*.8)}else{p.x+=s*13;p.y=Math.max(.11,this.end.y+.6*s-4.9*s*s)}}
      return p;
    }
    if(!rough&&this.legs){const l=this.legs.findLast(q=>time>=q.t0)??this.legs[0],u=clamp((time-l.t0)/Math.max(.01,l.t1-l.t0),0,1),k=l.air===undefined?1-(1-u)**1.7:u,p=l.a.clone().lerp(l.b,k);p.y+=4*u*(1-u)*(l.air??0);return p}
    const m=this.moves.findLast(q=>time>=q.begin)??this.moves[0];
    const foot=id=>{const t=this.by.get(id);if(!t)return null;const p=this.spline(t,time);return V3(p[0],.11,p[1])};
    const spot=q=>V3(q[0],.11,q[1]);
    if(m===this.moves.at(-1)&&time>this.release-.9){const k=ease((time-this.release+.9)/.9),p=(foot(this.shooter.id)??this.start.clone()).lerp(this.start,k);if(this.header){const u=(time-this.release+.9)/.9;p.y=lerp(3.6,2.02,u)+Math.sin(u*Math.PI)*.5;p.x-=(1-u)*5;p.z+=(this.start.z<34?-1:1)*(1-u)*6}return p}
    if(time<m.release)return foot(m.source)??spot(m.from);
    if(time>m.land)return foot(m.receiver)??spot(m.to);
    const u=(time-m.release)/Math.max(.05,m.land-m.release),a=spot(m.from),b=spot(m.to),p=a.clone().lerp(b,u);
    p.y+=4*u*(1-u)*Math.max(0,a.distanceTo(b)-13)*.17;return p;
  }
  cut(f){return this.cuts.findLast(c=>f>=c.at)??this.cuts[0]}
  time(f){const c=this.cut(f);let s=f-c.at;for(const [a,b,v] of c.parts){const l=(b-a)/v;if(s<=l)return a+s*v;s-=l}return c.parts.at(-1)[1]}
}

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
    this.bodies=await Promise.all([0,1,2].map(i=>loader.loadAsync(`${this.assets}p${i}.glb`)));
    this.clips=new Map(this.bodies[0].animations.map(a=>[a.name,a]));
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
    this.script=new Script(clip);this.people?.forEach(p=>{this.scene.remove(p.root);p.mixer.uncacheRoot(p.mixer.getRoot())});this.dressed?.forEach(v=>v.dispose());this.dressed=[];const kits=clip.kits;
    const lum=c=>{const q=new T.Color('#'+c);return q.r*.3+q.g*.59+q.b*.11};
    const keeperKit=['f2b632','7d6bd6'],shorts=kits.map(k=>lum(k)>.35?'1a2233':'f2f3f5'),number=new Map();
    const patch=(n,ink)=>{const id=n+ink;if(!number.has(id))number.set(id,this.dressing(texture(canvas(256,256,(c,w)=>{c.font='900 190px "Avenir Next Condensed","Helvetica Neue",Arial';c.textAlign='center';c.textBaseline='middle';c.lineWidth=12;c.strokeStyle=ink==='#ffffff'?'rgba(0,0,0,.35)':'rgba(255,255,255,.55)';c.strokeText(n,w/2,w/2+8);c.fillStyle=ink;c.fillText(n,w/2,w/2+8)}))));return number.get(id)};
    const materials=new Map(),dye=(m,color)=>{const id=m.uuid+color;if(!materials.has(id)){const c=m.clone();c.color=new T.Color('#'+color);c.metalness=0;c.roughness=Math.max(.68,c.roughness);materials.set(id,c);this.dressed.push(c)}return materials.get(id)};
    this.people=this.script.tracks.map((t,i)=>{
      const body=this.bodies[Math.floor(noise(t.number+t.side*50,9)*2.999)],root=new T.Group(),model=clone(body.scene);root.add(model);
      const kit=t.keeper?keeperKit[t.side]:kits[t.side],pants=t.keeper?'20242c':shorts[t.side];
      model.traverse(o=>{if(!o.isMesh)return;o.castShadow=true;o.receiveShadow=true;o.frustumCulled=false;const n=o.material.name;
        if(/^Football shirt$/.test(n))o.material=dye(o.material,kit);else if(/shorts/.test(n))o.material=dye(o.material,pants);else if(/collar/.test(n))o.material=dye(o.material,lum(kit)>.5?'2a2f3a':'f5f5f5');else if(/socks/.test(n))o.material=dye(o.material,kit);else if(/Hair|hair/.test(n)){o.material.transparent=false;o.material.alphaTest=.45;o.material.side=T.DoubleSide}});
      const chest=model.getObjectByName('Spine2'),g=new T.CylinderGeometry(.17,.17,.26,14,1,true,Math.PI-.86,1.72),tag=new T.Mesh(g,new T.MeshStandardMaterial({map:patch(String(t.number),lum(kit)>.42?'#10151f':'#ffffff'),transparent:true,roughness:.8,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-4}));
      model.updateMatrixWorld(true);tag.applyMatrix4(new T.Matrix4());const holder=new T.Group();holder.position.set(0,1.31,-.005);holder.scale.set(1,1,.86);holder.add(tag);model.add(holder);model.updateMatrixWorld(true);chest.attach(holder);
      const mixer=new T.AnimationMixer(model),actions=new Map();for(const [name,c] of this.clips){const a=mixer.clipAction(c);a.enabled=true;a.setEffectiveWeight(0);a.play();actions.set(name,a)}
      root.scale.setScalar(.985+noise(t.number,t.side+7)*.06);this.scene.add(root);return {t,root,mixer,actions,legs:['Left','Right'].map(n=>({up:model.getObjectByName(n+'UpLeg'),low:model.getObjectByName(n+'Leg'),foot:model.getObjectByName(n+'Foot'),toe:model.getObjectByName(n+'ToeBase'),shift:V3(),lock:null})),undo:[],arms:['Left','Right'].map(n=>['Arm','ForeArm','Hand'].map(k=>model.getObjectByName(n+k))),body:{spine:['Spine','Spine1','Spine2'].map(n=>model.getObjectByName(n)).filter(Boolean),neck:model.getObjectByName('Neck'),head:model.getObjectByName('Head')},bones:{feet:['LeftFoot','RightFoot','LeftLeg','RightLeg','LeftHand','RightHand','Hips','Head'].map(n=>model.getObjectByName(n)).filter(Boolean),hands:['LeftHand','RightHand'].map(n=>model.getObjectByName(n)),hips:model.getObjectByName('Hips'),head:model.getObjectByName('Head')}};
    });
    const c=this.boardCanvas.getContext('2d'),A='#'+kits[this.script.attack];c.fillStyle='#0a0f18';c.fillRect(0,0,1024,64);c.font='800 40px "Helvetica Neue",Arial';c.textBaseline='middle';
    c.fillStyle='#e9edf2';c.fillText('TOUCHLINE',40,34);c.fillStyle=A;c.fillRect(330,0,360,64);c.fillStyle=lum(kits[this.script.attack])>.5?'#10151f':'#ffffff';c.fillText('TOUCHLINE',392,34);c.fillStyle='#8fa0b3';c.fillText('TOUCHLINE',740,34);this.boardMap.needsUpdate=true;this.lens.uniforms.tint.value.set(A).convertLinearToSRGB();
    this.fascia.forEach(m=>m.material.color.set(A).multiplyScalar(.45));
    const tint=new T.Color();this.crowd.forEach((m,k)=>{m.userData.list.forEach((q,i)=>{const r=noise(i,k+5);tint.set(r<.3?A:r<.42?'#c9ccd0':r<.8?'#2a2e36':r<.9?'#5b4a3c':'#394a63').multiplyScalar((.16+noise(i,k+8)*.42)*(q[1]>13?.62:1));m.setColorAt(i,tint)});m.instanceColor.needsUpdate=true});
    this.paperTint=[A,'#ffffff','#f5c842'];for(let i=0;i<this.paper.count;i++)this.paper.setColorAt(i,tint.set(this.paperTint[i%3]));this.paper.instanceColor.needsUpdate=true;
    this.length=this.script.length;return this;
  }
  // Where the hands are, from the feet, at one moment of a prepared move: the keeper meets the ball exactly.
  hands(p,name,seconds){
    for(const [n,a] of p.actions){a.setEffectiveWeight(n===name?1:0);if(n===name)a.time=seconds}
    p.mixer.update(0);p.root.position.set(0,0,0);p.root.rotation.z=0;p.root.rotation.y=this.script.at(p.t,this.script.meet).heading;p.root.updateMatrixWorld(true);
    return p.bones.hands.reduce((s,b)=>s.add(b.getWorldPosition(V3())),V3()).multiplyScalar(.5);
  }
  pose(p,time){
    const S=this.script,q=S.at(p.t,time),w=new Map(),play=(name,seconds,weight)=>w.set(name,[seconds,weight]);
    let y=0,x=q.x,z=q.z,act=0,roll=0;const after=time-S.arrive;
    if(p.t===S.shooter){
      if(S.header){const s=time-S.release+.5;act=step(0,.12,s)*(1-step(.85,1.1,s));if(act>0)play('Jumping header',clamp(s,0,1.09),act)}
      if(S.kind==='goal'&&after>2.05){const u=after-2.05,k=step(0,.25,u);play('Siu celebration',clamp(u,0,1.9),k);act=Math.max(act,k)}
      else if(S.kind!=='goal'&&after>.35){const k=step(.35,.8,after);play('Cry',Math.min(1.2,after*.6),k);act=Math.max(act,k)}
    }else if(p.t===S.keeper){
      const reach=S.end.z-z,low=S.end.y<.72,side=reach>0?'left':'right';
      // He faces the ball, up the pitch: his left is towards greater z.
      const name=`Goalkeeper ${low?'low ':''}dive ${side}`;
      const h=S.end.y,contact=low?lerp(.68,.36,clamp((h-.2)/.4,0,1)):h>1.5?lerp(.5,.38,clamp((h-1.5)/.3,0,1)):lerp(.66,.5,clamp((h-1)/.5,0,1));
      // He reacts to the strike: a close shot leaves him less time, so the same dive is quicker.
      const start=Math.max(S.meet-contact,S.release-.04),s=time<S.meet?(time-start)*contact/Math.max(.12,S.meet-start):time-S.meet+contact;
      if(Math.abs(reach)<.45&&S.kind==='save'&&!low){S.caught=true;act=step(-.05,.12,s-contact+.25);play('Goalkeeper catch',clamp(s-contact+.18,0,.88),act)}
      else if(s>0){act=step(0,.12,s);play(name,Math.min(s,1.02),act);const arm=p.arm??=this.hands(p,name,contact),k=ease(s/contact);
        if(S.kind==='save'){const m=S.start.clone().lerp(S.end,(S.meet-S.release)/S.flight),at=S.at(p.t,S.meet);x=lerp(x,m.x+.12-arm.x,k);z=lerp(z,m.z-arm.z,k);y=clamp(m.y-arm.y,-.35,.6)*k*(1-step(contact+.05,contact+.4,s))}
        else{z+=Math.sign(reach)*Math.max(-.3,Math.min(Math.abs(reach)*.62,Math.abs(reach)-1.25))*k;x=lerp(x,104.1,k)}
        y-=.3*step(contact+.22,contact+.55,s);roll=(side==='left'?-1:1)*(low?.2:.36)*step(contact+.1,contact+.5,s)}
      if(act<1){const ready=step(S.release-1.4,S.release-.8,time)*(1-act);if(ready>0){play('Goalkeeper ready',time%.9,ready);act+=ready}}
    }else if(S.kind==='goal'&&after>.35&&p.t.side===S.attack){const k=step(.35,.8,after)*(1-step(1.5,3.5,q.speed));if(k>0){play('Cheer',(time+noise(p.t.number,1))%this.clips.get('Cheer').duration,k);act=k}}
    // Legs by direction: forwards, backwards or sideways, all on the same beat.
    const rest=1-act,D=n=>this.clips.get(n).duration,add=(n,s,v)=>{if(v>.002)w.set(n,[s,v])};
    const move=step(.05,.9,q.speed),run=step(1.8,3.1,q.speed),size=Math.max(.01,Math.abs(q.ahead)+Math.abs(q.across)),front=Math.max(0,q.ahead)/size,back=Math.max(0,-q.ahead)/size,cross=Math.abs(q.across)/size;
    const beat=(n,o)=>((q.stride+o)%1)*D(n)*.9999;
    add('Run',beat('Run',.63),rest*move*run*(front+back*.3+cross*.6));add('Walk',beat('Walk',.53),rest*move*(1-run)*front);
    add('Walk backwards',beat('Walk backwards',.5),rest*move*(back*(1-run*.3)));add(q.across>0?'Strafe left':'Strafe right',beat('Strafe left',.5),rest*move*cross*(1-run*.6));
    add('Idle',(time+noise(p.t.number,2)*3)%D('Idle'),rest*(1-move));
    for(const [n,a] of p.actions){const v=w.get(n);a.setEffectiveWeight(v?v[1]:0);if(v)a.time=v[0]}
    for(const [bone,rest] of p.undo.splice(0).reverse())bone.quaternion.copy(rest);
    for(const l of p.legs)if(l.rest){l.up.quaternion.copy(l.rest[0]);l.low.quaternion.copy(l.rest[1]);l.foot.quaternion.copy(l.rest[2]);l.rest=null}
    p.mixer.update(0);
    // The strike rules the body from the last step of the run-up to the landing after it.
    const s=p.t.strikes.find(v=>time>v.at+technique[v.name].from&&time<v.at+technique[v.name].to);p.strike=null;
    if(s){const m=technique[s.name],u=time-s.at,k=step(m.from,m.full,u)*(1-step(m.hold,m.to,u));p.strike={s,m,u,k,body:curve(m.body,u)};q.heading+=wrap(s.heading+s.foot*p.strike.body[1]*Math.PI/180-q.heading)*k;act=Math.max(act,k)}
    p.root.position.set(x,y,z);p.root.rotation.set(0,q.heading,roll,'YXZ');p.now=[q,act];
    if(p.t===S.keeper&&time>S.release){p.root.updateMatrixWorld(true);const low=Math.min(...p.bones.feet.map(b=>b.getWorldPosition(V3()).y));if(low<.09)p.root.position.y+=.09-low}
  }
  // Weight and balance on top of the prepared moves. A body leans the way it accelerates (the pull of
  // the push-off and gravity must pass through the feet), into its turns, and forward with speed;
  // it waits on bent knees; chest and eyes follow the ball. `act` is how much a prepared move rules.
  balance(p,q,act,time,ball){
    const B=p.body,free=1-act,sin=Math.sin(q.heading),cos=Math.cos(q.heading),G=9.81;
    const push=(q.ax*sin+q.az*cos)/G,side=(q.ax*cos-q.az*sin)/G,run=step(1.6,5.5,q.speed),still=1-step(.3,2.2,q.speed),guard=!p.t.keeper&&p.t.side!==this.script.attack&&ball?(1-step(5,10,Math.hypot(ball.x-q.x,ball.z-q.z)))*(1-step(3,4.6,q.speed)):0,close=p.t.taps.length&&p.t.taps.some(v=>Math.abs(v.at-time)<.7)?1:0;
    const lean=clamp(push*.8,-.22,.3)*free,bank=clamp(side*.85,-.34,.34)*free;
    p.root.rotation.set(lean*.55,q.heading,p.root.rotation.z-bank,'YXZ');
    // The hips sink on bent knees; the feet are put back on the grass by plant().
    const ready=p.t.keeper?0:1,breath=Math.sin(time*1.9+noise(p.t.number,6)*6)*.006;
    p.sink=free*ready*(.12*guard+.045*close+.055*still+.05*Math.abs(push)+.05*Math.abs(side)+.02*run)+breath*still*free;
    p.root.position.y-=p.sink;
    const at=p.root.position,view=ball?Math.atan2(ball.x-at.x,ball.z-at.z)-q.heading:0,turn=((view+Math.PI*5)%(Math.PI*2))-Math.PI,far=ball?Math.hypot(ball.x-at.x,ball.z-at.z):20;
    const look=clamp(turn,-1.25,1.25)*(Math.abs(turn)>2.4?.35:1),down=far<3?.26:far<8?.12:.02,k=.35+.65*free;
    // World-independent small turns, shared along the spine so nothing kinks.
    const bend=(bone,x,y)=>{if(!bone)return;p.undo.push([bone,bone.quaternion.clone()]);bone.quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(x,y,0,'YXZ')))};
    const stoop=free*(.24*guard+.1*close+.1*still*ready+.13*run+Math.max(0,lean)*.35)/3;
    if(p.strike)this.swing(p,ball);
    for(const s of B.spine)bend(s,stoop,look*.16*k);
    bend(B.neck,-stoop*.9+down*.35,look*.22*k);bend(B.head,-stoop*1.6+down*.55,look*.28*k);
  }
  // Trunk, shoulders and arms of a strike.
  swing(p){
    const {s,m,u,k,body}=p.strike,[height,,back,over,twist]=body,f=s.foot,h=s.heading,G=Math.PI/180;p.root.updateMatrixWorld(true);
    const ahead=V3(Math.sin(h),0,Math.cos(h)),out=V3(Math.cos(h)*f,0,-Math.sin(h)*f),hips=p.bones.hips;
    const spin=(bone,axis,a)=>{const w=bone.parent.getWorldQuaternion(new T.Quaternion()),q=new T.Quaternion().setFromAxisAngle(axis,a);bone.quaternion.premultiply(w.clone().invert().multiply(q).multiply(w));bone.updateMatrixWorld(true)};
    for(const b of [hips,...p.arms.flat()])p.undo.push([b,b.quaternion.clone()]);for(const b of p.body.spine)p.undo.push([b,b.quaternion.clone()]);
    p.root.position.y+=(height*p.root.scale.x-hips.getWorldPosition(V3()).y)*k;p.root.updateMatrixWorld(true);
    // Leaning back is a turn about the sideways axis; leaning over the standing leg one about the line of the kick.
    const across=V3(Math.cos(h),0,-Math.sin(h));spin(hips,across,-back*G*k*.6);spin(hips,ahead,-over*f*G*k*.55);
    for(const b of p.body.spine){spin(b,V3(0,1,0),twist*f*G*k/3);spin(b,across,-back*G*k*.4/3);spin(b,ahead,-over*f*G*k*.45/3)}
    const aim=(bone,tip,to,w)=>{const a=tip.getWorldPosition(V3()).sub(bone.getWorldPosition(V3())).normalize(),q=new T.Quaternion().slerp(new T.Quaternion().setFromUnitVectors(a,to),w),o=bone.parent.getWorldQuaternion(new T.Quaternion());bone.quaternion.premultiply(o.clone().invert().multiply(q).multiply(o));bone.updateMatrixWorld(true)};
    // p.arms: left, right. The arm of the standing side balances the kicking leg.
    [[f>0?0:1,m.arm,1],[f>0?1:0,m.near,-1]].forEach(([i,rows,way])=>{const [o,y,z]=curve(rows,u),[upper,fore,hand]=p.arms[i],to=ahead.clone().multiplyScalar(z).addScaledVector(out,o*way).setY(y).normalize();aim(upper,fore,to,k*.95);aim(fore,hand,to.clone().addScaledVector(ahead,.35).normalize(),k*.7)});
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
    const air=p.t===S.keeper&&time>S.release-.1||p.t===S.shooter&&S.header&&Math.abs(time-S.release)<.7;
    p.root.updateMatrixWorld(true);
    p.legs.forEach((l,i)=>{
      const n=l.foot.getWorldPosition(V3()),hit=p.strike,keep=()=>{l.rest=[l.up.quaternion.clone(),l.low.quaternion.clone(),l.foot.quaternion.clone()]};
      const bent=()=>{const a=l.up.getWorldPosition(V3()),b=l.low.getWorldPosition(V3()),d=n.clone().sub(a).normalize();b.sub(a);return b.addScaledVector(d,-b.dot(d)).normalize()},toes=()=>l.toe.getWorldPosition(V3()).sub(n).normalize();
      if(hit&&hit.k>.01){
        const {s,m,u,k}=hit,kicks=(i===1)===(s.foot>0),[o,y,f]=curve(kicks?m.kick:m.stand,u),h=s.heading,ahead=V3(Math.sin(h),0,Math.cos(h)),out=V3(Math.cos(h)*s.foot,0,-Math.sin(h)*s.foot);
        const goal=s.ball.clone().setY(y).addScaledVector(out,o).addScaledVector(ahead,f),inside=m===technique.pass,pole=bent().lerp(ahead.clone().addScaledVector(out,kicks?(inside?-.75:-.22):.12).normalize(),k).normalize();
        const turned=kicks&&inside?step(-.24,-.1,u)*(1-step(.12,.32,u)):0,heel=kicks?0:step(.14,.3,u),flat=ahead.clone().multiplyScalar(1-turned*.85).addScaledVector(out,-turned).normalize().setY(-.45*(1-turned*.7)-heel*.7).normalize();
        keep();const was=toes();l.lock=null;l.shift.set(0,0,0);goal.lerp(n,1-k);
        if(kicks&&!inside){this.reach(l,goal,pole,null,curve(m.foot,u)[0]*Math.PI/180);if(k<1){const now=l.toe.getWorldPosition(V3()).sub(l.foot.getWorldPosition(V3())).normalize(),w=l.foot.parent.getWorldQuaternion(new T.Quaternion()),q=new T.Quaternion().slerp(new T.Quaternion().setFromUnitVectors(now,was),1-k);l.foot.quaternion.premultiply(w.clone().invert().multiply(q).multiply(w))}}
        else this.reach(l,goal,pole,was.lerp(flat,k));
        return;
      }
      // Small touches: the free foot really goes to the ball, meets it and lets it go.
      const tap=air?null:p.t.taps.find(v=>Math.abs(v.at-time)<.17&&(v.foot>0)===(i===1));
      if(tap){
        const k=1-step(.03,.17,Math.abs(tap.at-time)),h=p.now[0].heading,d=tap.ball.clone().sub(p.root.position).setY(0),ahead=tap.soft&&d.lengthSq()>.01?d.normalize():V3(Math.sin(h),0,Math.cos(h));
        const goal=tap.ball.clone().addScaledVector(ahead,-.17-(tap.soft?Math.max(0,time-tap.at)*1.1:0)).setY(tap.soft?.15:.14);keep();l.lock=null;l.shift.set(0,0,0);
        this.reach(l,goal.lerp(n,1-k),bent(),toes().lerp(ahead.clone().setY(-.5).normalize(),k*.7));return;
      }
      if(fresh||air){l.lock=null;l.shift.set(0,0,0);if(air)return}
      n.y+=p.sink;const down=n.y<(l.lock?.15:.125)*p.root.scale.x;
      if(down&&l.lock&&l.lock.distanceTo(n)>.42)l.lock=null;
      if(down){l.lock??=n.clone().add(l.shift);l.shift.copy(l.lock).sub(n).setY(0)}
      else{l.lock=null;l.shift.multiplyScalar(Math.exp(-dt/.07))}
      if(l.shift.lengthSq()+p.sink*p.sink<1e-6)return;
      l.rest=[l.up.quaternion.clone(),l.low.quaternion.clone(),l.foot.quaternion.clone()];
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
      for(const p of this.people){if(p.t===S.shooter)continue;const bx=p.root.position.x-cam.x,bz=p.root.position.z-cam.z,u=(bx*ax+bz*az)/l;if(u<l&&Math.abs(bx*az-bz*ax)/l<.8)p.root.visible=false}}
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
