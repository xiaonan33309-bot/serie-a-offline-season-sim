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
import {Body} from './body.js';

const V3=(x,y,z)=>new T.Vector3(x,y,z),lerp=(a,b,k)=>a+(b-a)*k,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const ease=k=>{k=clamp(k,0,1);return k*k*(3-2*k)},step=(a,b,v)=>ease((v-a)/(b-a));
const noise=(i,k)=>{const v=Math.sin(i*127.1+k*311.7)*43758.5453;return v-Math.floor(v)};
const canvas=(w,h,draw)=>{const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);return c};
const texture=(c,srgb=true)=>{const t=new T.CanvasTexture(c);if(srgb)t.colorSpace=T.SRGBColorSpace;t.anisotropy=8;return t};

// A smooth way through timed values: keys are [time, a, b, …].
const flow=(keys,t)=>{
  const n=keys.length;if(t<=keys[0][0]){const a=keys[0],b=keys[1],d=b[0]-a[0];return a.slice(1).map((v,i)=>v+(b[i+1]-v)/d*(t-a[0]))}
  let j=1;while(j<n-1&&t>keys[j][0])j++;const a=keys[j-1],b=keys[j],o=keys[j-2]??a,e=keys[j+1]??b,d=b[0]-a[0],k=Math.min(1,(t-a[0])/d),k2=k*k,k3=k2*k,m=(p,q,i)=>q===p?0:(q[i]-p[i])/(q[0]-p[0])*d;
  return a.slice(1).map((v,i)=>{i++;return (2*k3-3*k2+1)*v+(k3-2*k2+k)*m(o,b,i)+(3*k2-2*k3)*b[i]+(k3-k2)*m(a,e,i)});
};
// The same without ever overshooting: what stands still between two moments stands still.
const glide=(keys,t)=>{
  const n=keys.length;if(t<=keys[0][0])return keys[0].slice(1);if(t>=keys[n-1][0])return keys[n-1].slice(1);
  let j=1;while(t>keys[j][0])j++;const a=keys[j-1],b=keys[j],o=keys[j-2],e=keys[j+1],d=b[0]-a[0],k=(t-a[0])/d,k2=k*k,k3=k2*k;
  return a.slice(1).map((v,i)=>{i++;const m=(b[i]-v)/d,l=o?(v-o[i])/(a[0]-o[0]):m,r=e?(e[i]-b[i])/(e[0]-b[0]):m,h=(p,q)=>p*q<=0?0:2*p*q/(p+q);return (2*k3-3*k2+1)*v+(k3-2*k2+k)*h(l,m)*d+(3*k2-2*k3)*b[i]+(k3-k2)*h(m,r)*d});
};
// A ball on grass. Struck, it slides and the turf brakes it hard until it rolls; rolling, it hardly slows (FIFA ball roll
// test: 4 to 8 metres from 3.2 m/s). `spin` is how fast it was rolling already. How far it is after t seconds, and how fast.
const SLIDE=4.6,ROLL=1.15;
const rolled=(v,spin,t)=>{
  const r=(5*v+2*spin)/7,a=v>r?-SLIDE:SLIDE,s=Math.abs(v-r)/SLIDE;if(t<s)return [v*t+a*t*t/2,v+a*t];
  const u=Math.min(t-s,Math.max(0,r)/ROLL);return [v*s+a*s*s/2+r*u-ROLL*u*u/2,Math.max(0,r-ROLL*(t-s))];
};
// The speed it has to be struck at to be `d` metres on after T seconds.
const strike=(d,spin,T)=>{let lo=0,hi=60;for(let i=0;i<30;i++){const v=(lo+hi)/2;rolled(v,spin,T)[0]<d?lo=v:hi=v}return hi};
// Taking a man on, seconds from the decisive touch, metres ahead and to the side he goes past on. `me` the dribbler, `him`
// the defender. `first` is the touch that sets the ball rolling for it, `hold` the ball while a boot is on it; in between
// it rolls by itself. `near` and `far` are his feet, the one on the side he leaves by and the other: ahead, across, height
// of the sole, which way it points and how far the toes hang. `body` is height of the hips, bend, lean, turn, arms out.
const TRICKS={
  // Ronaldo's way: the ball rolls on untouched while each foot in turn goes round the front of it from the inside out, hips
  // low, the shoulder dropping over the foot that lands; then off that foot the other way with the outside of the boot.
  stepover:{me:[[-3,-14.6,0],[-2,-9,0],[-1.45,-6.05,0],[-1.2,-4.8,0],[-1,-3.87,0],[-.8,-3.01,0],[-.7,-2.6,0],[-.53,-1.96,.02],[-.4,-1.51,.05],[-.26,-1.06,.01],[-.13,-.68,-.08],[-.04,-.41,-.13],[.04,-.17,-.1],[.14,.2,.03],[.3,.98,.36],[.5,2.1,.8],[.8,4,1.32],[1.2,6.85,1.62],[1.8,11.3,1.75],[3,20.6,1.8]],
    him:[[-3,-.4,1.3],[-2.2,-1.1,.5],[-1.4,-.6,.1],[-.8,.25,.12],[-.45,.72,.16],[-.2,.98,-.05],[.05,1.15,-.5],[.3,1.3,-.82],[.55,1.5,-.62],[.9,2.4,-.2],[1.4,5.3,.4],[2,9.4,.9],[3,16.6,1.2]],
    first:[-1,-3.287,0],hold:[[.04,.12,0]],
    near:[[-1.45,-6.75,.12,.02,0,.6],[-1.3,-6.1,.1,.3,0,.6],[-1.1,-4.35,.05,.1,0,.1],[-1,-3.59,.03,.03,.05,.05],[-.93,-3.24,.17,0,.05,0],[-.78,-3.24,.17,0,.05,0],[-.7,-3.24,.17,0,.05,.6],[-.62,-2.62,.0,.15,0,.55],[-.56,-1.95,-.17,.17,.08,.3],[-.505,-1.4,-.15,.17,.2,.15],[-.455,-1.08,.07,.15,.32,.1],[-.42,-1.04,.25,.07,.3,.1],[-.39,-1.05,.33,0,.25,0],[-.2,-1.05,.33,0,.25,0],[-.11,-1.05,.33,0,.2,.6],[-.04,-.62,.06,.1,-.1,.5],[.04,-.12,-.09,.04,-.35,.35],[.1,.32,.12,.07,-.1,.2],[.17,.8,.3,0,.45,0],[.28,.8,.3,0,.45,0],[.36,.8,.3,0,.45,.7],[.48,1.55,.6,.3,.4,.8],[.62,3.2,1.2,.12,.3,.1]],
    far:[[-1.45,-5.6,-.12,0,0,0],[-1.3,-5.6,-.12,0,0,0],[-1.2,-5.6,-.12,0,0,.6],[-1.06,-4.7,-.12,.28,0,.8],[-.94,-3.9,-.12,.28,0,.8],[-.8,-2.75,-.2,.12,0,.1],[-.7,-2.1,-.26,0,-.1,0],[-.5,-2.1,-.26,0,-.1,0],[-.4,-2.1,-.26,0,-.05,.65],[-.34,-1.6,-.03,.15,0,.55],[-.285,-1.05,.17,.17,-.08,.3],[-.23,-.54,.15,.17,-.2,.15],[-.18,-.27,-.1,.15,-.32,.1],[-.145,-.23,-.34,.07,-.32,.1],[-.12,-.24,-.42,0,-.3,0],[.06,-.24,-.42,0,-.3,0],[.16,-.24,-.42,0,-.1,.75],[.26,.55,-.05,.3,.3,.9],[.36,1.5,.4,.2,.4,.3],[.45,2.15,.7,0,.4,0],[.62,2.15,.7,0,.4,0]],
    body:[[-1.45,.9,.1,0,0,.1],[-1,.87,.16,0,0,.2],[-.7,.84,.26,0,0,.35],[-.52,.81,.3,.02,-.12,.5],[-.39,.8,.3,.15,.16,.55],[-.27,.81,.3,.02,.1,.5],[-.12,.78,.32,-.24,-.24,.6],[.02,.77,.36,-.16,-.05,.6],[.16,.8,.42,.12,.35,.45],[.34,.84,.34,.12,.4,.25],[.62,.89,.2,.03,.25,.05]]},
  // Zidane's: the sole kills the ball and draws it back, he turns his back on the man over that foot, and the other sole takes
  // the ball round with him and lets it go ahead as he comes out of the turn.
  roulette:{me:[[-3,-13.6,0],[-2,-8.2,0],[-1.45,-5.35,0],[-1.2,-4.15,0],[-1,-3.26,0],[-.93,-2.97,0],[-.7,-2.15,0],[-.42,-1.32,.02],[-.34,-1.12,.03],[-.26,-.95,.04],[-.12,-.72,.06],[-.02,-.58,.13],[.1,-.35,.32],[.2,-.02,.54],[.3,.45,.76],[.45,1.3,1.02],[.7,2.95,1.22],[1.1,5.75,1.3],[1.7,10.2,1.3],[3,19.8,1.3]],
    him:[[-3,-.2,1.2],[-2.2,-1,.5],[-1.4,-.35,.1],[-.8,.3,0],[-.4,.52,-.05],[0,.48,-.25],[.3,.55,-.42],[.6,.8,-.35],[1,2.3,.1],[1.5,5.2,.6],[2.1,9.4,.9],[3,15.8,1]],
    first:[-1,-2.71,0],hold:[[-.42,-1,0],[-.34,-.83,.01],[-.27,-.79,.02],[-.19,-.85,.04],[-.11,-.94,.07],[-.02,-1,.15],[.06,-.93,.36],[.14,-.68,.64],[.21,-.33,.89],[.28,.1,1.08]],
    near:[[-1.45,-6,.12,.02,0,.6],[-1.3,-5.4,.1,.3,0,.6],[-1.1,-3.7,.05,.1,0,.1],[-1,-3.01,.03,.03,.05,.05],[-.93,-2.68,.17,0,.05,0],[-.78,-2.68,.17,0,.05,0],[-.7,-2.68,.17,0,.05,.6],[-.6,-1.8,.2,.16,.1,.5],[-.5,-1.14,.31,0,.25,0],[-.24,-1.14,.31,0,.4,.1],[-.14,-1.14,.31,0,.7,.6],[-.08,-1.2,.27,.26,1.6,.5],[-.02,-1.14,.15,.22,2.5,.4],[.06,-1.07,.36,.22,3.5,.45],[.14,-.82,.64,.22,4.4,.5],[.21,-.47,.89,.22,5.1,.5],[.27,-.1,1.06,.24,5.6,.5],[.36,.6,.86,.13,6.1,.2],[.43,1.2,.78,0,6.28,0],[.53,1.2,.78,0,6.28,0],[.62,1.2,.78,0,6.28,.7]],
    far:[[-1.45,-4.95,-.12,0,0,0],[-1.3,-4.95,-.12,0,0,0],[-1.2,-4.95,-.12,0,0,.6],[-1.06,-4.1,-.12,.28,0,.8],[-.94,-3.3,-.12,.28,0,.8],[-.8,-2.2,-.18,.12,0,.1],[-.72,-1.86,-.2,0,.1,0],[-.58,-1.86,-.2,0,.1,0],[-.51,-1.86,-.2,0,.15,.6],[-.42,-1.15,0,.22,.35,.1],[-.34,-.98,.01,.22,.6,.2],[-.27,-.94,.02,.22,.95,.3],[-.19,-1,.04,.22,1.4,.35],[-.12,-1.02,.06,.25,1.9,.3],[-.05,-.52,.08,.03,2.4,.1],[-.02,-.48,.07,0,2.6,.05],[.08,-.48,.07,0,3.6,.2],[.18,-.48,.07,0,4.8,.35],[.26,-.48,.07,0,5.4,.8],[.38,.45,.6,.32,6.2,.9],[.5,1.7,1.15,.16,6.28,.2],[.6,2.65,1.25,0,6.28,0]],
    face:[[-1.45,0],[-.5,0],[-.42,.28],[-.27,.95],[-.12,1.95],[0,3],[.12,4.15],[.22,5.05],[.32,5.8],[.46,6.25],[.62,6.283]],
    body:[[-1.45,.9,.1,0,0,.1],[-1,.87,.16,0,0,.2],[-.7,.84,.2,0,0,.35],[-.42,.84,.14,.05,.15,.6],[-.2,.83,.2,.06,.25,.75],[0,.81,.26,.05,.25,.75],[.15,.82,.28,.05,.25,.65],[.3,.84,.3,.03,.12,.4],[.62,.89,.2,0,0,.05]]},
  // Ronaldinho's: one foot, one touch. The outside of the boot takes the ball away to one side, hips and shoulders going with
  // it, he hops on the standing foot, the boot slips round behind the ball and the inside whips it back across him.
  elastico:{me:[[-3,-12.9,0],[-2,-7.7,0],[-1.45,-5,0],[-1.2,-3.95,0],[-1,-3.2,0],[-.84,-2.72,0],[-.77,-2.51,0],[-.54,-1.79,0],[-.32,-1.17,-.02],[-.18,-.8,-.09],[-.06,-.52,-.21],[.03,-.33,-.3],[.11,-.15,-.27],[.18,0,-.1],[.25,.22,.08],[.38,.8,.45],[.54,1.66,.9],[.84,3.5,1.4],[1.2,6.25,1.68],[1.8,10.7,1.78],[3,20,1.8]],
    him:[[-3,-.3,-1.2],[-2.2,-1,-.5],[-1.4,-.4,-.1],[-.8,.35,0],[-.4,.7,-.05],[-.15,.9,-.25],[.05,1.05,-.7],[.25,1.2,-1.05],[.55,1.45,-.95],[.9,2.4,-.5],[1.4,5.3,.2],[2,9.4,.9],[3,16.5,1.2]],
    first:[-.84,-2.337,-.02],hold:[[-.18,-.42,-.02],[-.12,-.28,-.12],[-.05,-.12,-.38],[.01,0,-.5],[.06,.07,-.57],[.11,.17,-.47],[.17,.36,-.12]],
    near:[[-1.45,-5.7,.12,0,0,0],[-1.3,-5.35,.12,.05,0,.7],[-1.12,-4.2,.1,.3,0,.8],[-.95,-3.1,.04,.12,0,.1],[-.84,-2.64,.02,.03,.05,.05],[-.77,-2.4,.16,0,.05,0],[-.62,-2.4,.16,0,.05,0],[-.54,-2.4,.16,0,.05,.6],[-.43,-1.4,.16,.14,.05,.4],[-.32,-.85,.2,0,.05,0],[-.13,-.85,.2,0,.05,.05],[-.09,-.85,.2,0,.05,.6],[-.02,-.5,.19,.05,.1,.3],[.04,-.26,.18,0,.15,0],[.16,-.26,.18,0,.15,.05],[.26,-.26,.18,0,.3,.75],[.37,.7,.5,.3,.45,.9],[.48,1.75,.95,.12,.4,.1],[.54,2.05,1.05,0,.4,0],[.62,2.05,1.05,0,.4,0]],
    far:[[-1.45,-5.2,-.1,.3,0,.7],[-1.28,-3.85,-.12,.08,0,.1],[-1.18,-3.55,-.13,0,0,0],[-1.02,-3.55,-.13,0,0,0],[-.94,-3.45,-.13,.03,0,.7],[-.8,-2.6,-.14,.24,0,.7],[-.64,-1.65,-.18,.1,0,.1],[-.55,-1.42,-.18,0,0,0],[-.4,-1.42,-.18,0,0,0],[-.32,-1.42,-.18,0,.05,.6],[-.24,-.82,.06,.08,.25,.45],[-.18,-.57,.13,.03,.4,.35],[-.12,-.43,.03,.03,.4,.35],[-.05,-.27,-.23,.03,.35,.35],[.0,-.18,-.36,.04,.15,.3],[.035,-.19,-.52,.14,-.1,.2],[.07,-.1,-.73,.09,-.4,.1],[.11,.01,-.65,.03,-.5,.05],[.17,.2,-.31,.03,-.4,.1],[.24,.58,.08,.08,.1,.15],[.31,.95,.33,0,.4,0],[.41,.95,.33,0,.4,0],[.49,.95,.33,0,.4,.7],[.62,2.1,.8,.3,.4,.8]],
    body:[[-1.45,.9,.1,0,0,.1],[-.84,.87,.16,0,0,.2],[-.54,.85,.22,0,0,.4],[-.32,.83,.24,0,-.05,.6],[-.18,.81,.26,-.1,-.2,.7],[-.02,.79,.3,-.27,-.38,.8],[.07,.78,.32,-.22,-.25,.75],[.17,.78,.36,.03,.1,.6],[.28,.81,.4,.14,.38,.45],[.4,.86,.3,.08,.35,.2],[.62,.89,.2,.03,.25,.05]]},
  // Rolled up the calf with one foot, flicked over both heads with the heel of the other.
  rainbow:{me:[[-3,-13.2,0],[-2,-8.4,0],[-1.2,-4.9,0],[-.6,-2.45,0],[-.2,-.95,0],[0,-.2,.08],[.3,.95,.55],[.6,2.35,.9],[1,4.5,.75],[1.5,7.2,.35],[2.2,11.8,.2],[3,17.6,.2]],
    him:[[-3,0,1.2],[-2.2,-1,.5],[-1.4,-.5,.1],[-.8,.35,0],[-.4,.95,-.05],[0,1.35,-.12],[.3,1.4,-.3],[.6,1.35,-.4],[1,2,-.3],[1.5,4.4,-.5],[2.2,9,-.4],[3,14.6,-.2]],
    ball:[[-.95,-3,0,.11],[-.6,-1.95,.02,.11],[-.34,-1.12,.02,.11],[-.18,-1.05,-.06,.17],[-.1,-1.05,-.12,.27],[-.06,-.95,-.12,.37],[0,-.66,-.02,.5]],flick:[6.2,5.3],
    feet:[{side:-1,t:[-.36,-.1],path:'roll'},{side:1,t:[-.12,.07],path:'heel'}],dip:[]},
};
const wrap=a=>((a+Math.PI*5)%(Math.PI*2))-Math.PI;
// World: x along the pitch (0-105, the attacked goal at 105), y up, z across (0-68), in metres.
class Script{
  constructor(clip,lib){
    this.lib=lib;
    const e=clip.event,last=clip.moves.at(-1);
    // Defenders have their moments too: a tackle that takes the ball off a man, or a pass cut out by a sliding foot.
    const won=['tackle','intercept'].includes(e.kind);
    const flip=(won?last.ballTo:last.ballFrom).x<52.5,at=p=>flip?[105-p.x,68-p.y]:[p.x,p.y];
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
    this.shooter=(won?by.get(e.b):by.get(e.a))??this.tracks[1];
    this.attack=e.kind==='ownGoal'?1-this.shooter.side:this.shooter.side;
    this.keeper=this.tracks.find(t=>t.keeper&&t.side!==this.attack)??this.tracks[0];
    // Moments with a shape of their own: a free kick over the wall, a corner, a through ball, a penalty.
    const pass=this.moves.at(-2),dead=['freeKick','penalty'].includes(e.shotOrigin);
    this.scene=dead?e.shotOrigin:pass&&pass.from[0]>103.5&&Math.abs(pass.from[1]-34)>32?'corner':
      pass&&!this.header&&pass.source!==pass.receiver&&pass.receiver===this.shooter.id&&pass.to[0]-pass.from[0]>9&&pass.to[0]>80&&pass.from[0]>45&&s.from[0]<101?'through':null;
    if(dead)this.moves=[s];
    if(e.kind==='carry'){this.takeOn(clip,s);return}
    if(won){this.win(e,s);return}
    if(this.scene==='through'){
      // He runs in behind on to the ball, takes it in his stride and shoots within a second or so.
      const w=[s.from[0]-pass.from[0],s.from[1]-pass.from[1]],l=Math.hypot(...w);this.run=[w[0]/l*.92+.08,w[1]/l*.92];const k=Math.hypot(...this.run);this.run=this.run.map(v=>v/k);
      pass.to=[s.from[0]-this.run[0]*6.2,s.from[1]-this.run[1]*6.2];pass.land=pass.release+Math.hypot(pass.to[0]-pass.from[0],pass.to[1]-pass.from[1])/15.5;s.release=pass.land+1;s.begin=pass.end=pass.land;
    }
    this.start=V3(s.from[0],this.header?2.02:.11,s.from[1]);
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
        wall.forEach((t,i)=>{const o=(i-(wall.length-1)/2)*.58;t.wall=[Math.min(103.6,sx+w[0]*9.15)-w[1]*o,sz+w[1]*9.15+w[0]*o];part.add(t)});
      }
      for(const [side,n] of [[this.attack,this.scene==='penalty'?2:1],[1-this.attack,this.scene==='penalty'?2:1]])free.filter(t=>t.side===side&&!part.has(t)).slice(0,n).forEach(t=>part.add(t));
    }
    this.tracks=this.tracks.filter(t=>part.has(t));
    // The film opens on the pass that made the chance.
    this.begin=dead?this.release-3.1:this.scene==='through'?served.release-1.5:Math.max(moves[0].begin,Math.min(this.release-3.6,Math.max(this.release-7.4,(served?.source!==served?.receiver?served?.release:this.release)-1.1)));
    // Whoever is to get the ball has his eyes on it from before it is played until it is at his feet.
    for(const m of this.moves.slice(0,-1)){const t=by.get(m===served&&this.header?this.shooter.id:m.receiver);if(t&&!t.keeper&&t.id!==m.source)(t.watch??=[]).push({from:m.release-1.3,play:m.release,to:m.land-.1})}
    this.rehearse();
    // Directed as live television: the main camera carries the ball in play to its end; a goal cuts to
    // the scorer; a wipe opens the replays, slowed where boot meets ball, first from the same side of
    // the pitch, then from behind the goal.
    this.cuts=[];let f=0;const add=(name,parts,wipe=false)=>{const length=parts.reduce((s,q)=>s+(q[1]-q[0])/q[2],0);this.cuts.push({name,parts,wipe,at:f,length});f+=length};
    const R=this.release,A=this.arrive,goal=this.kind==='goal';
    add('move',[[clip.build===false?R-1.3:this.begin,A+(!goal&&this.shooter.deeds.length?2.3:1.05),1]]);
    if(goal)add('joy',[[A+1.05,A+5,1]]);
    if(this.scene==='freeKick'){add('side',[[R-.95,R-.22,.7],[R-.22,R+.16,.28]],true);add('back',[[R-.5,R,.7],[R,A+.5,.5]])}
    else if(this.scene==='through')add('track',[[served.release-.6,served.release+.15,.8],[served.release+.15,R-.25,1],[R-.25,R+.05,.8]],true);
    if(this.scene!=='freeKick')add('side',[...(this.scene==='corner'&&this.header?[[R-1.9,R-1,.9]]:[]),[R-1,R-.2,.9],[R-.2,R+.14,.3],[R+.14,A+.45,.75]],this.scene!=='through');
    add('goal',[...(this.scene==='corner'?[[R-1.2,R-.4,.8]]:[]),[R-.4,R+.05,.5],[R+.05,A+(goal?.7:.9),.42]]);
    this.direct();
    this.length=f;
  }
  // A man taken on and left behind. The match says who, whom and from where to where; the trick is one of those the player has.
  takeOn(clip,s){
    const e=clip.event,T0=s.begin+3,me=this.shooter,him=this.by.get(e.b),x=s.to[0]-s.from[0],z=s.to[1]-s.from[1],l=Math.hypot(x,z)||1;let u=[Math.max(.55,x/l),z/l];
    const mid=[(s.from[0]+s.to[0])/2,(s.from[1]+s.to[1])/2],K=[clamp(mid[0],22,84),clamp(mid[1],6,62)];
    // Along the line rather than off the pitch.
    u[1]=clamp(u[1],(5-K[1])/12,(63-K[1])/12);const d=Math.hypot(...u);u=u.map(v=>v/d);const lat=[-u[1],u[0]],end=q=>{const z=K[1]+u[1]*12+lat[1]*q*4;return Math.max(0,5-z)+Math.max(0,z-63)};
    // He goes past on the side of the camera, so that the man he beats never hides ball and boots.
    const side=end(1)!==end(-1)?end(1)<end(-1)?1:-1:-1;
    this.scene='skill';this.header=false;this.kind='carry';const kind=TRICKS[e.trick]??TRICKS.stepover;this.skill={...kind,him_:kind.him,name:e.trick,at:T0,K,u,lat,side,him};if(kind.hold){this.skill.first0=kind.first;this.skill.ball=[[...kind.first,.11],...kind.hold.map(q=>[...q,.11])]}him.beaten=true;
    this.start=V3(K[0]+u[0]*.6,.11,K[1]+u[1]*.6);this.end=V3(K[0]+u[0]*14,.11,K[1]+u[1]*14);this.begin=T0-2.5;this.release=T0+2.6;this.flight=.6;this.arrive=this.meet=this.release+.6;this.curl=this.rise=0;this.plane=104;this.post=[103.6,34+clamp((K[1]-34)*.1,-2,2)];
    this.moves=[{begin:this.begin,release:this.release,land:this.release,end:this.arrive,from:s.from,to:s.to,source:me.id,receiver:me.id}];
    const near=t=>{const q=this.spline(t,s.begin);return Math.hypot(q[0]-K[0]-u[0]*6,q[1]-K[1]-u[1]*6)},rest=this.tracks.filter(t=>!t.keeper&&t!==me&&t!==him).sort((a,b)=>near(a)-near(b)),part=new Set([me,him,this.keeper]);
    this.skill.mate=rest.find(t=>t.side===this.attack);this.skill.cover=rest.find(t=>t.side!==this.attack);for(const t of [this.skill.mate,this.skill.cover])if(t)part.add(t);this.tracks=this.tracks.filter(t=>part.has(t));
    this.rehearse();
    this.cuts=[];let f=0;for(const [name,parts,wipe] of [['move',[[this.begin,T0+1.9,1]],false],['side',[[T0-1.15,T0-.5,.8],[T0-.5,T0+.4,.38],[T0+.4,T0+(this.skill.flick?1.75:1.25),.8]],true]]){const length=parts.reduce((v,q)=>v+(q[1]-q[0])/q[2],0);this.cuts.push({name,parts,wipe,at:f,length});f+=length}
    this.direct();this.length=f;
  }
  // Metres ahead and to the side of the place of the trick, on the pitch.
  spot(f,q,y=.11){const {K,u,lat,side}=this.skill;return V3(K[0]+u[0]*f+lat[0]*q*side,y,K[1]+u[1]*f+lat[1]*q*side)}
  runs(raw,from,D,n){
    const S=this.skill,put=(t,way)=>{if(!t)return;const l=raw[this.tracks.indexOf(t)];for(let i=0;i<=n;i++){const q=way(from+i*D-S.at),p=this.spot(q[0],q[1]);l[i]=[p.x,p.z]}},late=(keys,t)=>flow(keys,t);
    put(this.shooter,t=>late(S.me,t));put(S.him,t=>late(S.him_,t));
    // A team-mate runs with him on the open side, the next defender has to come across and leaves him room.
    put(S.mate,t=>[lerp(-7,20,clamp((t+3)/6,0,1))+1.5*Math.sin(t),9+1.2*Math.sin(t*.8)]);
    put(S.cover,t=>flow([[-3,6.5,-5.5],[-1,8.2,-5],[0,9.6,-4.4],[.6,10.6,-3.6],[1.2,12.2,-2.6],[2,15.6,-1.4],[3,20.6,-.6]],t));
    if(S.near){const way=Math.atan2(S.u[0],S.u[1]),own=S.face?null:t=>flow(S.me,t);this.shooter.face=time=>{const t=time-S.at;if(t<-1.3||t>.62)return null;if(S.face)return way-S.side*glide(S.face,t)[0];const a=own(t-.12),b=own(t+.12);return way-S.side*Math.atan2(b[1]-a[1],b[0]-a[0])*step(-.1,.3,t)}}
    const [a,b]=S.turn??[0,0];if(S.turn){
      // Round to the side he goes past on, once.
      const way=Math.atan2(S.u[0],S.u[1]);this.shooter.face=time=>{const t=time-S.at;return t>a-.15&&t<b+.12?way-S.side*Math.PI*2*step(a,b,t):null}}
  }
  // The ball during the trick itself.
  juke(t){
    const S=this.skill,k=S.ball,z=k.at(-1);if(S.hold){const h=S.hold,a=S.first0,d=[h[0][1]-a[1],h[0][2]-a[2]],l=Math.hypot(...d);if(t<h[0][0]){const x=rolled(S.sent??=strike(l,3.4,h[0][0]-a[0]),3.4,Math.max(0,t-a[0]))[0]/l;return this.spot(a[1]+d[0]*x,a[2]+d[1]*x)}const q=glide(h,t);return this.spot(q[0],q[1])}
    if(S.flick&&t>z[0]){const v=t-z[0];return this.spot(z[1]+S.flick[1]*v,lerp(z[2],.2,Math.min(1,v)),Math.max(.11,z[3]+S.flick[0]*v-4.905*v*v))}
    const q=flow(k,clamp(t,k[0][0],z[0]));return this.spot(q[0],q[1],Math.max(.11,q[2]));
  }
  // Where the foot is while it plays the trick: over the ball, on it, or against it.
  footing(v,t){
    const S=this.skill,b=this.juke(t),u=clamp((t-v.t[0])/(v.t[1]-v.t[0]),0,1),o=v.side,add=(f,q,y)=>b.clone().add(V3(S.u[0]*f+S.lat[0]*q*S.side,y,S.u[1]*f+S.lat[1]*q*S.side));
    if(v.path==='over'){const q=flow([[0,-.3,-.1*o,.05],[.3,-.02,-.16*o,.2],[.55,.24,.02*o,.24],[.8,.12,.3*o,.17],[1,-.14,.36*o,0]],u);return add(q[0],q[1],q[2])}
    if(v.path==='push')return add(-.2,-.12*o,.02);
    if(v.path==='sole')return add(-.06,0,.185);
    if(v.path==='snap'){const q=flow([[0,-.2,.12,.03],[.45,-.12,.15,.02],[.62,.05,-.05,.13],[.75,-.05,-.18,.02],[1,-.14,-.16,.04]],u);return add(q[0],q[1],q[2])}
    if(v.path==='roll')return add(-.2,0,.02);
    return add(.17,0,-.02);
  }
  // The ball is won back near goal. As in the match: who had it, from where to where it went, who took it and where
  // he had it afterwards. The slide itself, and the last few metres of the runs, are staged around that.
  win(e,s){
    const T0=this.winner=this.by.get(e.a),cut=e.kind==='intercept',L=this.lib,[bx,bz]=s.to,far=Math.hypot(bx-s.from[0],bz-s.from[1])||1,u=[(bx-s.from[0])/far,(bz-s.from[1])/far],inside=(x,z)=>Math.max(0,x-103)+Math.max(0,1.5-z)+Math.max(0,z-66.5);
    // Near a line the man with the ball turns along it, not off the pitch.
    if(!cut){const x=Math.min(u[0],Math.max(-.2,(102-bx)/6));if(x<u[0]){u[1]=(Math.sign(u[1]*2+Math.sign(34-bz)*.4)||1)*Math.sqrt(1-x*x);u[0]=x}const z=clamp(u[1],-Math.max(0,(bz-2)/6),Math.max(0,(66-bz)/6));if(z!==u[1]){u[0]=(u[0]<0?-1:1)*Math.sqrt(1-z*z);u[1]=z}}
    this.scene='tackle';this.header=false;this.steal=cut;this.attack=1-T0.side;this.keeper=this.tracks.find(t=>t.keeper&&t.side===T0.side)??this.tracks[0];
    const hit=cut?s.release+Math.max(.7,far/15):s.begin+clamp((s.land-s.begin)*.8,2,4.4),was=this.spline(T0,hit-1.4),own=Math.sign((was[0]-bx)*-u[1]+(was[1]-bz)*u[0])||1;let side=own;
    if(cut){const near=this.tracks.filter(t=>t.side===this.attack&&!t.keeper&&t.id!==s.source).sort((a,b)=>{const d=t=>{const p=this.spline(t,hit);return Math.hypot(p[0]-bx,p[1]-bz)};return d(a)-d(b)});this.shooter=near[0]??this.shooter;
      // A ball cut out is cleared: up the pitch and away from the man it was meant for.
      const p=this.spline(this.shooter,hit-1.4),l=Math.hypot(bx-p[0],bz-p[1])||1,bad=q=>u[1]*q*.9+(u[1]*q*(bx-p[0])-u[0]*q*(bz-p[1]))/l-(q===own?.35:0);side=bad(1)<bad(-1)?1:-1}
    // He comes from goal-side, across the man's way or a little from in front, and from a place on the pitch.
    const ways=[];for(const q of [side,-side])for(const a of cut?[.1]:[.1,.3,.5]){const w=[u[1]*q*.95-u[0]*a,-u[0]*q*.95-u[1]*a],l=Math.hypot(...w);w[0]/=l;w[1]/=l;const n=cut?0:3.4,x=bx-w[0]*(n+7),z=bz-w[1]*(n+7);ways.push([inside(x,z)*2+inside(bx-w[0]*(n+4),bz-w[1]*(n+4))*3+(q===side?0:cut?1.4:.5)+Math.max(0,w[0])*(cut?0:1.1)+a*.2,w])}
    // Not every ball is won lying down: many are taken shoulder to shoulder, by getting the body between man and ball,
    // and a pass is as often met by stepping in front of it.
    const manner=noise(hit*3.7,T0.number)<.58?cut?'step':'body':'slide',hold=manner==='body'?Math.sign((105-bx)*-u[1]+(34-bz)*u[0])||1:0;
    const way=hold?(([x,z])=>[x/1.08,z/1.08])([u[0]+u[1]*hold*.4,u[1]-u[0]*hold*.4]):ways.sort((a,b)=>a[0]-b[0])[0][1];
    const K=cut?[bx,bz]:[bx-way[0]*3.4,bz-way[1]*3.4],end=[K[0]+way[0]*3.9,K[1]+way[1]*3.9];
    for(const q of [K,end]){q[0]=clamp(q[0],2,103.5);q[1]=clamp(q[1],1.5,66.5)}
    this.tackle={way,u,hit,manner,hold};// The slide ends on the grass inside the line, and so does the man who falls over it.
    const over=Math.max(0,K[1]-63.5)-Math.max(0,4.5-K[1]),deep=Math.max(0,K[0]-100);for(const q of [K,end]){q[0]-=deep;q[1]-=over}
    this.start=V3(K[0],.11,K[1]);this.end=V3(end[0],.11,end[1]);this.release=hit;this.flight=1.35;this.arrive=hit+this.flight;this.meet=this.arrive;this.curl=0;this.rise=.1;this.plane=104;
    const kz=34+clamp((K[1]-34)*.12,-2.2,2.2);this.post=[103.4,kz];this.begin=cut?s.release-1.5:hit-3.7;
    this.moves=[...(cut?[{...s,to:K,land:hit,end:hit,receiver:null}]:[]),{begin:cut?hit:this.begin,release:hit,land:hit,end:this.arrive,from:K,to:end,source:this.shooter.id,receiver:null}];
    const part=new Set([this.shooter,T0,this.keeper]);if(cut&&this.by.get(s.source))part.add(this.by.get(s.source));
    const near=t=>{const q=this.spline(t,hit);return Math.hypot(q[0]-K[0],q[1]-K[1])},rest=this.tracks.filter(t=>!t.keeper&&!part.has(t)).sort((a,b)=>near(a)-near(b));
    for(const [k,n] of [[T0.side,2],[this.attack,cut?0:1]])rest.filter(t=>t.side===k).slice(0,n).forEach(t=>part.add(t));
    this.tracks=this.tracks.filter(t=>part.has(t));if(cut)(this.shooter.watch??=[]).push({from:s.release-1,play:s.release,to:hit-.1});
    this.rehearse();
    const R=hit;this.cuts=[];let f=0;for(const [name,parts,wipe] of [['move',[[this.begin,Math.min(this.relay.at+1.2,this.arrive+4.4),1]],false],['side',[[R-1.3,R-.2,1],[R-.2,R+.16,.35],[R+.16,this.relay.pass+.3,1]],true]]){const length=parts.reduce((v,q)=>v+(q[1]-q[0])/q[2],0);this.cuts.push({name,parts,wipe,at:f,length});f+=length}
    this.direct();this.length=f;
  }
  // The runs that lead to it: the man with the ball at pace, the defender across to him and down.
  slide(raw,from,D,n){
    const L=this.lib,{way,u,hit}=this.tackle,line=t=>raw[this.tracks.indexOf(t)],K=[this.start.x,this.start.z],i1=Math.round((hit-from)/D),C=line(this.shooter),W=line(this.winner),[f,len]=L.moves.slide,early=.5,c=L.list[L.clipOf[f]];
    const g=L.gone(f,early*L.fps,c),a=L.foot(Math.round(f+early*L.fps),0),b=L.foot(Math.round(f+early*L.fps),1),toe=a[2]>b[2]?a:b,x=g[0]+toe[0],z=g[1]+toe[2]-.12,place=[K[0]-way[0]*z-way[1]*x,K[1]-way[1]*z+way[0]*x];
    const go=Math.round((hit-early-from)/D),{manner,hold}=this.tackle,body=manner==='body';
    if(manner==='slide'){const h=Math.atan2(way[0],way[1]),down=i1+4,up=1.6,turn=L.gone(f,(down-go)*D*L.fps,c)[2];
    // Down, and up again at once: the way back to his feet is quicker than the man who was captured took it.
    this.winner.deeds.push({at:go,end:down,frame:f,rate:1,mirror:false,heading:h,ground:1.18},{at:down,end:down+Math.round(.8/up/D),frame:f+(down-go)*D*L.fps,rate:up,mirror:false,heading:h+turn});this.winner.slides=true}
    // The other one: with the ball at his feet, or running on to the pass a step too late.
    const was=C[Math.max(0,i1-30)],spot=this.steal?[K[0]+u[0]*1.5,K[1]+u[1]*1.5]:body?[K[0]-u[0]*.98+u[1]*hold*.3,K[1]-u[1]*.98-u[0]*hold*.3]:[K[0]-u[0]*.72,K[1]-u[1]*.72],to=this.steal?[spot[0]-was[0],spot[1]-was[1]]:u,d=Math.hypot(...to)||1,dir=[to[0]/d,to[1]/d],pace=this.steal?clamp(d/1.7,1.8,5.2):clamp((this.moves.at(-1).speed??4.6)+2.2,6.2,7.4),trips=!this.steal&&!body&&noise(this.release,this.winner.number)<.65;const wide=!this.steal&&!body&&!trips?(way[0]*-u[1]+way[1]*u[0]>0?-.32:.32):0;if(wide)this.shooter.leaps=[this.release+.24];
    if(this.steal){
      // The man it was meant for: a step away from the ball, then he checks to it, eyes on it, and is beaten to it by a yard.
      const fit=Math.min(1,...[[K[0]+u[0]*5,3,102],[K[1]+u[1]*5,2,66]].map(([v,a,b],c)=>{const o=K[c];return v<a?(o-a)/Math.max(.1,o-v):v>b?(b-o)/Math.max(.1,v-o):1})),keys=[[-3.4,3.6,2.4],[-1.9,6.6,2.6],[-1.3,6.7,2.2],[-.6,3.6,1.05],[0,1.35,.4],[.4,1,.3]],off=t=>{let j=1;while(j<keys.length-1&&t>keys[j][0])j++;const a=keys[j-1],b=keys[j],k=clamp((t-a[0])/(b[0]-a[0]),0,1);return [lerp(a[1],b[1],k),lerp(a[2],b[2],k)]};
      for(let i=0;i<=n;i++){let f=0,q=0;for(let k=-4;k<=4;k++){const o=off((i-i1+k)*D);f+=o[0]/9;q+=o[1]/9}f=Math.max(1,f*fit);C[i]=[K[0]+u[0]*f+way[0]*q,K[1]+u[1]*f+way[1]*q]}
    }else for(let i=0;i<=n;i++){const t=(i-i1)*D,go=t<0?pace*t:pace*(trips?Math.min(t,.6):.9*(1-Math.exp(-t/.9))),b=body?BUMPS.reduce((m,[at,w])=>m+w*.34*step(at,at+.28,t),0):0;const s=wide*step(-.5,.05,t);C[i]=[spot[0]+dir[0]*go+u[1]*hold*b-u[1]*s,spot[1]+dir[1]*go-u[0]*hold*b+u[0]*s]}
    if(body){
      // Goal-side and half a yard inside him he gives ground, runs along with him, leans in and steps across as the ball runs a little free.
      const keys=[[-3.6,5,2.7],[-1.9,2.3,1.5],[-1.2,.85,.95],[-.72,.3,.36],[-.5,.36,.62],[-.28,.46,.6],[-.04,.6,.34],[0,.62,.36]],off=t=>{let j=1;while(j<keys.length-1&&t>keys[j][0])j++;const a=keys[j-1],b=keys[j],k=clamp((t-a[0])/(b[0]-a[0]),0,1);return [lerp(a[1],b[1],k),lerp(a[2],b[2],k)]};
      for(let i=0;i<=n;i++){let f=0,q=0;const r=i<i1-20?5:2;for(let k=-r;k<=r;k++){const o=off(Math.min(0,(i-i1+k)*D));f+=o[0]/(2*r+1);q+=o[1]/(2*r+1)}W[i]=[C[i][0]+u[0]*f-u[1]*hold*q,C[i][1]+u[1]*f+u[0]*hold*q]}
    }else if(manner==='step'){for(let i=0;i<=n;i++){const t=(i1-i)*D,v=t<=0?0:t<1.4?6.9*t-1.5*t*t:6.72+1.4*(1-Math.exp((1.4-t)*1.9));W[i]=[K[0]-way[0]*(v+.34),K[1]-way[1]*(v+.34)]}}
    else{
    // Two men defend together. The first holds the runner up, giving ground at arm's length plus a step, then goes in.
    const at=i=>C[clamp(i,0,n)],set=Math.max(0,go-Math.round(1/D)),keepIn=q=>[clamp(q[0],1,103.6),clamp(q[1],.8,67.2)];
    for(let i=0;i<=n;i++){const t=(go-i)*D,v=t<=0?0:t<1.2?6.6*t-1.5*t*t:5.76+1.5*(1-Math.exp((1.2-t)*2)),g=this.steal?.12:.32,b=at(Math.min(i,set)),e=at(set);W[i]=keepIn([place[0]-way[0]*v+(b[0]-e[0])*g,place[1]-way[1]*v+(b[1]-e[1])*g])}
    const keepW=W.map(q=>[...q]);for(let i=1;i<go-1;i++){const r=Math.min(6,go-1-i,i);let x=0,z=0;for(let k=-r;k<=r;k++){x+=keepW[i+k][0];z+=keepW[i+k][1]}W[i]=[x/(2*r+1),z/(2*r+1)]}
    }
    if(trips)this.shooter.deeds.push({at:i1+3,end:i1+3+Math.round(2.75/D),frame:L.moves['128_11'][0],rate:1,mirror:(way[0]*u[1]-way[1]*u[0])>0,ground:1.7});
    return this.team(raw,from,D,n,i1);
  }
  // Everybody else in a tackle, worked out together step by step: before it one man covers and one marks while the
  // attacker without the ball offers a run; after it the ball is picked up and played to a man who comes for it, the
  // third one drops in behind and the side that lost it goes after the ball. Returns the pass.
  team(raw,from,D,n,i1){
    const L=this.lib,{way,u,manner}=this.tackle,slid=manner==='slide',line=t=>raw[this.tracks.indexOf(t)],W=this.winner,C=this.shooter,mates=this.tracks.filter(t=>t.side===W.side&&!t.keeper&&t!==W),others=this.tracks.filter(t=>t.side===this.attack&&!t.keeper&&t!==C);
    // Where a captured move leaves a man; his line goes on from there.
    const rest=t=>{let x=0,z=0,turn=t.deeds[0].heading;for(const d of t.deeds){const c=L.list[L.clipOf[Math.floor(d.frame)]],g=L.gone(d.frame,(d.end-d.at)*D*L.fps*d.rate,c),m=d.mirror?-1:1,h=d.heading??turn,e=Math.sin(h),k=Math.cos(h);x+=g[0]*m*k+g[1]*e;z+=-g[0]*m*e+g[1]*k}return [x,z]};
    if(C.deeds.length){const a=line(C),b=a[clamp(i1+2,0,n)],c=a[clamp(i1-2,0,n)];C.deeds[0].heading=Math.atan2(b[0]-c[0],b[1]-c[1])}
    // They come from where the match had them, but no further off than a team that is defending would let them be.
    const b0=(b=>[b.x,b.z])(this.ball(from,true)),place=(t,p,j)=>{if(t===W||t===C)return;const x=104-b0[0],z=34-b0[1],d=Math.hypot(x,z)||1,a=j<0?[b0[0]+1,b0[1]+(Math.sign(p[1]-b0[1])||1)*11]:j?[b0[0]+x/d*8,b0[1]+z/d*8+(Math.sign(p[1]-b0[1])||1)*6]:[b0[0]+x/d*7,b0[1]+z/d*7],e=Math.hypot(p[0]-a[0],p[1]-a[1]),k=Math.min(1,(j<0?6:3)/(e||1));p[0]=clamp(a[0]+(p[0]-a[0])*k,1,102);p[1]=clamp(a[1]+(p[1]-a[1])*k,1,67)};
    const free=t=>t.deeds.at(-1)?.end??i1,off=t=>t.deeds.length?rest(t):[0,0],gapW=off(W),gapC=off(C);
    const men=[W,C,...mates,...others].map(t=>{const l=line(t),j=mates.indexOf(t),p=[...l[0]],v=[(l[4][0]-l[0][0])/(4*D),(l[4][1]-l[0][1])/(4*D)];place(t,p,j);if(t!==W&&t!==C)l[0]=[...p];return {t,l,p,v,gap:t===W?gapW:t===C?gapC:[0,0],from:t===W||t===C?free(t):1}}),of=t=>men.find(m=>m.t===t),w=of(W),c=of(C);
    // A slide knocks the ball well clear, sideways out of the runner's way and faster than the man slides himself.
    if(slid&&!this.steal){const p=[-u[1],u[0]],s=Math.sign(way[0]*p[0]+way[1]*p[1])||1,a=Math.min(0,way[0]*u[0]+way[1]*u[1])*.4,x=p[0]*s+u[0]*a,z=p[1]*s+u[1]*a,l=Math.hypot(x,z);this.end.set(clamp(this.start.x+x/l*5.2,1.5,103),.11,clamp(this.start.z+z/l*5.2,1.5,66.5))}
    const poke=[this.end.x-this.start.x,this.end.z-this.start.z],goal=[104,34],toward=(a,b)=>{const x=b[0]-a[0],z=b[1]-a[1],d=Math.hypot(x,z)||1;return [x/d,z/d,d]},keep=q=>[clamp(q[0],1.5,102.5),clamp(q[1],1.5,66.5)];
    this.loose=[];let ball=[this.start.x,this.start.z],state='loose',reach=0,pass=0,at=0,mate=null,spot=null,to=null,out=null;
    // Two shut the door: while one goes shoulder to shoulder or down, the second closes the other side, and he stays until the
    // ball is really won.
    const shut=!this.steal&&mates[0],held=manner==='body'?.55:.35,lat=[-u[1],u[0]],from2=(way[0]*lat[0]+way[1]*lat[1]>0?1:-1)*(manner==='body'?0:slid?-1:1)||-(this.tackle.hold||1);
    const steer=(m,aim,top,quick=7.5)=>{const g=toward(m.p,aim),v=Math.min(top,g[2]*1.9),ax=(g[0]*v-m.v[0])*4,az=(g[1]*v-m.v[1])*4,k=Math.min(1,quick/(Math.hypot(ax,az)||1));m.v[0]+=ax*k*D;m.v[1]+=az*k*D};
    for(let i=0;i<=n;i++){
      const time=from+i*D,since=time-this.release;
      if(since<0){const b=this.ball(time,true);ball=[b.x,b.z]}
      else if(state==='loose'){const u=clamp(since/1.7,0,1),k=1-(1-u)**(slid&&!this.steal?2.6:1.8);ball=[this.start.x+poke[0]*k,this.start.z+poke[1]*k]}
      if(since>=0&&!mate){
        // Who can be found: the freer man, wide or up the pitch, never across his own goal or through an opponent.
        const E=[this.end.x,this.end.z],run=toward([this.start.x,this.start.z],E);let best=1e9;
        for(const m of mates)for(const r of [8,11])for(let a=0;a<16;a++){
          const s=Math.sin(a*Math.PI/8),k=Math.cos(a*Math.PI/8),q=[E[0]+s*r,E[1]+k*r],me=of(m);if(q[0]>99||q[0]<45||q[1]<3||q[1]>65)continue;
          let cost=(m===shut?5:0)+Math.max(0,Math.hypot(q[0]-me.p[0]-me.v[0]*.5,q[1]-me.p[1]-me.v[1]*.5)-3)*.55+Math.max(0,q[0]-E[0]+1)*1.1+(q[0]>85&&Math.abs(q[1]-34)<17?5:0)+Math.max(0,-.2-(s*run[0]+k*run[1]))*4;
          for(const o of [c,...others.map(of)]){const x=o.p[0]-E[0],z=o.p[1]-E[1],u=clamp(x*s+z*k,0,r);cost+=Math.max(0,4-Math.hypot(x-s*u,z-k*u))*1.1+Math.max(0,8-Math.hypot(o.p[0]-q[0],o.p[1]-q[1]))*.8}
          if(cost<best){best=cost;mate=m;spot=q}
        }
        mate??=mates[0]??W;spot??=keep([E[0]-9,E[1]]);
      }
      const h=mate&&of(mate),g=toward(ball,goal);
      if(state==='loose'&&mate&&(slid?i>w.from+1&&Math.hypot(ball[0]-w.p[0],ball[1]-w.p[1])<.8:i>w.from)){state='carry';reach=time;pass=time+(slid?.45:manner==='body'?.8:.62)}
      if(state==='carry'){
        // The first steps go where he was going, with the other man on his back; then he opens up towards the free one.
        const a=toward(w.p,spot),b=toward([0,0],w.v),k=slid?.75:lerp(.12,.75,step(reach+.15,pass-.1,time));out=toward([0,0],[a[0]*k+b[0]*.62,a[1]*k+b[1]*.62])}
      if(state==='carry'&&time>=pass-1e-6){state='pass';const d=Math.hypot(h.p[0]-w.p[0],h.p[1]-w.p[1]),fly=clamp(d/17,.4,.95);to=keep([h.p[0]+h.v[0]*fly,h.p[1]+h.v[1]*fly]);at=time+fly;this.kicked=[...ball]}
      if(state==='carry')ball=[w.p[0]+out[0]*.6,w.p[1]+out[1]*.6];
      if(state==='pass'){const u=clamp((time-pass)/(at-pass),0,1),k=1-(1-u)**1.3;ball=[lerp(this.kicked[0],to[0],k),lerp(this.kicked[1],to[1],k)];if(u>=1)state='kept'}
      if(state==='kept'){const l=Math.hypot(...h.v)||1;ball=[h.p[0]+h.v[0]/l*.6,h.p[1]+h.v[1]/l*.6]}
      if(since>=0)this.loose.push([...ball]);
      for(const m of men){
        const {t,l}=m;if(i<m.from){if(t===W||t===C){m.p=[...l[i]];if(i===m.from-1){m.p[0]+=m.gap[0];m.p[1]+=m.gap[1];m.v=t===C&&!C.deeds.length?[(l[i][0]-l[Math.max(0,i-3)][0])/(3*D),(l[i][1]-l[Math.max(0,i-3)][1])/(3*D)]:t===C?[u[0]*2,u[1]*2]:[way[0]*.8,way[1]*.8];if(!slid){const f=t===C&&manner==='body'?.8:1;m.v=[(l[i][0]-l[Math.max(0,i-3)][0])/(3*D)*f,(l[i][1]-l[Math.max(0,i-3)][1])/(3*D)*f]}}}continue}
        const o=others[0]&&of(others[0]);
        if(t===W){
          if(state==='loose')steer(m,[ball[0]+(ball[0]-m.p[0])*.4,ball[1]+(ball[1]-m.p[1])*.4],7.6,12);
          else if(state==='carry')steer(m,[m.p[0]+out[0]*4,m.p[1]+out[1]*4],slid?6.8:7.4,13);
          // Pass and move: he goes on up the pitch to be there for the next one.
          else steer(m,keep([ball[0]-6,ball[1]+(Math.sign(m.p[1]-h.p[1])||1)*8]),7.2,9);
        }else if(t===C){
          // Lost it: he turns and goes after the man, then after the pass.
          // At full speed past a man on the ground he needs a few strides before he can stop and turn.
          // Hurdling the man on the ground he passes behind him, not through him.
          const run=slid&&!C.deeds.length,e=(way[0]*-u[1]+way[1]*u[0]>0?-1.8:1.8)*(this.steal?0:1),aside=[-u[1]*e,u[0]*e],late=run?.65:C.deeds.length?.3:manner==='body'?.4:this.steal?.15:.3;if((i-m.from)*D<late)steer(m,run?[m.p[0]+u[0]*4+aside[0],m.p[1]+u[1]*4+aside[1]]:manner==='body'?[m.p[0]+u[0]*.5+u[1]*this.tackle.hold*1.5,m.p[1]+u[1]*.5-u[0]*this.tackle.hold*1.5]:[m.p[0]+m.v[0]*.3,m.p[1]+m.v[1]*.3],run?5:3,8);
          else if(state==='kept')steer(m,keep([ball[0]-7,ball[1]+(Math.sign(m.p[1]-h.p[1])||1)*4]),7.4,9);
          else{const q=toward(ball,m.p);steer(m,[ball[0]+q[0]*1.7,ball[1]+q[1]*1.7],state==='loose'||state==='carry'?7.9:7.2,11)}
        }else if(t.side===this.attack){
          if(since<.35){
            // A run to be played to: into the box when the ball is wide, away from it when the ball comes down the middle.
            const wide=Math.abs(ball[1]-34)>9,s=Math.sign(m.p[1]-ball[1])||1,last=Math.max(ball[0]+1,...mates.map(q=>of(q).p[0]));
            steer(m,keep([Math.min(last,ball[0]+(wide?5:4),99),wide?lerp(34,ball[1],.18)+(m.p[1]>34?2:-2):ball[1]+s*10]),7);
          }else{const q=mate?h.p:ball,k=toward(q,ball);const r=state==='kept'?2.4:state==='pass'?5:6.5;steer(m,keep([q[0]+k[0]*r-.8,q[1]+k[1]*r]),since<.25?4:7.2,9)}
        }else if(since<(t===shut?held:.15)){
          const j=mates.indexOf(t);
          if(t===shut){
            const keys=manner==='body'?[[-3.6,5.2,-2.4],[-2,3.1,-1.7],[-1,1.7,-1.1],[-.3,1.05,-.72],[0,.95,-.62]]:[[-3.6,5.4,-2],[-2,3.8,-1.5],[-.8,2.6,-1.2],[0,2.1,-1.1]];let e=1;while(e<keys.length-1&&since+.25>keys[e][0])e++;const a=keys[e-1],b=keys[e],k=clamp((since+.25-a[0])/(b[0]-a[0]),0,1),f=lerp(a[1],b[1],k),q=lerp(a[2],b[2],k)*-from2;
            if(since<0)steer(m,keep([c.p[0]+u[0]*f+lat[0]*q,c.p[1]+u[1]*f+lat[1]*q]),7.8,10);else{const g=toward(c.p,ball);steer(m,keep([c.p[0]+g[0]*.9+lat[0]*q*.8,c.p[1]+g[1]*.9+lat[1]*q*.8]),5,9)}continue}
          if(j&&o){const q=toward(o.p,goal),k=toward(o.p,ball);steer(m,keep([o.p[0]+q[0]*1.7+k[0]*.9,o.p[1]+q[1]*1.7+k[1]*.9]),7.4)}
          else{const deep=Math.min(5+j*3.5,g[2]*.6),q=toward(ball,w.p),s=Math.sign(q[0]*-g[1]+q[1]*g[0])||1,side=(j?5:2.4)*-s;steer(m,keep([ball[0]+g[0]*deep-g[1]*side,ball[1]+g[1]*deep+g[0]*side]),7)}
        }else if(t===mate){
          // He shows for the ball on the run, checks to it as it comes and takes it on up the pitch.
          // He is on the move when the ball is played, not waiting for it, and gone with it as soon as he has it.
          if(state==='pass')steer(m,[to[0]+m.v[0]*.35,to[1]+m.v[1]*.35],7,10);else if(state==='kept'){const x=lerp(m.p[1],m.p[1]>34?62:6,.2);steer(m,keep([m.p[0]-7,x]),7.4,9)}else{const e=toward(m.p,spot),k=1-step(1,6,e[2]);steer(m,keep([spot[0]-3.4*k,spot[1]+(Math.sign(spot[1]-ball[1])||1)*1.6*k]),7.8,10)}
        }else{
          // The third one leaves the receiver room: behind him towards the own goal, on the far side from the winner.
          const b=state==='kept'?ball:spot,k=toward(b,goal),s=Math.sign((b[0]-w.p[0])*-k[1]+(b[1]-w.p[1])*k[0])||1;steer(m,keep([b[0]+k[0]*8-k[1]*s*4,b[1]+k[1]*8+k[0]*s*4]),7.8,10)}
      }
      // Nobody runs into anybody, and nobody stands in the way of the pass.
      for(const m of men)for(const q of men){if(m===q||i<m.from||m.t===W&&q.t===C)continue;const x=m.p[0]-q.p[0],z=m.p[1]-q.p[1],d=Math.hypot(x,z)||.01;const close=m.t===shut&&(q.t===C||q.t===W)&&since<held||q.t===shut&&m.t===C&&since<held,duel=i<q.from&&!close,room=close?.85:duel?2.9:1.7,k=(room-d)*(duel?22:9)*D;if(d<room){m.v[0]+=x/d*k;m.v[1]+=z/d*k}}
      // The ball knocked loose by a slide has a clear way: the man covering behind steps out of it.
      if(slid&&since>-.7&&(since<0||state==='loose'))for(const m of men){if(m===w||m===c||i<m.from)continue;const l=Math.hypot(...poke)||1,x=m.p[0]-this.start.x,z=m.p[1]-this.start.z,k=clamp((x*poke[0]+z*poke[1])/l,0,l),a=x-poke[0]/l*k,b=z-poke[1]/l*k,d=Math.hypot(a,b)||.01;if(d<2.1){m.v[0]+=a/d*(2.1-d)*14*D;m.v[1]+=b/d*(2.1-d)*14*D}}
      for(const m of men){if(i<m.from)continue;m.p=[clamp(m.p[0]+m.v[0]*D,1,103.6),clamp(m.p[1]+m.v[1]*D,.9,67.1)];m.l[i]=[m.p[0]-m.gap[0],m.p[1]-m.gap[1]]}
    }
    for(const m of mates)m.cover=true;(mate.watch??=[]).push({from:this.release+.5,play:pass,to:at-.08});
    this.relay={mate,reach,pass,at};return {source:W.id,receiver:mate.id,from:this.kicked,to:[to[0]-gapW[0],to[1]-gapW[1]],release:pass,land:at};
  }
  // The main camera's operator: he frames ball and space ahead of it, never jerks, lags a fast ball
  // a little and tightens as the chance comes. Worked out once, twenty-five pictures a second.
  direct(){
    const d=.04,from=this.begin-.6,n=Math.ceil((this.arrive+(this.tackle?4.6:2.6)-from)/d);this.lens=[];let x,z,w,vx=0,vz=0,vw=0;
    for(let i=0;i<=n;i++){
      const time=Math.max(this.begin,from+i*d),b=this.ball(time),c=this.ball(time+.3),near=step(this.release-1.8,this.release-.2,time),shot=step(this.release,this.arrive,time),me=this.at(this.shooter,time),after=step(this.arrive+.3,this.arrive+1,time);
      let gx=b.x+clamp((c.x-b.x)*1.6,-5,5)+lerp(1.5,3.5,near)*(1-shot),gz=lerp(b.z+clamp((c.z-b.z)*1.2,-4,4),34,lerp(.12,.2,near));
      gx=Math.min(gx,103);if(!this.tackle&&(this.kind==='goal'||this.shooter.deeds.length)){gx=lerp(gx,me.x,after);gz=lerp(gz,me.z,after)}
      // Metres of pitch across the picture.
      let gw=lerp(lerp(22,17.5,step(62,84,b.x)),13.5,near);const pull=lerp(7,16,shot);
      // Before a dead ball the picture holds taker, wall and goal; at a corner, flag and box.
      const set=(this.scene==='freeKick'||this.scene==='penalty')?1-step(this.release+.05,this.release+.5,time):this.scene==='corner'?1-step(this.moves.at(-2).release+.2,this.moves.at(-2).release+1.1,time):0;
      if(set>0&&this.scene==='freeKick'){
        // From where the main camera stands: the angle that takes in the taker's run-up and the far post.
        const o=this.at(this.shooter,this.begin),a=Math.min(Math.atan2(this.start.x-3.4-68,this.start.z+21.5),Math.atan2(o.x-.8-68,o.z+21.5)),b=Math.atan2(105.5-68,37.7+21.5),far=(Math.hypot(this.start.x-68,this.start.z+21.5)+Math.hypot(37,55.5))/2,m=(a+b)/2;
        gx=lerp(gx,68+Math.sin(m)*far,set);const low=clamp((24-o.z)/10,0,1);gz=lerp(gz,lerp(-21.5+Math.cos(m)*far,o.z,.2*low),set);gw=lerp(gw,Math.max(17,2*Math.tan(Math.abs(b-a)/2)*far*(1.12+.14*low)),set);
      }else if(set>0){const corner=this.scene==='corner';gx=lerp(gx,corner?100:lerp(this.start.x,105,.42),set);gz=lerp(gz,corner?lerp(this.moves.at(-2).from[1],34,this.moves.at(-2).from[1]<34?.86:.5):lerp(this.start.z,34,.5),set);gw=lerp(gw,corner?25:clamp((105-this.start.x)*.7+9,17,30),set)}
      // After a tackle the picture opens up for the man who comes for the ball.
      if(this.tackle){const k=step(this.release+.6,this.relay.pass,time),q=this.at(this.relay.mate,time);gx=lerp(gx,(b.x+q.x)/2,k*.6);gz=lerp(gz,(b.z+q.z)/2,k*.6);gw=lerp(gw,18,k)}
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
    const D=.05,from=this.begin,n=Math.ceil((this.arrive+(this.kind==='goal'?6.6:5)-from)/D),strike=this.strikeSpot();
    const dir=[this.end.x-this.start.x,this.end.z-this.start.z],reach=Math.hypot(...dir);dir[0]/=reach;dir[1]/=reach;
    const raw=this.tracks.map(t=>{
      const line=Array.from({length:n+1},(_,i)=>this.spline(t,from+i*D));
      // Smooth over about a third of a second: changes of pace take time.
      return line.map((_,i)=>{let x=0,z=0,sum=0;for(let k=-8;k<=8;k++){const q=line[clamp(i+k,0,n)],w=Math.exp(-k*k/28);x+=q[0]*w;z+=q[1]*w;sum+=w}return [x/sum,z/sum]});
    });
    if(this.skill)this.runs(raw,from,D,n);else this.stage(raw,from,D,n);this.plan(raw,from,D,n,dir);
    const goal=this.kind==='goal',runs=[...this.tracks.keys()].filter(i=>this.tracks[i].side===this.attack&&!this.tracks[i].keeper&&this.tracks[i]!==this.shooter);
    // The scorer runs towards the corner by the main stand, so the cameras get his face; the five nearest go to him, the rest follow at a jog.
    const party=[clamp(strike[0]+3,60,100),clamp(strike[1]-17,3,65)],late=Math.min(n,Math.round((this.arrive-from)/D));
    runs.sort((a,b)=>Math.hypot(raw[a][late][0]-party[0],raw[a][late][1]-party[1])-Math.hypot(raw[b][late][0]-party[0],raw[b][late][1]-party[1]));
    const place=this.tracks.map(()=>null);runs.forEach((k,j)=>{const a=j*2.4+.6,d=j<5?1.6+.25*(j%2):4+j*.8;place[k]=[Math.cos(a)*d,.7+Math.abs(Math.sin(a))*d]});
    const now=this.tracks.map(()=>null);for(const t of this.tracks)t.path=[];
    // Off at a sprint, then he pulls up and lets it out: a captured cheer from head to foot, fists and a roar, arms thrown
    // open, or a leap. Nothing is put on top of it: arms, trunk and legs belong together.
    if(goal){
      const name=this.lib.moves['knees 2']&&noise(this.release,this.shooter.number+9)<.35?'knees 2':'knees',skip=0,open=1,[f,length]=this.lib.moves[name],at=Math.round((this.arrive+((this.down=name.startsWith('knees'))?1.7:2.2)-from)/D);
      this.shooter.joy=[name,open];this.shooter.deeds.push({at,end:Math.min(n+1,at+Math.floor((length/this.lib.fps-skip)/D)),frame:f+skip*this.lib.fps,rate:1,mirror:noise(this.release,this.shooter.number+3)<.5,...(this.down?{ground:9}:{})});
    }
    for(let i=0;i<=n;i++){
      const time=from+i*D,after=time-this.arrive;
      this.tracks.forEach((t,k)=>{
        t.push??=[0,0];let p=[...raw[k][i]];const last=now[k],old=last&&{...last,x:last.x-t.push[0],z:last.z-t.push[1]};
        if(this.skill&&!t.keeper){if(after>.35)p=[...raw[k][i]]}
        else if(t===this.shooter){
          if(this.header){
            // He holds his run until the ball is played in, bursts, gathers himself over the last two steps and jumps off the move.
            const u=time-this.release,k0=this.scene==='corner'?1:step(-3.6,-2.2,u),pace=v=>v<-1.15?.35+5.65*step(-1.95,-1.15,v):v<-.7?6:v<-.3?lerp(6,2.3,(v+.7)/.4):lerp(2.3,1.5,(v+.3)/.3);
            const in_=v=>{let x=0;for(let q=0;q>v;q-=.05)x-=pace(q-.025)*Math.min(.05,q-v);return x};
            const way=u<0?[strike[0]+dir[0]*in_(u),strike[1]+dir[1]*in_(u)]:[strike[0]+dir[0]*(u<.6?u*1.1*(1-u*.8):.35),strike[1]+dir[1]*(u<.6?u*1.1*(1-u*.8):.35)];
            p=u<.02?[lerp(p[0],way[0],k0),lerp(p[1],way[1],k0)]:way;
          }
          if(goal&&after>.1){const v=after<1.55||this.down?Math.min(7.6,old.pace+11*D):Math.max(.5,old.pace-8*D),l=Math.hypot(party[0]-old.x,party[1]-old.z)||1,s=Math.min(1,v*D/l);p=[old.x+(party[0]-old.x)*s,old.z+(party[1]-old.z)*s]}
        }else if(t===this.keeper){
          // He narrows the angle: on the line from the ball to the middle of the goal.
          // Short side steps until the ball is struck, never rooted to the spot.
          const q=step(this.release-1.9,this.release-.5,time),o=(this.scene==='penalty'?.25:.6)*(1-step(this.release-1.25,this.release-.2,time)),e=Math.sign(this.start.z-34)||1;p=[lerp(p[0],this.post[0],q)-(this.scene==='penalty'?0:o*.5),lerp(p[1],this.post[1],q)+e*o];
        }else if(goal&&after>.35&&old){
          // They gather round him on the far side from the lens, wherever he pulls up.
          const him=now[this.tracks.indexOf(this.shooter)];if(place[k]&&runs.indexOf(k)<2&&!t.flank){t.flank=Math.sign(old.x-him.x)||1;if(runs.indexOf(k)===1&&this.tracks[runs[0]].flank===t.flank)t.flank*=-1;place[k]=[t.flank*1.3,this.down?.35:.55];if(this.down&&runs.indexOf(k)===0)t.joins=true}const to=place[k]?[him.x+place[k][0],him.z+place[k][1]]:[old.x-3,old.z+(34-old.z)*.02],dx=to[0]-old.x,dz=to[1]-old.z,d=Math.hypot(dx,dz),top=place[k]?Math.min(7,t.joins?6.2:Math.sqrt(8*Math.max(0,d-.1))):1.15,v=Math.min(top,old.pace+(place[k]?7:1.2)*D,Math.max(0,d*3));
          const s=Math.max(v,old.pace-7*D);
          // The first to reach him goes down on his knees beside him; the others stay up, each at his own point of a captured cheer:
          // a jump with a fist, fists by the chest, then both up. It is left before a single arm goes out straight.
          // Whoever is almost there already when the scorer goes down has no run left to slide from.
          if(t.joins&&!t.glad&&this.shooter.doing!=null){t.far??=d>4.5;t.joins=t.far}
          if(t.joins&&!t.glad&&d<3.1&&old.pace>3.5&&this.shooter.doing!=null){t.glad=true;const name=this.shooter.joy[0]==='knees'?'knees 2':'knees',[f,length]=this.lib.moves[name];t.joy=[name,1];t.deeds.push({at:i,end:Math.min(n+1,i+Math.floor(length/this.lib.fps/D)),frame:f,rate:1,mirror:!this.shooter.deeds.at(-1).mirror,ground:9})}
          if(place[k]&&runs.indexOf(k)<4&&!t.glad&&(d<1||this.down&&d<4.6&&this.shooter.doing!=null&&!t.joins)&&s<3){t.glad=true;const [f]=this.lib.moves['f-cheer-02'],skip=d<1?[2.4,.5,1][runs.indexOf(k)%3]:.5;t.deeds.push({at:i,end:Math.min(n+1,i+Math.floor((5.95-skip)/D)),frame:f+skip*this.lib.fps,rate:1,mirror:runs.indexOf(k)%2>0,heading:Math.atan2(him.x-old.x,him.z-old.z)})}p=d>.15?[old.x+dx/d*s*D,old.z+dz/d*s*D]:[old.x,old.z];
        }else if(after>.35&&old&&!this.tackle){const s=Math.max(.6,old.pace-3*D),l=Math.hypot(old.vx,old.vz)||1;p=[old.x+old.vx/l*s*D,old.z+old.vz/l*s*D]}
        // In the middle of a tackle or a fall the captured body decides where he goes.
        const d=t.deeds.find(d=>i>=d.at&&i<d.end);
        if(d){d.i0??=i;d.base??=old?[last.x+last.vx*D,last.z+last.vz*D]:d.place??p;d.turn??=d.heading??(old&&old.pace>.5?Math.atan2(old.vx,old.vz):old?.heading??0);const c=this.lib.list[this.lib.clipOf[Math.floor(d.frame)]],f=d.frame+(d.i0-d.at)*D*this.lib.fps*d.rate,g=this.lib.gone(f,(i-d.i0)*D*this.lib.fps*d.rate,c),x=g[0]*(d.mirror?-1:1),s=Math.sin(d.turn),e=Math.cos(d.turn);p=[d.base[0]+x*e+g[1]*s,d.base[1]-x*s+g[1]*e];t.push=[0,0];t.doing=d.turn+g[2]*(d.mirror?-1:1);t.done=[p[0]-raw[k][i][0],p[1]-raw[k][i][1]];t.free=null}
        // Back in his own run he carries on at the pace the move left him with.
        else{t.doing=null;if(t.done&&(this.tackle||after<=.35)){const a=raw[k][Math.max(0,i-1)];t.free??={at:i-1,v:[last.vx-(p[0]-a[0])/D,last.vz-(p[1]-a[1])/D]};const u=(i-t.free.at)*D,w=u*Math.exp(-u/.22);p=[p[0]+t.done[0]+t.free.v[0]*w,p[1]+t.done[1]+t.free.v[1]*w]}}
        t.next=p;
      });
      // Shoulders need room.
      this.tracks.forEach((a,k)=>{for(let m=0;m<k;m++){const b=this.tracks[m];// In the tackle itself bodies do meet: the one going down keeps his line to the ball.
        if(this.tackle&&(a===this.winner&&b===this.shooter||b===this.winner&&a===this.shooter)&&time>this.release-1.2&&time<this.release+1.1)continue;
        if(a.joins&&b===this.shooter||b.joins&&a===this.shooter)continue;
        // A man on the ground takes up more of it, mostly in front of his hips.
        const spot=t=>{const o=t.doing!=null&&t.deeds.some(d=>d.ground)?.45:0;return [t.next[0]+t.push[0]+Math.sin(t.doing??0)*o,t.next[1]+t.push[1]+Math.cos(t.doing??0)*o,o]},A=spot(a),B=spot(b),room=(a.wall&&b.wall?.56:.95)+Math.max(A[2],B[2])*1.1;const dx=A[0]-B[0],dz=A[1]-B[1],d=Math.hypot(dx,dz)||.01;if(d>room)continue;
        const held=t=>t.doing!=null||(t===this.shooter||t===this.keeper)&&time>this.release-1.2,share=held(a)?0:held(b)?1:.5,f=(room-d)*.35;a.push[0]+=dx/d*f*share;a.push[1]+=dz/d*f*share;b.push[0]-=dx/d*f*(1-share);b.push[1]-=dz/d*f*(1-share)}});
      const ball=this.ball(time,true);
      this.tracks.forEach((t,k)=>{
        const free=t.strikes.some(s=>time>s.at-1.3&&time<s.at+.4)?.8:.985;t.push[0]*=free;t.push[1]*=free;
        const old=now[k];
        // After the ball has gone in, legs still need time to change pace and direction.
        if(t.doing==null&&goal&&after>.05&&old&&t!==this.keeper&&!t.strikes.some(s=>time<s.at+.45)){const f=[(t.next[0]+t.push[0]-old.x)/D-old.vx,(t.next[1]+t.push[1]-old.z)/D-old.vz],l=Math.hypot(...f),m=(place[k]?16:7)*D;if(l>m){t.next=[old.x+(old.vx+f[0]/l*m)*D-t.push[0],old.z+(old.vz+f[1]/l*m)*D-t.push[1]]}}
        const x=t.next[0]+t.push[0],z=t.next[1]+t.push[1],vx=old?(x-old.x)/D:0,vz=old?(z-old.z)/D:0;
        const q=old?{x,z,vx:lerp(old.vx,vx,.4),vz:lerp(old.vz,vz,.4)}:{x,z,vx,vz};q.pace=Math.hypot(q.vx,q.vz);q.ax=old?lerp(old.ax,clamp((q.vx-old.vx)/D,-9,9),.25):0;q.az=old?lerp(old.az,clamp((q.vz-old.vz)/D,-9,9),.25):0;
        let want;const toBall=Math.atan2(ball.x-x,ball.z-z),along=Math.atan2(q.vx,q.vz);
        const hit=t.strikes.find(s=>time>s.at+s.way[0].u-.3&&time<s.at+s.way.at(-1).u);
        const face=t.face?.(time);if(face!=null)want=face;
        else if(t.doing!=null)want=t.doing;
        else if(hit)want=hit.way[clamp(Math.round((time-hit.at-hit.way[0].u)/D),0,hit.way.length-1)].h;
        else if(this.header&&t===this.shooter&&time>this.release-.9&&time<this.arrive+.1)want=Math.atan2(dir[0],dir[1]);
        else if(t===this.keeper&&time>this.release-1.4)want=Math.atan2(this.start.x-x,this.start.z-z);
        else if(goal&&after>2.9&&t===this.shooter)want=Math.PI*1.04;
        else if(goal&&after>.35&&place[k]&&q.pace<1){const c=now[this.tracks.indexOf(this.shooter)];want=Math.atan2(c.x-x,c.z-z)}
        // The two who close him down never turn their back on him: they give ground sideways and backwards, square on for the last steps.
        else if(t.close&&time>this.release-2.4&&q.pace<(t.near?5:4.4)&&(t.near=true))want=toBall+(z<ball.z?1:-1)*.45*(1-step(this.release-1.1,this.release-.5,time));
        // The man the ball is played out to takes it half-turned: he sees the ball and the way up the pitch.
        else if(this.tackle&&t===this.relay.mate&&time>this.relay.pass-.6&&time<this.relay.at+.15&&q.pace<4.2)want=toBall+clamp(wrap(-Math.PI/2-toBall),-1.05,1.05)*.8*step(this.relay.pass-.6,this.relay.pass,time);
        // A defender near the ball stays goal-side and half-turned towards it, on his toes, and gives ground.
        else if(t.side!==this.attack&&!t.keeper&&!t.wall&&!(this.tackle&&(t===this.winner?time>this.release:t===this.relay.mate&&time>this.relay.at-.1))&&q.pace<(t.along?2.9:3.7)+(t.cover?.7:0)&&Math.hypot(ball.x-x,ball.z-z)<22)want=toBall+(z<ball.z?1:-1)*.5;
        // Waiting for a pass he stands and moves off side-on, so that he sees passer and goal; running on to it his hips stay half open.
        else if(t.watch?.some(w=>time>w.from&&time<w.to)&&q.pace<7){const w=t.watch.find(w=>time>w.from&&time<w.to),base=q.pace>1.2?along:Math.PI/2,o=wrap(toBall-base);w.side??=Math.sign(o)||1;want=base+w.side*Math.min(1.25,Math.abs(o))*lerp(.8,.28,step(w.play-.35,w.play+.35,time))*(1-.5*step(2.2,3.6,q.pace))}
        // Short adjustments are made facing the play; longer runs facing the way.
        else{const back=Math.abs(wrap(along-toBall))>2.1;const o=wrap(toBall-along),off=!this.tackle||t!==this.winner?Math.hypot(ball.x-x,ball.z-z)>2.2&&after<.5&&Math.abs(o)>.7:false;t.along=q.pace>(off?t.along?1.7:2.4:t.along?.55:.8)*(back&&after<.5?1.15:1);
          // On a longer run with the ball beside or behind him his hips stay a little open to it.
          want=t.along?along+(after<.5&&off?Math.sign(Math.sign(o)===-t.eye&&Math.abs(o)>2.4?t.eye:o)*Math.min(.45,Math.max(0,Math.abs(o)-1)*.6)*(1-step(6.5,7.5,q.pace)):0):q.pace>.3&&old?old.heading:toBall}
        const turn=old?((want-old.heading+Math.PI*5)%(Math.PI*2))-Math.PI:0;q.spin=old?lerp(old.spin,clamp(turn*7,-6.5,6.5),.35):0;q.heading=old?old.heading+q.spin*D:want;
        // The captured run-up brings its own turn of the body.
        if(hit&&old){const k=step(hit.way[0].u-.3,hit.way[0].u+.1,time-hit.at);q.heading=old.heading+lerp(q.spin*D,wrap(want-old.heading),k)}
        if(face!=null&&old)q.heading=old.heading+wrap(want-old.heading)*.75;
        if(t.doing!=null&&old)q.heading=old.heading+wrap(t.doing-old.heading)*.5;
        // Defenders near the ball and the keeper wait low, on bent knees.
        const d=Math.hypot(ball.x-x,ball.z-z);q.low=t===this.keeper?(after>.6?0:time>this.release-2.2?.75:.82):t.side!==this.attack&&!t.wall&&!t.contest&&d<(t.crouch?14:12)&&q.pace<(t.crouch?3.6:2.9)&&after<(this.tackle?-1.2:.2)&&this.scene!=='freeKick'&&this.scene!=='penalty'?.8:0;t.crouch=!!q.low;q.ready=q.low&&t!==this.keeper?1:0;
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
    if(S==='freeKick')for(const t of this.tracks){if(t===this.shooter||t===this.keeper)continue;const l=line(t);if(t.wall)for(let i=0;i<=n;i++)l[i]=[...t.wall];else if(t.side!==this.attack)for(let i=0;i<=n;i++)l[i]=ten(l[i]);}
    if(S==='freeKick'){
      // One of the attackers waits level with the wall, wide of it, his marker at his shoulder; as the ball is struck both go in for what the keeper may spill.
      const wall=this.tracks.filter(t=>t.wall).map(t=>t.wall),x0=wall.length?Math.max(...wall.map(w=>w[0])):sx+9.2,mid=wall.length?wall.reduce((m,w)=>m+w[1],0)/wall.length:34,far=mid>34.5||mid>33.5&&sz>34?-1:1,go=on(this.release-.05);
      this.tracks.filter(t=>!t.wall&&!t.keeper&&t!==this.shooter).forEach(t=>{const l=line(t),d=t.side!==this.attack,from=[x0-(d?-.5:.35),mid+far*(d?5:6.1)],to=[d?100.6:99.4,34+far*(d?3.4:4.4)],x=to[0]-from[0],z=to[1]-from[1],w=Math.hypot(x,z)||1;for(let i=0;i<=n;i++){const u=Math.max(0,(i-go)*D-(d?.14:0)),g=6.6*(u-(1-Math.exp(-u*2.2))/2.2),k=w*(1-Math.exp(-g/w));l[i]=[from[0]+x/w*k,from[1]+z/w*k]}});
    }
    if(S==='penalty'){let j=0;for(const t of this.tracks){if(t===this.shooter||t===this.keeper)continue;const l=line(t),o=[87.3-(j%2)*.8,34+[-6.5,-4.6,4.8,6.6][j%4]],go=on(this.release);for(let i=0;i<=n;i++)l[i]=[o[0]+Math.max(0,i-go)*D*2.4,o[1]];j++}}
    if(S==='corner')this.box(raw,from,D,n);
    if(S===null||S==='corner'&&!this.header)this.support(raw,from,D,n);
    // Waiting men are never still for long: a few steps this way or that, a look, another few steps.
    const busy=new Set([this.shooter?.id,...this.moves.flatMap(m=>[m.source,m.receiver])]);
    for(const t of this.tracks){
      if(t.keeper||t.wall||t===this.shooter||S===null||S==='through'||t===this.winner||S==='corner'||S!=='penalty'&&S!=='freeKick'&&busy.has(t.id))continue;
      const l=line(t),o=[0,0],a=[0,0],b=[0,0],stop=S==='penalty'?this.release-1.6:this.arrive;let next=noise(t.number,31)*1.6,begin=0,time=1,j=0;
      for(let i=0;i<=n;i++){
        const u=i*D;if(u>=next&&from+u<stop){a[0]=o[0];a[1]=o[1];const w=noise(t.number,j*3+41)*Math.PI*2,r=.6+noise(t.number,j*3+42)*1.1;b[0]=S==='penalty'?-Math.abs(Math.cos(w))*r:Math.cos(w)*r;b[1]=Math.sin(w)*r;begin=u;time=Math.max(.9,Math.hypot(b[0]-a[0],b[1]-a[1])/1.7);next=u+time+.15+noise(t.number,j*3+43)*.8;j++}
        if(j){const k=step(begin,begin+time,u);o[0]=lerp(a[0],b[0],k);o[1]=lerp(a[1],b[1],k)}
        // On the move already: then this is not needed.
        const p=l[Math.max(0,i-12)],q=l[Math.min(n,i+12)],w=1-step(.5,1.4,Math.hypot(q[0]-p[0],q[1]-p[1])/(24*D));t.idle=(t.idle??w)+(w-(t.idle??w))*.08;(t.stray??=[]).push([o[0]*t.idle,o[1]*t.idle]);
      }
      for(let i=0;i<=n;i++)l[i]=[l[i][0]+t.stray[i][0],l[i][1]+t.stray[i][1]];
    }
    if(S==='through'){
      const pass=this.moves.at(-2),run=line(this.shooter),w=this.run,hit=on(this.release),land=on(pass.land),off=on(pass.release);
      // The runner: jogging on the shoulder of the last man, then away as the pass is hit.
      run[hit]=[sx,sz];for(let i=hit-1;i>=0;i--){const v=i>=land?lerp(7,5.4,(i-land)/Math.max(1,hit-land)):i>=off+4?8.1:lerp(3.1,8.1,step(off-14,off+4,i));run[i]=[run[i+1][0]-w[0]*v*D,run[i+1][1]-w[1]*v*D]}
      // The passer comes at them with the ball, one man closes on him, the third attacker makes his own run.
      const aim=[pass.to[0]-pass.from[0],pass.to[1]-pass.from[1]],al=Math.hypot(...aim)||1;
      for(const t of [...this.tracks].sort((a,b)=>(b.id===pass.source)-(a.id===pass.source))){if(t.keeper||t===this.shooter)continue;const l=line(t),mine=t.id===pass.source;if(mine){for(let i=0;i<off;i++){const q=(off-i)*D,g=4.1*q-.25*q*q;l[i]=[l[off][0]-(aim[0]/al*.75+.25)*g+(l[i][0]-l[off][0])*.2,l[off][1]-aim[1]/al*.45*g+(l[i][1]-l[off][1])*.2]}for(let i=off+1;i<=n;i++){const q=(i-off)*D;l[i]=[l[off][0]+4.4*q*Math.exp(-q*.12),l[off][1]+(l[i][1]-l[off][1])*.5]}}
        else if(t.side===this.attack){
          // Level with the runner and well to one side of him, he times his run: still at full pace into the far side of the box as the shot is hit, never waiting there for it.
          const go=q=>q<0?3*q:3*q+3.6*(q-(1-Math.exp(-q*1.6))/1.6),most=101-go((hit-off)*D+.25),x0=Math.min(l[off][0],most,run[off][0]-.3),away=l[off][1]-run[off][1],hand=Math.abs(away)>4?Math.sign(away):Math.sign(34-run[off][1])||1,z0=run[off][1]+hand*Math.max(7.5,Math.abs(away)),z1=run[hit][1]+hand*6.5,far=go((hit-off)*D);
          for(let i=0;i<=n;i++){const g=go((i-off)*D),x=x0+g;l[i]=[x<99?x:99+3.6*(1-Math.exp(-(x-99)/3.6)),lerp(z0,z1,clamp(g/far,-.4,1.15))]}
        }}
      // The last two defenders hold the line on either side of the pass; it goes between them and they chase.
      const gap=run[off],back=this.tracks.filter(t=>t.side!==this.attack&&!t.keeper).sort((a,b)=>Math.hypot(line(a)[off][0]-gap[0],line(a)[off][1]-gap[1])-Math.hypot(line(b)[off][0]-gap[0],line(b)[off][1]-gap[1])).slice(0,2);
      const lane=pass.from[1]+(pass.to[1]-pass.from[1])*clamp((gap[0]+.8-pass.from[0])/(pass.to[0]-pass.from[0]),0,1);back.sort((a,b)=>line(a)[off][1]-line(b)[off][1]);
      for(const t of this.tracks){if(t.keeper||t.side===this.attack||back.includes(t))continue;const l=line(t);for(let i=0;i<=n;i++){const q=Math.max(-2.2,(i-off)*D),b=line(this.by.get(pass.source)??this.shooter),o=i<=off?b[i]:[lerp(b[off][0],pass.to[0],step(-.6,4.2,q)),lerp(b[off][1],pass.to[1],step(-.6,4.2,q))],x=104-o[0],z=34-o[1],d=Math.hypot(x,z)||1,k=lerp(5.2,2.5,step(-2.2,-.2,q));l[i]=[o[0]+x/d*k,o[1]+z/d*k+.6]}}
      back.forEach((t,j)=>{const l=line(t),o=j?1:-1;let x=gap[0]+.7,z=lane+o*(2.9+j*.5),vx=0,vz=0;for(let i=off;i>=0;i--)l[i]=[x-(off-i)*D*2.1+((off-i)*D)**2*.22,z+o*(off-i)*D*.4];for(let i=off+1;i<=n;i++){const me=run[Math.min(i,hit)],late=i-off<7?0:1,gx=me[0]+(j?-1.4:-.6)-x,gz=me[1]+o*1.25-z,d=Math.hypot(gx,gz)||1,v=late*Math.min(7.7,d*2.4),ax=gx/d*v-vx,az=gz/d*v-vz,a=Math.hypot(ax,az)||1,m=Math.min(1,8*D/a);vx+=ax*m;vz+=az*m;x+=vx*D;z+=vz*D;l[i]=[x,z]}t.chase=true});
      const free=[...run],r=8;for(let i=0;i<=n;i++){if(Math.abs(i-hit)<9)continue;let x=0,z=0;for(let k=-r;k<=r;k++){const q=free[clamp(i+k,0,n)];x+=q[0]/(2*r+1);z+=q[1]/(2*r+1)}if(i<hit)run[i]=[x,z]}
    }
  }
  // A chance in open play, step by step. Those without the ball attack different places in front of goal (near post, far
  // post, the spot, the edge for a ball laid back), wait until it is on and arrive with the shot, never past the last
  // defender before the pass. Against them one closes the ball down from the goal side, one covers behind his inside
  // shoulder, the others pick up a man each and stay between him and the goal.
  support(raw,from,D,n){
    const line=t=>raw[this.tracks.indexOf(t)],on=time=>clamp(Math.round((time-from)/D),0,n),R=this.release,hit=[this.start.x,this.start.z],shot=[this.end.x-hit[0],this.end.z-hit[1]],sl=Math.hypot(...shot)||1,corner=this.scene==='corner'?this.moves.find(m=>m.dead):null,open=corner?corner.land:from,last=this.moves.slice(0,-1).findLast(m=>m.source!==m.receiver),free=last?.release??R-1;
    // Where the ball is, and who has it, from the plan of the passes.
    const at=time=>{const m=this.moves.findLast(m=>m.release<=Math.min(time,R-.01));if(!m)return this.moves[0].from;const u=(time-m.release)/Math.max(.01,m.land-m.release);return u<1?[lerp(m.from[0],m.to[0],u),lerp(m.from[1],m.to[1],u)]:line(this.by.get(m.receiver)??this.shooter)[on(time)]??m.to};
    const till=t=>Math.max(open,...this.moves.slice(0,-1).flatMap(m=>m.source===t.id?[m.release+.25]:m.receiver===t.id?[m.land+.1]:[])),men=this.tracks.filter(t=>!t.keeper&&t!==this.shooter&&t.id!==corner?.source&&till(t)<R-.3),side=Math.sign(hit[1]-34)||1,goal=q=>{const x=104-q[0],z=34-q[1],d=Math.hypot(x,z)||1;return [x/d,z/d,d]};
    const clear=q=>{const x=q[0]-hit[0],z=q[1]-hit[1],k=clamp((x*shot[0]+z*shot[1])/sl,0,sl);return Math.hypot(x,z)>4.4&&Math.hypot(x-shot[0]/sl*k,z-shot[1]/sl*k)>1.9};
    const zones=[[99.4,34-side*4.8],[93.4,34-side*2.6],[99.6,34+side*3.4],[88,34-side*3],[92,34-side*12],[86.5,34+side*7]].filter(clear),all=[];
    const add=(t,home,far,more)=>{
      const i0=on(till(t)),l=line(t),o=l[i0],x=o[0]-home[0],z=o[1]-home[1],d=Math.hypot(x,z)||1,k=i0?1:Math.min(1,far/d);
      const p=[clamp(home[0]+x*k,1,103),clamp(home[1]+z*k,1,67)],b=l[Math.min(n,i0+2)],a=l[Math.max(0,i0-2)];all.push({t,l,i0,p,home,v:i0?[(b[0]-a[0])/(4*D),(b[1]-a[1])/(4*D)]:[0,0],was:[],...more});
    };
    // The best places are filled first, each by the man who is nearest to it.
    const mine=men.filter(t=>t.side===this.attack);
    for(const z of zones){
      const o=t=>line(t)[on(R)],t=mine.sort((a,b)=>Math.hypot(o(a)[0]-z[0],(o(a)[1]-z[1])*1.6)-Math.hypot(o(b)[0]-z[0],(o(b)[1]-z[1])*1.6)).shift();if(!t)break;
      add(t,[z[0]-(corner?2.8:5)-noise(t.number,61)*1.2,z[1]+(Math.sign(z[1]-34)||1)*(1.5+noise(t.number,62)*2)],4,{z,go:R-1.6+noise(t.number,63)*.3});
    }
    const runs=[...all],back=men.filter(t=>t.side!==this.attack).sort((a,b)=>{const e=on(R-1);return Math.hypot(line(a)[e][0]-hit[0],line(a)[e][1]-hit[1])-Math.hypot(line(b)[e][0]-hit[0],line(b)[e][1]-hit[1])}),left=[...runs].sort((a,b)=>b.z[0]-a.z[0]);
    back.forEach((t,j)=>{
      const b=at(till(t)),g=goal(b),man=j>1?left.shift():null,s=Math.sign(34-b[1])||1,h=man?[man.home[0]+1.5,man.home[1]]:[b[0]+g[0]*(j?6.5:4.5),b[1]+g[1]*(j?6.5:4.5)+(j?s*2:0)];add(t,h,j?5:3.5,{role:j,man});
    });
    let was=null;
    for(let i=0;i<=n;i++){
      const time=from+i*D,b=at(time),pace=was?[(b[0]-was[0])/D,(b[1]-was[1])/D]:[0,0],seen=time>R+.18,g=goal(b),lim=Math.hypot(...pace)>9?0:1;was=[...b];
      const back=Math.max(b[0],...all.filter(m=>m.t.side!==this.attack).map(m=>m.p[0]));
      for(const m of all){
        if(i<m.i0){m.p=[...m.l[i]];m.was.push([...m.p]);continue}
        m.was.push([...m.p]);let aim,top;
        if(m.t.side===this.attack){
          const j=Math.sin(time*1.9+m.t.number)*1.1,e=Math.cos(time*1.5+m.t.number*2)*1.1;aim=seen?[101,lerp(m.p[1],this.end.z,.35)]:time>m.go?m.z:[m.home[0]+j,m.home[1]+e];top=seen?6.4:time>m.go?7.4:3;
          if(time<free)aim=[Math.min(aim[0],back-.2),aim[1]];
        }else if(seen){aim=[102.6,lerp(m.p[1],this.end.z,.4)];top=6.4}
        else if(m.man){const q=m.man.was[Math.max(0,i-3)]??m.man.p,h=goal(q),x=b[0]-q[0],z=b[1]-q[1],d=Math.hypot(x,z)||1;aim=[q[0]+h[0]*1+x/d*.5,q[1]+h[1]*1+z/d*.5];top=7.8}
        else if(m.role>1){aim=[Math.max(b[0]+2,97),34-side*3];top=7.4}
        else{const s=Math.sign(34-b[1])||1,f=m.role?4.4:1.8,q=[b[0]+pace[0]*.3*lim,b[1]+pace[1]*.3*lim];aim=[q[0]+g[0]*f,q[1]+g[1]*f+(m.role?s*1.7:0)];top=7.8}
        aim[0]=clamp(aim[0],1,103);aim[1]=clamp(aim[1],1,67);
        const x=aim[0]-m.p[0],z=aim[1]-m.p[1],d=Math.hypot(x,z)||1e-3,v=Math.min(top,d*2.3),ax=(x/d*v-m.v[0])*5,az=(z/d*v-m.v[1])*5,k=Math.min(1,8/(Math.hypot(ax,az)||1));m.v[0]+=ax*k*D;m.v[1]+=az*k*D;
      }
      // Room for each other, and for the man with the ball.
      const own=line(this.shooter)[i];
      for(const m of all){if(i<m.i0)continue;for(const q of [...all.filter(q=>q!==m).map(q=>q.p),own]){const x=m.p[0]-q[0],z=m.p[1]-q[1],d=Math.hypot(x,z)||.01,room=q===own&&m.t.side===this.attack?3:1;if(d<room){m.v[0]+=x/d*(room-d)*12*D;m.v[1]+=z/d*(room-d)*12*D}}}
      for(const m of all){if(i<m.i0)continue;m.p=[clamp(m.p[0]+m.v[0]*D,1,103.8),clamp(m.p[1]+m.v[1]*D,1,67)];m.l[i]=[...m.p]}
    }
  }
  // The box at a corner, step by step. Everybody jostles until the ball is hit, then the attackers burst into different
  // zones at five metres a second and their markers go with them a moment later; nobody watches. When the ball is met they
  // all need a fifth of a second to see where it goes: attackers follow in for the rebound, defenders fall back on the line.
  box(raw,from,D,n){
    const pass=this.moves.at(-2);if(!pass)return;
    const off=pass.release,busy=new Set([this.shooter.id,...this.moves.flatMap(m=>[m.source,m.receiver])]),side=pass.from[1]<34?-1:1,hit=[this.start.x,this.start.z],line=t=>raw[this.tracks.indexOf(t)],on=time=>clamp(Math.round((time-from)/D),0,n);
    const men=this.tracks.filter(t=>!t.keeper&&!busy.has(t.id)&&line(t)[on(off)][0]>78),near=(t,q)=>Math.hypot(line(t)[on(off)][0]-q[0],line(t)[on(off)][1]-q[1]);
    let zones=[[99.8,34+side*4.6],[98.6,34-side*6],[93.2,34+side*2],[96.8,34-side*1.5],[89,34-side*5]].filter(q=>Math.hypot(q[0]-hit[0],q[1]-hit[1])>3.2);
    const all=[];
    for(const t of men.filter(t=>t.side===this.attack)){
      const z=zones.sort((a,b)=>near(t,a)-near(t,b)).shift()??[90,34];const w=[z[0]-4.6-noise(t.number,61)*1.6,z[1]+(noise(t.number,62)-.5)*5],o=line(t)[on(off)],d=Math.hypot(o[0]-w[0],o[1]-w[1]),k=Math.min(1,2.2/(d||1)),p=[w[0]+(o[0]-w[0])*k,w[1]+(o[1]-w[1])*k];all.push({t,z,p:[...p],home:p,v:[0,0],go:off-.1+noise(t.number,63)*.3,was:[]});
    }
    const posts=[[102.6,34+side*3.2],[99.4,34+side*.5],[98.4,34-side*4]],left=[...all];
    for(const t of men.filter(t=>t.side!==this.attack).sort((a,b)=>Math.min(...all.map(m=>near(a,m.home)),99)-Math.min(...all.map(m=>near(b,m.home)),99))){
      const man=left.sort((a,b)=>near(t,a.home)-near(t,b.home)).shift(),z=man?null:posts.shift()??[97,34],h=man?[man.home[0]+.9,man.home[1]+(34-man.home[1])*.06]:[...z];all.push({t,man,z,p:[...h],home:h,v:[0,0],go:off+.12,was:[]});
    }
    for(let i=0;i<=n;i++){
      const time=from+i*D,seen=time>this.release+.18;
      for(const m of all){
        m.was.push([...m.p]);const j=Math.sin(time*2.1+m.t.number)*.55,e=Math.cos(time*1.7+m.t.number*2)*.55;let aim,top;
        if(m.t.side===this.attack){aim=seen?[101.4,lerp(m.p[1],this.end.z,.4)]:time>m.go?m.z:[m.home[0]+j,m.home[1]+e];top=seen?6.6:time>m.go?7.2:2.4}
        else if(m.man){const q=m.man.was[Math.max(0,i-3)]??m.man.p,x=104-q[0],z=34-q[1],d=Math.hypot(x,z)||1;aim=seen?[102.8,lerp(m.p[1],this.end.z,.35)]:[q[0]+x/d*.95,q[1]+z/d*.95];top=seen?6.6:7.6}
        else{const x=hit[0]-m.z[0],z=hit[1]-m.z[1],d=Math.hypot(x,z)||1,k=time>m.go?Math.max(0,1-2.4/d)*.7:0;aim=seen?[103.2,lerp(m.p[1],this.end.z,.45)]:[m.z[0]+x*k+(k?0:j*.6),m.z[1]+z*k+(k?0:e*.6)];top=seen?6.6:time>m.go?6.4:2.2}
        const x=aim[0]-m.p[0],z=aim[1]-m.p[1],d=Math.hypot(x,z)||1e-3,v=Math.min(top,d*2.4),ax=(x/d*v-m.v[0])*5,az=(z/d*v-m.v[1])*5,k=Math.min(1,8.5/(Math.hypot(ax,az)||1));m.v[0]+=ax*k*D;m.v[1]+=az*k*D;
      }
      for(const m of all)for(const q of all){if(m===q)continue;const x=m.p[0]-q.p[0],z=m.p[1]-q.p[1],d=Math.hypot(x,z)||.01;if(d<.9){m.v[0]+=x/d*(.9-d)*12*D;m.v[1]+=z/d*(.9-d)*12*D}}
      for(const m of all){m.p=[clamp(m.p[0]+m.v[0]*D,70,103.8),clamp(m.p[1]+m.v[1]*D,2,66)];line(m.t)[i]=[...m.p]}
    }
  }
  plan(raw,from,D,n,dir){
    for(const t of this.tracks){t.strikes=[];t.taps=[];t.deeds=[]}
    const pace=(line,i)=>{const a=line[clamp(i-3,0,n)],b=line[clamp(i+3,0,n)];return [(b[0]-a[0])/(6*D),(b[1]-a[1])/(6*D)]};
    const kick=(m,j,shot)=>{
      const t=shot?this.shooter:this.by.get(m.source);if(shot&&(this.tackle||this.skill))return;
      if(!t||t.keeper||shot&&this.header||!shot&&(m.source===m.receiver||m.release<from-.2))return;
      const line=raw[this.tracks.indexOf(t)],at=shot?this.release:m.release,to=shot?[this.end.x,this.end.z]:m.to,fixed=shot||m.dead,own=shot?[this.start.x,this.start.z]:m.dead?m.from:line[clamp(Math.round((at-from)/D),0,n)];
      const heading=shot?Math.atan2(dir[0],dir[1]):Math.atan2(to[0]-own[0],to[1]-own[1]),far=Math.hypot(to[0]-own[0],to[1]-own[1]),name=shot||far>(m.dead?13:26)?'drive':'pass';
      // He comes at an angle, from the side his run brings him; that also decides the foot.
      const v=pace(line,Math.round((at-.8-from)/D)),speed=Math.hypot(...v),bend=speed>1?wrap(Math.atan2(v[0],v[1])-heading):0,foot=bend>.3&&bend<2.4?-1:1;
      // A captured kick, turned so that its ball goes to the target; the run-up and the steps after it are the real ones.
      const L=this.lib,kinds=name==='drive'?[6]:[0,1],[,contact,bx,bz,angle]=L.kicks[kinds[Math.floor(noise(this.release*13+j,t.number)*kinds.length)]],rate=name==='drive'?1.12:.98,c0=L.list[L.clipOf[Math.floor(contact)]],still=shot&&(this.scene==='freeKick'||this.scene==='penalty'),ahead=Math.min(still||m.dead?.72:.45,(contact-c0.from-1)/L.fps/rate),out=still||m.dead?.6:name==='drive'?.4:.3;
      const root=heading-angle*foot,s={at,heading,foot,name,shot,spot:shot?this.start.clone():m.dead?V3(m.from[0],.11,m.from[1]):null,root,bx:bx*foot,bz,contact,rate,way:[]};t.strikes.push(s);
      const K=Math.round(ahead/D),A=Math.round(out/D),c=Math.cos(root),e=Math.sin(root),point=[0,0];
      // The captured men strolled up to the ball; in play he comes at a run and only checks for the last stride.
      const more=still?this.scene==='freeKick'?2:1.4:m.dead?.6:!shot&&this.tackle&&t===this.winner?this.tackle.manner==='step'?1.9:3:name==='drive'?2.3:1.9,swift=Math.min(more,Math.max(.6,speed)),run=u=>u<0?-swift*u*u/ahead*.62:swift*.45*u;
      for(let i=-K;i<=A;i++){const g=L.gone(contact,i*D*L.fps*rate,c0),x=g[0]*foot,q=run(i*D);s.way.push({u:i*D,x:x*c+g[1]*e+Math.sin(heading)*q,z:-x*e+g[1]*c+Math.cos(heading)*q,h:root+g[2]*foot})}
      const way=s.way.map(w=>[w.x,w.z]);
      if(fixed){point[0]=s.spot.x-(s.bx*c+bz*e);point[1]=s.spot.z-(-s.bx*e+bz*c)}else{point[0]=own[0];point[1]=own[1]}
      const hit=Math.round((at-from)/D),old=line.map(q=>[...q]),at0=i=>[point[0]+way[i-hit+K][0],point[1]+way[i-hit+K][1]];
      // Earlier movement shifts gradually, so nobody has to turn back to find his run-up.
      const a=clamp(hit-K,0,n),z=clamp(hit+A,0,n);
      // Straight after winning the ball the run stays as it was up to the kick; what he brakes for it shows afterwards.
      const won=!shot&&this.tackle&&t===this.winner;if(won){const p=at0(a);point[0]+=old[a][0]-p[0];point[1]+=old[a][1]-p[1]}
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
    };
    this.moves.forEach((m,j)=>kick(m,j,j===this.moves.length-1));
    // A header is met at the end of a run towards the ball's fall, not by a last-moment dash.
    if(this.header){const line=raw[this.tracks.indexOf(this.shooter)],e=clamp(Math.round((this.release-from)/D),0,n),s=this.strikeSpot(),g=[s[0]-line[e][0],s[1]-line[e][1]];for(let i=0;i<=n;i++){const w=step(0,e,i);line[i]=[line[i][0]+g[0]*w,line[i][1]+g[1]*w]}}
    // Defending: the nearest man closes the ball down goal-side, checks at two metres and shows the
    // shooter one way; the next one covers behind his shoulder.
    const own=raw[this.tracks.indexOf(this.shooter)],end=clamp(Math.round((this.release-from)/D),0,n),gone=q=>Math.hypot(q[0]-own[end][0],q[1]-own[end][1]);
    if(!this.scene||this.scene==='corner')this.tracks.map((t,k)=>[t,k]).filter(([t])=>t.side!==this.attack&&!t.keeper).sort((a,b)=>gone(raw[a[1]][end])-gone(raw[b[1]][end])).slice(0,2).forEach(([t,k],j)=>{
      const line=raw[k];if(gone(line[end])>(j?16:14))return;if(this.header&&!j)t.contest=true;t.close=true;
      const lateral=line[end][1]<own[end][1]?-1:1,want=i=>{const o=own[Math.min(i,end)],x=104-o[0],z=34-o[1],l=Math.hypot(x,z)||1,d=this.header?(j?2.4:.35):j?3.6:1.8,s=(this.header?(j?1.8:.95):j?1.5:.75)*lateral;return [o[0]+x/l*d-z/l*s*Math.sign(x||1),o[1]+z/l*d+x/l*s]};
      const shift=line.map((q,i)=>{if(i>end)return null;const w=step(end-Math.round(3/D),end-Math.round((j?.6:1)/D),i)*(j?.8:.95),g=want(i);return [(g[0]-q[0])*w,(g[1]-q[1])*w]});
      for(let i=end+1;i<=n;i++){const w=1-step(end,end+44,i);shift[i]=[shift[end][0]*w,shift[end][1]*w]}
      for(let i=0;i<=n;i++){let x=0,y=0;for(let q=-5;q<=5;q++){const g=shift[clamp(i+q,0,n)];x+=g[0]/11;y+=g[1]/11}line[i]=[line[i][0]+x,line[i][1]+y]}
    });
    if(this.tackle)kick(this.slide(raw,from,D,n),this.moves.length,false);else if(!this.skill)this.duels(raw,from,D,n,dir);
    // Play stays inside the lines; only the man at a corner starts behind them and steps in after his kick.
    this.tracks.forEach((t,k)=>{if(t.keeper)return;const kick=this.moves.filter(m=>m.dead&&m.source===t.id).reduce((m,v)=>Math.max(m,v.release),-1e9);
      for(let i=0;i<=n;i++){const w=step(kick+.4,kick+1.6,from+i*D),q=raw[k][i],x=clamp(q[0],.7,104.3),z=clamp(q[1],.7,67.3);raw[k][i]=[lerp(q[0],x,w),lerp(q[1],z,w)]}});
    // Nobody outruns a sprinter: where a run would be too fast he sets off from nearer.
    for(const line of raw)for(let i=n-1;i>=0;i--){const x=line[i][0]-line[i+1][0],y=line[i][1]-line[i+1][1],d=Math.hypot(x,y),top=8.6*D;if(d>top)line[i]=[line[i+1][0]+x/d*top,line[i+1][1]+y/d*top]}
    // Legs need time to change pace: a corner in a path is rounded, except where a boot has to meet the ball.
    const fixed=[this.release,...this.moves.map(m=>m.release),...(this.tackle?[this.tackle.hit]:[])].map(v=>Math.round((v-from)/D)),most=13*D*D;
    raw.forEach((line,k)=>{const t=this.tracks[k],pins=t===this.shooter||t===this.winner||this.moves.some(m=>m.source===t.id)?fixed:[];
      for(let r=0;r<80;r++){let busy=false;for(let i=1;i<n;i++){if(pins.some(q=>Math.abs(i-q)<(this.tackle?3:4))||t.deeds.some(d=>i>=d.at-2&&i<=d.end+1))continue;const x=line[i+1][0]-2*line[i][0]+line[i-1][0],y=line[i+1][1]-2*line[i][1]+line[i-1][1],a=Math.hypot(x,y);if(a>most){const w=(a-most)/a*.5;line[i]=[line[i][0]+x*w,line[i][1]+y*w];busy=true}}if(!busy)break}});
  }
  // Man against man: a sliding tackle at the shooter's feet, a fall over it, a shirt held at a corner.
  duels(raw,from,D,n,dir){
    const L=this.lib,on=time=>clamp(Math.round((time-from)/D),0,n),line=t=>raw[this.tracks.indexOf(t)],sx=this.start.x,sz=this.start.z,seed=this.release*31+this.shooter.number;
    const add=(t,name,time,length,more={})=>t.deeds.push({at:Math.round((time-from)/D),end:Math.round((time+length)/D-from/D),frame:L.moves[name][0]+(more.skip??0)*L.fps,rate:1,mirror:false,...more});
    // Brings a man to a place by a certain time without a jump.
    const lead=(t,i,place,within)=>{const l=line(t),d=[place[0]-l[i][0],place[1]-l[i][1]];for(let k=0;k<=n;k++){const w=k<i?step(i-within/D,i,k):1;l[k]=[l[k][0]+d[0]*w,l[k][1]+d[1]*w]}};
    const open=!this.header&&(this.scene===null||this.scene==='through'||this.scene==='corner'),tight=sx>98.5;
    if(open&&sx<101&&noise(seed,11)<(this.scene==='through'?.7:tight?.85:.4)){
      const i=on(this.release-.25),men=this.tracks.filter(t=>t.side!==this.attack&&!t.keeper).sort((a,b)=>Math.hypot(line(a)[i][0]-sx,line(a)[i][1]-sz)-Math.hypot(line(b)[i][0]-sx,line(b)[i][1]-sz)),t=men[this.scene==='through'?1:0];
      if(t&&i>20){
        // He goes to ground from the side and gets there a moment late.
        const trip=this.kind!=='goal'&&noise(seed,12)<.65,q=line(t)[i],side=Math.sign((q[0]-sx)*-dir[1]+(q[1]-sz)*dir[0])||1,ahead=trip?1.25:tight&&this.scene!=='through'?1.35:1.9,a=this.scene==='through'?.62:1.25,past=this.scene==='through'?.4:0,to=[sx+dir[0]*ahead-dir[1]*side*past,sz+dir[1]*ahead+dir[0]*side*past];
        const way=[dir[0]*Math.cos(a)+dir[1]*side*Math.sin(a),dir[1]*Math.cos(a)-dir[0]*side*Math.sin(a)],place=[to[0]-way[0]*3.9,to[1]-way[1]*3.9];
        if(Math.hypot(place[0]-q[0],place[1]-q[1])<7){lead(t,i,place,2.6);const l=line(t);for(let k=Math.max(0,i-Math.round(1.1/D));k<i;k++){const w=step(i-1.1/D,i-.3/D,k),b=(i-k)*D*5.2;l[k]=[lerp(l[k][0],place[0]-way[0]*b,w),lerp(l[k][1],place[1]-way[1]*b,w)]}add(t,'slide',this.release-.25,2.1,{heading:Math.atan2(way[0],way[1]),mirror:side<0,ground:1.35});t.slides=true;
          if(trip)add(this.shooter,'128_11',this.release+.42,2.75,{ground:1.7,mirror:side>0})}
      }
    }
    // The nearest man still on his feet throws a leg across the shot, hands behind his back.
    if(open){
      const [f,len]=L.moves.block,rate=1.25,peak=18,i=on(this.release-.44),t=this.tracks.filter(t=>t.side!==this.attack&&!t.keeper&&!t.deeds.length).sort((a,b)=>Math.hypot(line(a)[i][0]-sx,line(a)[i][1]-sz)-Math.hypot(line(b)[i][0]-sx,line(b)[i][1]-sz))[0];
      if(t&&i>12){
        const q=line(t)[i],off=(q[0]-sx)*-dir[1]+(q[1]-sz)*dir[0],side=Math.sign(off)||1,h=Math.atan2(-dir[0],-dir[1]),c=L.list[L.clipOf[f]],reach=Math.abs(L.gone(f,peak,c)[0]+L.foot(f+peak,1)[0])+.24,d=1.75;
        // Facing the ball, his right is the side the clip steps to; the other way round it is mirrored.
        const place=[sx+dir[0]*d-dir[1]*side*reach,sz+dir[1]*d+dir[0]*side*reach],right=-Math.cos(h)*-dir[1]+Math.sin(h)*dir[0];
        if(Math.hypot(place[0]-q[0],place[1]-q[1])<6&&Math.hypot(place[0]-this.post[0],place[1]-this.post[1])>1.3){lead(t,i,place,2);add(t,'block',this.release-.44,len/L.fps/rate,{heading:h,mirror:right*side>0,rate});t.blocks=right*side>0?0:1;const u=d/this.end.distanceTo(this.start);t.stop=this.way(this.release+this.flight*u);t.stop.y=clamp(t.stop.y,.14,.5);t.stop.add(V3(-dir[1]*side*.2,0,dir[0]*side*.2))}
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
    if(this.skill){this.dribble();return}
    const waits=this.scene==='freeKick'||this.scene==='penalty';
    const D=.05,legs=this.legs=[],toe=(t,time)=>{const p=this.at(t,time),s=Math.sin(p.heading),c=Math.cos(p.heading),f=this.feet(t,time),k=f[1][2]>f[0][2]-.12?1:0,d=Math.max(.36,f[k][2]+.29),wide=f[k][0]+Math.sign(f[k][0]-f[1-k][0])*Math.max(0,.17-Math.abs(f[k][0]));toe.foot=k?1:-1;return V3(p.x+s*d+c*wide,.11,p.z+c*d-s*wide)};
    let ball=null,from=this.begin;if(waits){legs.push({t0:from,t1:this.release,a:this.start,b:this.start});return}
    const carry=(id,end,goal,clear=.3)=>{
      const t=this.by.get(id);if(!t||end<=from)return;ball??=toe(t,from);let last=from;
      // The ball is played on the stride: whenever the better foot swings through in front of the body.
      const beats=[];for(let i=Math.ceil((from-this.begin)/D)+1;this.begin+i*D<end-clear;i++){const time=this.begin+i*D;if(time-last>.42&&t.path[i]?.speed>.5&&this.beat(t,time)){last=time;beats.push(last)}}
      // The first touch waits for a boot too, unless he is standing on the ball already.
      let now=from;const stops=[...beats,end];
      for(const at of stops){const to=at===end&&goal?goal:toe(t,at);if(ball.distanceTo(to)<.22&&!(at===end&&goal)){legs.push({t0:now,t1:at,a:ball,b:ball});now=at;continue}legs.push({t0:now,t1:at,a:ball,b:to});ball=to;now=at;if(!(at===end&&goal))t.taps.push({at,ball:to.clone(),foot:toe.foot})}
      from=end;
    };
    this.moves.forEach((m,i)=>{
      const shot=i===this.moves.length-1,next=this.moves[i+1];
      if(shot){
        carry(this.shooter.id,this.release,this.start.clone(),this.header?.3:.75);if(!this.tackle)return;
        // The tackler gets to the ball he has poked away, takes it on and gives it to the man who came for it.
        const R=this.relay,W=this.winner,s=W.strikes.at(-1),first=toe(W,R.reach);legs.push({t0:this.release,t1:R.reach,a:this.start,b:first,slows:this.tackle.manner==='slide'?this.steal?1.8:2.6:1.2});W.taps.push({at:R.reach,ball:first.clone(),foot:toe.foot});ball=first;from=R.reach;
        carry(W.id,R.pass,s?.ball,.5);const to=toe(R.mate,R.at);legs.push({t0:from,t1:R.at,a:ball,b:to,slows:1.3});R.mate.taps.push({at:R.at,ball:to.clone(),foot:toe.foot,soft:true});ball=to;from=R.at;carry(R.mate.id,this.arrive+4.8);return;
      }
      if(m.source===m.receiver){if(m.source)carry(m.source,next.begin);return}
      const s0=this.by.get(m.source)?.strikes.find(q=>q.at===m.release&&q.spot);if(s0){ball=s0.ball.clone();legs.push({t0:from,t1:m.release,a:ball,b:ball})}
      else if(m.source){const s=this.by.get(m.source)?.strikes.find(q=>q.at===m.release);carry(m.source,m.release,s?.ball,.55)}
      const b=this.by.get(m.receiver),high=this.header&&i===this.moves.length-2,to=high?this.start.clone():b?toe(b,m.land):V3(m.to[0],.11,m.to[1]);
      const a=ball??V3(m.from[0],.11,m.from[1]),end=Math.max(m.land,m.release+.2);
      // No flight is steeper than gravity makes it.
      legs.push({t0:Math.max(from,m.release),t1:end,a,b:to,air:this.tackle?0:Math.min(1.3*(end-Math.max(from,m.release))**2,high?Math.max(2.6,a.distanceTo(to)*.16):Math.max(0,a.distanceTo(to)-13)*.17)});ball=to;from=end;
      if(b&&!high&&!b.keeper)b.taps.push({at:end,ball:to.clone(),foot:toe.foot,soft:true});
      if(b&&!high)carry(b.id,next.begin);
    });
  }
  // The right foot as it reaches out in front of him, just before it comes down: that is when a runner plays the ball. Earlier
  // the boot would only swing on through it.
  beat(t,time){const D=.05,a=this.feet(t,time)[1],b=this.feet(t,time+D)[1],c=this.feet(t,time-D)[1];return a[2]>.16&&a[2]>c[2]&&b[2]-a[2]<.06}
  // Before and after the trick the ball goes from touch to touch.
  dribble(){
    const S=this.skill,D=.05,t=this.shooter,legs=this.legs=[],toe=time=>{const p=this.at(t,time),s=Math.sin(p.heading),c=Math.cos(p.heading),f=this.feet(t,time),k=f[1][2]>f[0][2]-.12?1:0,d=Math.max(.36,f[k][2]+.29),wide=f[k][0]+Math.sign(f[k][0]-f[1-k][0])*Math.max(0,.17-Math.abs(f[k][0]));return [V3(p.x+s*d+c*wide,.11,p.z+c*d-s*wide),k?1:-1]};
    const first=S.at+S.ball[0][0],over=S.flick?S.at+S.ball.at(-1)[0]+(S.flick[0]+Math.sqrt(S.flick[0]**2+4*4.905*.39))/9.81:S.at+S.ball.at(-1)[0];S.first=first;S.over=over;
    const carry=(from,end,ball,goal)=>{
      let last=from,now=from;const beats=[];for(let i=Math.ceil((from-this.begin)/D)+1;this.begin+i*D<end-(goal?.4:.25);i++){const time=this.begin+i*D;if(time-last>.4&&this.beat(t,time)){last=time;beats.push(last)}}
      for(const at of [...beats,end]){const [spot,foot]=toe(at),to=at===end&&goal?goal:spot;legs.push({t0:now,t1:at,a:ball,b:to});if(at!==end||!goal)t.taps.push({at,ball:to.clone(),foot});ball=to;now=at}
    };
    carry(this.begin,first,toe(this.begin)[0],this.juke(S.ball[0][0]));t.taps.push({at:first,ball:this.juke(S.ball[0][0]),foot:toe(first)[1]});carry(over,this.arrive+4.8,this.juke(over-S.at));
    t.dance=S.near&&(k=>S[k]);if(S.feet)t.steps=S.feet.map(v=>({foot:v.side*S.side>0?1:0,from:S.at+v.t[0],to:S.at+v.t[1],at:time=>this.footing(v,time-S.at)}));
  }
  // Left and right foot at a moment, from the body: across, up, ahead.
  feet(t,time){const u=clamp((time-this.begin)/.05,0,t.track.length-1),k=t.track[Math.floor(u)],f=Math.floor(this.lib.within(k.frame+(u%1)*t.track.step,k)),m=k.mirror?-1:1;return (k.mirror?[1,0]:[0,1]).map(i=>{const p=this.lib.foot(f,i);return [p[0]*m,p[1],p[2]]})}
  // Gives everybody captured moves along his way: kicks, a jump to head the ball, and the running between.
  act(){
    const D=.05,L=this.lib,on=time=>Math.round((time-this.begin)/D);
    for(const t of this.tracks){
      const acts=t.strikes.map(s=>{const at=on(s.at+s.way[0].u);return {at:Math.max(0,at),end:on(s.at+s.way.at(-1).u),frame:s.contact+(Math.max(0,at)*D+this.begin-s.at)*L.fps*s.rate,rate:s.rate,mirror:s.foot<0,blend:7}});
      for(const d of t.deeds)acts.push({at:Math.max(0,d.at),end:d.end,frame:d.frame+(Math.max(0,d.at)-d.at)*D*L.fps*d.rate,rate:d.rate,mirror:d.mirror,blend:d.at>0?5:0});
      const jump=(name,peak,before,after,rate=1)=>acts.push({at:on(peak-before),end:on(peak+after),frame:L.apex[name]-before*L.fps*rate,rate,mirror:false,blend:8});
      if(t===this.shooter&&this.header)jump('124_06',this.release,.58,.5,1.28);
      // His marker goes up with him; a wall jumps together.
      for(const at of t.leaps??[])jump('127_21',at,.42,.4);
      if(t.contest)jump('16_03',this.release+.04,.5,.5,1.25);if(t.wall)jump('16_03',this.release+.38+noise(t.number,4)*.06,.52,.55);
      t.track=L.follow(t.path,D,acts.sort((a,b)=>a.at-b.at),t.number??0);
      if(L.body&&(!t.keeper||L.body.use.keeper))L.body.along(t.path,D,t.track,acts,this.about(t,D));
      // Who speeds up leans into it, who runs a bend leans inwards. The captured moves have some of that already, the plain stride none.
      const T=t.track.map((k,i)=>{const p=t.path[i],a=t.path[Math.max(0,i-4)],b=t.path[Math.min(t.path.length-1,i+4)],s=Math.sin(p.heading),c=Math.cos(p.heading),x=(b.vx-a.vx)/.4,z=(b.vz-a.vz)/.4,runs=k.run||k.learned&&p.pace>1.6,w=k.act||t.keeper?0:step(1.6,3.6,p.pace)*(runs?1:.35)/9.81;const side=x*c-z*s,fro=x*s+z*c;return [clamp(side*w*.8,-.3,.3),clamp(fro*w*.6,-.14,.2),k.act||t.keeper||p.style?0:clamp(side/6,-1,1)*step(1,2.6,p.pace),k.act||t.keeper||p.style?0:step(2,6,-fro)*step(.8,2.4,p.pace),p.ready??0,runs||t.keeper||p.style||t.deeds.some(d=>i>=d.at-4&&i<=d.end+4)?0:k.act?.6:lerp(.55,1,step(.4,1.2,p.pace))]});
      t.tilt=T.map((_,i)=>{const o=[0,0,0,0,0,0];let sum=0;for(let j=-6;j<=6;j++){const w=Math.exp(-j*j/14),v=T[clamp(i+j,0,T.length-1)];for(let c=0;c<6;c++)o[c]+=v[c]*w;sum+=w}return o.map(v=>v/sum)});
    }
    this.touches();this.guard();
  }
  // What a man sees while he moves, by index of his way: the ball, roughly, and the others.
  about(t,D){
    const spot=(q,u)=>q.path[clamp(Math.round(u),0,q.path.length-1)];
    return {who:t.number??0,others:u=>this.tracks.filter(q=>q!==t&&q.path).map(q=>spot(q,u)),ball:u=>{
      const time=this.begin+u*D;if(time>=this.release){const k=clamp((time-this.release)/this.flight,0,1);return [lerp(this.start.x,this.end.x,k),lerp(this.start.y,this.end.y,k),lerp(this.start.z,this.end.z,k)]}
      const m=this.moves.findLast(q=>q.release<=time);if(!m)return [this.moves[0].from[0],.11,this.moves[0].from[1]];
      const k=(time-m.release)/Math.max(.01,m.land-m.release);if(k<1)return [lerp(m.from[0],m.to[0],k),.11,lerp(m.from[1],m.to[1],k)];
      const q=this.by.get(m.receiver)??this.shooter,p=q?.path&&spot(q,u);return p?[p.x+Math.sin(p.heading)*.7,.11,p.z+Math.cos(p.heading)*.7]:[m.to[0],.11,m.to[1]];
    }};
  }
  // The keeper's save: a step for a ball near him, a fall for a low one, a leap off the near foot for the rest.
  guard(){
    const p=this.at(this.keeper,this.meet),r=this.end.clone().lerp(this.start,0),m=this.way(this.meet)
    const reach=m.z-p.z,far=Math.abs(reach),side=Math.sign(reach)||1,saves=this.kind==='save';let high=m.y>.78?1:0;
    // A shot that beats him is a hand's breadth or more away from his gloves.
    const L=this.lib,goal=saves?far:far<.9?far*.6:clamp(far-.35,1.1,3),wide=!!this.tackle||!!this.skill||this.kind==='miss'&&(Math.abs(this.end.z-34)>5.4||this.end.y>3.4);
    const near=goal<1.05,full=near?.24:high?L.flight[1]:goal<1.7?lerp(.42,.55,(goal-1.05)/.65):lerp(.55,.7,clamp((goal-1.7)/.9,0,1)),avail=this.meet-this.release;
    // At full stretch when the ball goes by, not after it. From distance he sees it and goes a fifth of a second
    // after the strike; at a penalty he guesses, and from close range he goes down as the boot swings.
    const go=this.scene==='penalty'?-.24:avail<.5?Math.min(.04,avail-.38):.19,start=Math.max(this.meet-full/1.05,this.release+go),rate=clamp(full/(this.meet-start),.8,saves?1.7:1.4),phase=Math.min(full,(this.meet-start)*rate);
    // He is in the air for a ball above the hips and goes along the ground for one below; without the time for a leap he drops to the side.
    if(near||phase<L.flight[1]-L.flight[0]+.1)high=0;
    // How far his leading glove is from his hips and they from the starting place at that moment.
    const two=high||noise(this.release*3,this.keeper.number??1)>=.5?0:3,f=Math.round(L.dives[high?1:two]+(high?L.flight[1]:phase)*L.fps),body=L.sample(f,false,{}).hips,gloves=L.hands(f,false),lead=gloves[0]>gloves[3]?0:3,hips=body[0];let hand=gloves[lead]-hips,roll=0,rise=0;
    // The higher the ball, the steeper he goes up to it: his whole body lies along the line from hips to gloves.
    if(high){const up=gloves[lead+1]-body[1],l=Math.hypot(hand,up),is=Math.atan2(hand,up),want=lerp(1.42,.56,clamp((m.y-.8)/1.4,0,1));roll=clamp(want-is,-.65,.65);hand=l*Math.sin(is+roll);rise=clamp(m.y-l*Math.cos(is+roll)-body[1],-.3,.45)}
    // One against one, a few metres off, he does not guess: he spreads himself in front of the man.
    const gap=Math.hypot(this.start.x-p.x,this.start.z-p.z),star=!wide&&!this.header&&this.scene!=='penalty'&&gap<5.8&&m.y<1.5&&(!saves||far<1.15);
    if(star){const at=Math.min(this.release-.1,this.meet-.32);this.save={start:at,rate:1,phase:.32,skip:0,side,high:0,near:true,star,wide,target:m,size:1,saves};return}
    // Too far for the leap alone, and time enough: a quick step across first, as they all do.
    let off=0;const shuffle=near?0:clamp(goal-hand-hips*1.25,0,Math.min(1.1,Math.max(0,start-(off=this.release+(this.scene==='penalty'?-.4:.08)))*3.4));
    this.save={start,rate,phase,two,side,high,roll,rise,skip:high?full-phase:0,clip:high?'dive high':two?'dive low 2':'dive low',from:L.dives[high?1:two],near,wide,target:m,size:clamp((goal-hand-shuffle)/hips,.12,1.75),aside:shuffle,off,saves};
  }
  strikeSpot(){
    // Where he stands so that boot or forehead meets the ball (contact point of the prepared move).
    const a=Math.atan2(this.end.x-this.start.x,this.end.z-this.start.z),[ox,oz]=this.header?[.17,.41]:[-.19,.56];
    return [this.start.x-(ox*Math.cos(a)+oz*Math.sin(a)),this.start.z-(-ox*Math.sin(a)+oz*Math.cos(a))];
  }
  at(t,time){const i=clamp((time-this.begin)/.05,0,t.path.length-1.001),a=t.path[Math.floor(i)],b=t.path[Math.floor(i)+1],k=i%1;return {vx:lerp(a.vx,b.vx,k),vz:lerp(a.vz,b.vz,k),ax:lerp(a.ax,b.ax,k),az:lerp(a.az,b.az,k),x:lerp(a.x,b.x,k),z:lerp(a.z,b.z,k),speed:lerp(a.speed,b.speed,k),heading:lerp(a.heading,b.heading,k)}}
  // The shot's way through the air.
  way(time){const u=clamp((time-this.release)/this.flight,0,1),p=this.start.clone().lerp(this.end,u),x=this.end.x-this.start.x,z=this.end.z-this.start.z,l=Math.hypot(x,z)||1,b=Math.sin(Math.PI*u);p.y+=b*this.rise;p.x-=z/l*b*this.curl*Math.sign(x||1);p.z+=x/l*b*this.curl;return p}
  // How far along the grass it has got: struck as hard as it takes to be at the next man's boot in time, and no harder.
  along(l,t){
    const d=Math.hypot(l.b.x-l.a.x,l.b.z-l.a.z);if(d<.02)return clamp(t/Math.max(.01,l.t1-l.t0),0,1);
    if(l.v===undefined){const i=this.legs.indexOf(l),o=this.legs[i-1];l.spin=0;if(o&&!o.air&&l.t0-o.t1<.01){const e=Math.hypot(o.b.x-o.a.x,o.b.z-o.a.z);if(e>.02){this.along(o,0);l.spin=Math.max(0,rolled(o.v,o.spin,o.t1-o.t0)[1]*((o.b.x-o.a.x)*(l.b.x-l.a.x)+(o.b.z-o.a.z)*(l.b.z-l.a.z))/e/d)}}l.v=strike(d,l.spin,Math.max(.02,l.t1-l.t0))}
    return Math.min(1,rolled(l.v,l.spin,clamp(t,0,l.t1-l.t0))[0]/d);
  }
  // The way it has turned: rolling with the grass, sliding until the grass has got hold of it, spinning on in the air.
  turned(time){
    const D=1/60;if(!this.rolls){const l=this.rolls=[new T.Quaternion()],w=V3(),n=Math.ceil((this.arrive+8-this.begin)/D);let a=this.ball(this.begin);for(let i=1;i<=n;i++){const b=this.ball(this.begin+i*D),want=V3(b.z-a.z,0,a.x-b.x).divideScalar(.11*D);if(b.y<.14){const d=want.sub(w),m=d.length(),most=2.5*SLIDE/.11*D;w.addScaledVector(d,m>most?most/m:1)}const v=w.length();l.push(v>.01?new T.Quaternion().setFromAxisAngle(w.clone().divideScalar(v),v*D).multiply(l[i-1]):l[i-1]);a=b}}
    const u=clamp((time-this.begin)/D,0,this.rolls.length-1.001),i=Math.floor(u);return this.rolls[i].clone().slerp(this.rolls[i+1],u-i);
  }
  // From touch to touch: rolling and slowing, or through the air.
  played(time){const l=this.legs.findLast(q=>time>=q.t0)??this.legs[0],u=clamp((time-l.t0)/Math.max(.01,l.t1-l.t0),0,1),k=l.air?u:this.along(l,time-l.t0),p=l.a.clone().lerp(l.b,k);p.y+=4*u*(1-u)*(l.air??0);return p}
  ball(time,rough=false){
    if(this.skill){const S=this.skill,t=time-S.at;if(rough||!this.legs){if(t>S.ball[0][0]&&t<S.ball.at(-1)[0])return this.juke(t);const q=flow(S.me,t);return this.spot(q[0]+.7,q[1])}return time>S.first&&time<S.over?this.juke(t):this.played(time)}
    if(time>=this.release){
      const u=(time-this.release)/this.flight,p=this.way(time);
      // Won in a tackle: poked away, picked up and passed on.
      if(this.tackle){
        const i=clamp((time-this.release)/.05,0,this.loose.length-1.001),a=this.loose[Math.floor(i)],b=this.loose[Math.floor(i)+1],k=i%1;
        return rough||!this.legs?V3(lerp(a[0],b[0],k),.11,lerp(a[1],b[1],k)):this.played(time).add(V3(0,Math.sin(clamp((time-this.release)*1.6,0,1)*Math.PI)*.12,0));
      }
      if(this.kind==='save'&&time>this.meet){const s=time-this.meet,m=this.way(this.meet),side=Math.sign(this.end.z-34)||1;return V3(m.x-s*2.4,Math.max(.11,m.y+1.7*s-4.9*s*s),m.z+side*s*6)}
      if(u>1){const s=time-this.arrive;if(this.kind==='goal'){p.y=Math.max(.11,this.end.y-3.4*s*s);p.x-=Math.min(.55,s*.8)}else{p.x+=s*13;p.y=Math.max(.11,this.end.y+.6*s-4.9*s*s)}}
      return p;
    }
    if(!rough&&this.legs)return this.played(time);
    const m=this.moves.findLast(q=>time>=q.begin)??this.moves[0];
    const foot=id=>{const t=this.by.get(id);if(!t)return null;const p=this.spline(t,time);return V3(p[0],.11,p[1])};
    const spot=q=>V3(q[0],.11,q[1]);
    if(m===this.moves.at(-1)&&time>this.release-.9){const k=ease((time-this.release+.9)/.9),p=(foot(this.shooter.id)??this.start.clone()).lerp(this.start,k);if(this.header){const u=(time-this.release+.9)/.9;p.y=lerp(3.8,this.start.y,u)+Math.sin(u*Math.PI)*.5;p.x-=(1-u)*5;p.z+=(this.start.z<34?-1:1)*(1-u)*6}return p}
    if(time<m.release)return foot(m.source)??spot(m.from);
    if(time>m.land)return foot(m.receiver)??spot(m.to);
    const u=(time-m.release)/Math.max(.05,m.land-m.release),a=spot(m.from),b=spot(m.to),p=a.clone().lerp(b,u);
    p.y+=4*u*(1-u)*Math.max(0,a.distanceTo(b)-13)*.17;return p;
  }
  cut(f){return this.cuts.findLast(c=>f>=c.at)??this.cuts[0]}
  time(f){const c=this.cut(f);let s=f-c.at;for(const [a,b,v] of c.parts){const l=(b-a)/v;if(s<=l)return a+s*v;s-=l}return c.parts.at(-1)[1]}
}

const fall={},leap={},rise={},spin=new T.Quaternion(),still=new T.Quaternion();

// A header second by second, zero is the touch: upper arm and forearm, then thigh and shin of the leg he jumps off and of the free one.
const HEADER={
  arms:[[-.62,.3,-.85,-.35,.2,-.55,.65],[-.42,.42,-.72,-.5,.28,-.6,.45],[-.27,.45,-.6,.5,.1,.3,.9],[-.17,.6,-.25,.72,.08,.62,.72],[-.07,.8,-.08,.36,.12,.42,.86],[.03,.82,-.38,.12,.1,.02,1],[.14,.74,-.62,-.05,.3,-.08,.95],[.32,.62,-.72,.12,.4,-.05,.9],[.6,.4,-.88,.05,.25,-.3,.9]],
  jump:[[-.36,.05,-1,-.1,.03,-1,-.15],[-.24,.06,-1,-.12,.03,-.95,-.3],[-.09,.1,-.98,-.02,.03,-.5,-.86],[.03,.11,-.96,.2,.03,-.42,-.9],[.14,.12,-.95,.28,.04,-.75,-.64],[.3,.12,-.95,.24,.05,-.98,-.18]],
  free:[[-.56,.06,-.98,-.12,.03,-.62,-.78],[-.44,.07,-.97,.15,.03,-.45,-.89],[-.34,.08,-.84,.52,.03,-.72,-.68],[-.24,.09,-.55,.82,.03,-.95,-.25],[-.09,.11,-.9,.4,.03,-.6,-.8],[.03,.12,-.92,.36,.03,-.55,-.83],[.14,.13,-.92,.36,.04,-.86,-.5],[.3,.14,-.95,.28,.05,-.98,-.18]]};
// Shoulder to shoulder: when the two bodies meet, seconds from the moment the ball is won, and how hard.
const BUMPS=[[-.7,.85],[-.03,1.3]];
// Light that has been through skin: a warm band just past the edge of the shadow.
// What weighs on the grass: up to sixteen spots (x, z, size, weight) and the furrows of men sliding (from, to).
const PRESS=`uniform vec4 press[16];uniform vec4 furrow[2];
vec3 pressed(vec2 p){vec3 o=vec3(0.);for(int i=0;i<16;i++){vec2 d=p-press[i].xy;float l=length(d),w=press[i].w*(1.-smoothstep(press[i].z*.45,press[i].z,l));o+=vec3(d/max(l,.01)*w,w);}
for(int i=0;i<2;i++){vec2 a=furrow[i].zw-furrow[i].xy,d=p-furrow[i].xy;float n=dot(a,a);if(n<.01)continue;float u=clamp(dot(d,a)/n,0.,1.);d-=a*u;float l=length(d),w=.9*(1.-smoothstep(.13,.34,l+.05*sin(p.x*31.+p.y*17.)));o+=vec3(normalize(a)*w,w);}
return vec3(o.xy,min(o.z,1.));}`;
const SKIN=`
#if NUM_DIR_LIGHTS>0
#define blood(N) (directionalLights[0].color*vec3(.5,.12,.05)*.13*smoothstep(-.35,.05,dot(N,directionalLights[0].direction))*(1.-smoothstep(.05,.45,dot(N,directionalLights[0].direction))))
#else
#define blood(N) vec3(0.)
#endif
`;
// How long after the start of the knee slide both knees are on the grass.
const KNEEL=.22;
// How far ankle and toes go, in radians: toes up, toes down, in and out, over the edge, and the bend of the toes.
const UP=.44,DOWN=.79,TURN=.35,EDGE=.31,CURL=.79;
export class MatchFilm{
  constructor(target,{width,height,ratio=1,quality=1,assets='./'}){
    this.assets=assets;this.quality=quality;this.tall=height;
    const r=this.renderer=new T.WebGLRenderer({canvas:target,antialias:false,powerPreference:'high-performance'});
    r.setPixelRatio(ratio);r.setSize(width,height,false);r.shadowMap.enabled=true;r.shadowMap.type=T.PCFShadowMap;
    r.toneMapping=T.AgXToneMapping;r.toneMappingExposure=1.3;
    this.scene=new T.Scene();this.scene.background=new T.Color('#070c16');this.scene.fog=new T.FogExp2('#0e1620',.0021);
    this.camera=new T.PerspectiveCamera(40,width/height,.1,400);
    const buffer=new T.WebGLRenderTarget(width*ratio,height*ratio,{type:T.HalfFloatType,samples:4,depthTexture:new T.DepthTexture(width*ratio,height*ratio,T.UnsignedIntType)});
    const c=this.composer=new EffectComposer(r,buffer);c.addPass(new RenderPass(this.scene,this.camera));
    // Slow motion is shot with a long lens wide open: only the men at the ball are sharp, lights behind them turn to discs.
    this.focus=new ShaderPass({uniforms:{tDiffuse:{value:null},depth:{value:null},near:{value:.1},far:{value:400},sharp:{value:10},open:{value:0},shape:{value:height/width}},
      vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`varying vec2 v;uniform sampler2D tDiffuse;uniform highp sampler2D depth;uniform float near,far,sharp,open,shape;
        float away(vec2 p){float d=texture2D(depth,p).x;return near*far/(far-d*(far-near));}
        float disc(float z){return clamp(open*max(0.,abs(z-sharp)-sharp*.05)/z,0.,open*1.4);}
        void main(){float z=away(v),own=disc(z),most=open*1.4,a=0.,n=1.;vec3 c=texture2D(tDiffuse,v).rgb;float turn=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.06711,.00584))))*2.4;
          for(int i=1;i<44;i++){a+=2.39996;float r=sqrt(float(i)/43.)*most;vec2 p=v+vec2(cos(a+turn)*shape,sin(a+turn))*r;float q=away(p),s=disc(q);if(q>z)s=min(s,own*2.);
            vec3 t=min(texture2D(tDiffuse,p).rgb,vec3(14.));float w=smoothstep(r-most*.12,r+most*.12,s);c+=mix(c/n,t,w);n+=1.;}
          gl_FragColor=vec4(c/n,own);}`});
    // The taps leave a pattern in the soft parts: one small blur takes it out.
    this.smooth=new ShaderPass({uniforms:{tDiffuse:{value:null},size:{value:new T.Vector2(width*ratio,height*ratio)}},vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`varying vec2 v;uniform sampler2D tDiffuse;uniform vec2 size;void main(){vec4 m=texture2D(tDiffuse,v);float s=min(2.6,m.a*size.y*.17);vec3 c=m.rgb;float n=1.;
        if(s>.35)for(int i=0;i<12;i++){float a=float(i)*2.39996,r=sqrt(float(i+1)/12.)*s*1.5;vec4 t=texture2D(tDiffuse,v+vec2(cos(a),sin(a))*r/size);float w=smoothstep(0.,m.a*.6,t.a);c+=t.rgb*w;n+=w;}gl_FragColor=vec4(c/n,1.);}`});
    this.focus.enabled=this.smooth.enabled=false;c.addPass(this.focus);c.addPass(this.smooth);
    this.bloom=new UnrealBloomPass(new T.Vector2(width/2,height/2),.12,.6,.98);c.addPass(this.bloom);c.addPass(new OutputPass());
    // The lens: soft corners, a little grain, edge blur and a warm-cool grade.
    this.lens=new ShaderPass({uniforms:{tDiffuse:{value:null},time:{value:0},mood:{value:0},wipe:{value:-1},tint:{value:new T.Color('#1d4ed8')},blur:{value:1},size:{value:new T.Vector2(width*ratio,height*ratio)}},
      vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`varying vec2 v;uniform sampler2D tDiffuse;uniform float time,wipe,blur,mood;uniform vec3 tint;uniform vec2 size;
        float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
        void main(){vec2 d=v-.5;float r=length(d*vec2(1.,.8));vec3 c=vec3(0.);float s=blur*smoothstep(.28,.72,r)*4.;
          for(int i=0;i<8;i++){float a=float(i)*.7854;c+=texture2D(tDiffuse,v+vec2(cos(a),sin(a))*s/size*1.6).rgb;}c/=8.;
          c=mix(texture2D(tDiffuse,v).rgb,c,smoothstep(.0,.8,s));
          float l=dot(c,vec3(.299,.587,.114));c=clamp((c-.42)*1.26+.4,0.,1.);l=dot(c,vec3(.299,.587,.114));c=mix(vec3(l),c,1.22);c=mix(c,c*vec3(.93,1.,1.08),(1.-l)*.6);c*=mix(vec3(1.),vec3(1.05,1.01,.94),l);
          c=mix(c,c*c*(3.-2.*c)*mix(vec3(.93,1.,1.06),vec3(1.06,1.,.92),smoothstep(.15,.7,l)),mood*.5);float grass=smoothstep(.02,.12,c.g-max(c.r,c.b));c=mix(c,vec3(dot(c,vec3(.3,.6,.1)))*vec3(.86,1.,.62),grass*.42)*(1.-grass*.16);c*=1.-smoothstep(.45,.95,r)*mix(.3,.55,mood);c+=(h(v*size+time)-.5)*.028;if(wipe>=0.){float d=v.x+(v.y-.5)*.22-(wipe*2.6-.8),e=abs(d);if(e<.66)c=e>.645?vec3(1.):e>.5?tint:mix(tint*.35,vec3(.02,.03,.05),.55+.45*sin(d*9.));}gl_FragColor=vec4(c,1.);}`});
    c.addPass(this.lens);
  }
  // Fewer pixels, down to two thirds of the points on screen.
  shrink(){
    const r=this.renderer,ratio=Math.max(.67,r.getPixelRatio()*.8);if(ratio===r.getPixelRatio())return;
    r.setPixelRatio(ratio);this.composer.setPixelRatio(ratio);const size=r.getDrawingBufferSize(new T.Vector2());this.lens.uniforms.size.value.copy(size);this.smooth.uniforms.size.value.copy(size);
  }
  async load(){
    const loader=new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    this.squad=await loader.loadAsync(this.assets+'players.glb');
    // Long hair is made of strands with gaps between them: the crown underneath is as dark as the hair.
    this.squad.scene.traverse(o=>{if(!o.isMesh||!/^Face[14]$/.test(o.material.name))return;const p=o.geometry.attributes.position,n=p.count,c=new Float32Array(n*3);let top=-9,low=9,front=-9,rear=9;for(let i=0;i<n;i++){top=Math.max(top,p.getY(i));low=Math.min(low,p.getY(i));front=Math.max(front,p.getZ(i));rear=Math.min(rear,p.getZ(i))}for(let i=0;i<n;i++){const y=(top-p.getY(i))/(top-low),z=(p.getZ(i)-rear)/(front-rear),k=1-.93*Math.max(step(.19,.1,y),step(.55,.42,y)*step(.5,.38,z));c.set([k,k,k],i*3)}o.geometry.setAttribute('color',new T.BufferAttribute(c,3));o.material.vertexColors=true});
    this.squad.scene.traverse(o=>{const m=o.material;if(!m)return;if(m.name==='Kit'&&m.emissiveMap){m.userData.parts=m.emissiveMap;m.userData.rest=m.metalnessMap;m.userData.parts.colorSpace=T.NoColorSpace;m.emissiveMap=m.metalnessMap=m.roughnessMap=null;m.emissive.set(0);m.roughness=.82;m.metalness=0;m.normalScale.set(1.2,1.2)}});
    this.squad.scene.traverse(o=>{const m=o.material;if(m&&/^Face/.test(m.name)&&m.aoMap){m.userData.mask=m.aoMap;m.aoMap=null;m.roughness=1;m.normalScale.set(.9,.9)}});
    this.flutter={beat:{value:0}};this.roar={value:0};this.badge=texture(canvas(512,256,(c,w,h)=>{c.fillStyle='#fff';c.textAlign='center';c.textBaseline='middle';c.font='800 74px "Avenir Next Condensed","Helvetica Neue",Arial';c.fillText('TOUCHLINE',w/2,h*.68,w*.8);
      c.beginPath();c.moveTo(372,28);c.lineTo(424,28);c.lineTo(424,66);c.quadraticCurveTo(422,88,398,98);c.quadraticCurveTo(374,88,372,66);c.closePath();c.fill();c.globalCompositeOperation='destination-out';c.font='900 44px Arial';c.fillText('T',398,60);c.globalCompositeOperation='source-over';c.lineWidth=9;c.strokeStyle='#fff';c.beginPath();c.moveTo(92,74);c.lineTo(112,48);c.lineTo(132,74);c.stroke()}),false);
    this.squad.scene.updateMatrixWorld(true);const heads=[];this.squad.scene.traverse(o=>{if(o.isSkinnedMesh&&o.material.userData.mask)heads.push(o)});for(const o of heads)this.sprout(o);
    // Newer captured moves and a trained body may have been downloaded; what does not fit is left aside.
    const latest=async name=>{try{const r=await fetch(`${this.assets}learned/${name}`);return r.ok?await r.arrayBuffer():null}catch{return null}};
    const bundled=new Moves(await (await fetch(`${this.assets}moves.bin`)).arrayBuffer()),moves=await latest('moves.bin');this.moves=bundled;
    if(moves)try{const m=new Moves(moves);if(m.replaces(bundled))this.moves=m}catch{/* the bundled ones stay */}
    const body=await latest('body.json');if(body)try{this.moves.body=new Body(JSON.parse(new TextDecoder().decode(body)),this.moves)}catch{/* captured moments only */}
    this.moves.forget();
    const sheet=URL.createObjectURL(new Blob([await (await fetch(this.assets+'crowd.webp')).arrayBuffer()],{type:'image/webp'}));this.fans=await new T.TextureLoader().loadAsync(sheet);URL.revokeObjectURL(sheet);this.fans.colorSpace=T.SRGBColorSpace;this.fans.anisotropy=8;
    this.stadium();return this;
  }
  // Short hair: the scalp again and again, each layer a little further out and showing fewer strands.
  sprout(o){
    const g=o.geometry,at=g.attributes,img=o.material.userData.mask.image,c=document.createElement('canvas');c.width=c.height=256;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(img,0,0,256,256);const d=x.getImageData(0,0,256,256).data;
    const n=at.position.count,grown=i=>d[(clamp(Math.floor(at.uv.getY(i)*256),0,255)*256+clamp(Math.floor(at.uv.getX(i)*256),0,255))*4]/255,h=Float32Array.from({length:n},(_,i)=>grown(i)),tri=[];for(let i=0;i<g.index.count;i+=3){const t=[g.index.getX(i),g.index.getX(i+1),g.index.getX(i+2)];if(t.some(k=>h[k]>.3))tri.push(...t)}
    if(!tri.length)return;const used=[...new Set(tri)],to=new Map(used.map((k,i)=>[k,i])),N=used.length,LAYERS=this.quality<.8?5:7,q=new T.BufferGeometry(),index=[];
    for(const k of ['position','normal','uv','skinIndex','skinWeight']){const a=at[k],w=a.itemSize,out=k==='skinIndex'?new Uint16Array(N*LAYERS*w):new Float32Array(N*LAYERS*w);for(let l=0;l<LAYERS;l++)used.forEach((v,i)=>{for(let c=0;c<w;c++)out[((l*N+i)*w)+c]=a.getComponent(v,c)});q.setAttribute(k,new T.BufferAttribute(out,w))}
    const layer=new Float32Array(N*LAYERS);for(let l=0;l<LAYERS;l++){layer.fill((l+1)/LAYERS,l*N,(l+1)*N);for(const k of tri)index.push(l*N+to.get(k))}q.setAttribute('layer',new T.BufferAttribute(layer,1));q.setIndex(index);
    const m=new T.MeshLambertMaterial({map:o.material.map});m.name='Fur';m.userData.mask=o.material.userData.mask;m.userData.long=/Face[25]$/.test(o.material.name)?.008:/Face[14]$/.test(o.material.name)?.004:.0115;
    const s=new T.SkinnedMesh(q,m);s.name='head'+/\d$/.exec(o.material.name)[0]+' hair';s.position.copy(o.position);s.quaternion.copy(o.quaternion);s.scale.copy(o.scale);s.bind(o.skeleton,o.bindMatrix);o.parent.add(s);
  }
  fur(base,sway){
    const m=this.dressing(base.clone());m.alphaToCoverage=true;m.onBeforeCompile=s=>{s.uniforms.mask={value:base.userData.mask};s.uniforms.strand={value:base.userData.long};s.uniforms.sway=sway;
      s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute float layer;uniform float strand;uniform vec3 sway;varying float up;').replace('#include <skinning_vertex>','#include <skinning_vertex>\ntransformed+=sway*(strand*9.)*layer*layer;').replace('#include <begin_vertex>','up=layer;vec3 transformed=position+normal*strand*layer+vec3(0.,-.35,-.25)*strand*layer*layer;');
      s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D mask;varying float up;').replace('#include <map_fragment>',`#include <map_fragment>
        vec2 p=vMapUv*vec2(330.,330.)+vec2(sin(vMapUv.y*60.),cos(vMapUv.x*50.))*1.5,i=floor(p),f=fract(p)-.5;float r=fract(sin(dot(i,vec2(12.9898,78.233)))*43758.5),r2=fract(r*91.7);f-=vec2(r2-.5,fract(r*37.3)-.5)*.5;
        float grown=texture2D(mask,vMapUv).r,tall=r*smoothstep(.25,.8,grown),w=(.62-.42*up)*step(up*.96,tall+.12);float a=smoothstep(w,w-.16,length(f));if(a<.3||grown<.25)discard;diffuseColor.rgb*=mix(.45,1.35,up)*(.75+.5*r2);diffuseColor.a=a;`)};
    m.customProgramCacheKey=()=>'fur';return m;
  }
  // Long hair hangs from the crown: the further down a lock, the more it lags behind the head and the wider it swings; it
  // slides round the head, not through it.
  locks(base,sway){
    const m=this.dressing(base.clone()),long=base.name==='Hair1';m.onBeforeCompile=s=>{s.uniforms.sway=sway;s.uniforms.beat=this.flutter.beat;
      s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nuniform vec3 sway;uniform float beat;').replace('#include <skinning_vertex>',`#include <skinning_vertex>
        {float w=${long?'smoothstep(.99,.7,position.y)':'.22*smoothstep(.92,1.,position.y)'},own=position.x*61.+position.z*47.;vec3 out1=normalize((skinMatrix*vec4(position.x,0.,position.z,0.)).xyz+1e-5),d=sway*(.82+.3*sin(own))+vec3(sin(beat*8.+own),0.,cos(beat*9.4+own*1.3))*length(sway)*.2;
        d-=out1*min(dot(d,out1),0.)*.8;transformed+=d*w*w;transformed.y+=dot(d,d)*w*${long?'1.6':'.4'};}`)};
    m.customProgramCacheKey=()=>long?'locks':'quiff';return m;
  }
  // Hair and shirt tails are weights on springs: they lag as he sets off, swing past when he stops, and bounce with each stride.
  swing(p,time){
    const q=p.now[0],inv=p.root.quaternion.clone().invert(),k=p.root.scale.x,part=(key,bone,up,K,C,air,most)=>{
      const a=bone.getWorldPosition(V3());a.y+=up;const o=p[key];let s=o;const dt=o?time-o.time:9;
      if(!o||dt<-1e-6||dt>.2)s=p[key]={at:a.clone().add(V3(-q.vx,0,-q.vz).multiplyScalar(air/K)),v:V3(q.vx,0,q.vz),from:a.clone(),time};
      else if(dt>0){const n=Math.ceil(dt/.006),h=dt/n,move=a.clone().sub(o.from).divideScalar(dt),pin=V3();for(let i=1;i<=n;i++){pin.copy(o.from).addScaledVector(move,i*h);for(const c of ['x','y','z']){o.v[c]+=((pin[c]-o.at[c])*K+(move[c]-o.v[c])*C-o.v[c]*air)*h;o.at[c]+=o.v[c]*h}}o.from=a;o.time=time}
      return s.at.clone().sub(a).clampLength(0,most).applyQuaternion(inv).divideScalar(k);
    };
    p.sway.value.copy(part('hair',p.body.head,.12,120,4.2,1.9,.13));const d=part('tail',p.bones.hips,.1,95,5,1,.085);
    for(const c of p.cloth)if(c.drift)c.drift.value.set(d.x,d.y*.6-.006,d.z);
  }
  stadium(){
    const s=this.scene,Q=this.quality;
    this.sky=new T.HemisphereLight('#c3d6f0','#33502f',1.25);s.add(this.sky);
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
    const earth=new T.MeshLambertMaterial({map,normalMap:bump,normalScale:new T.Vector2(.7,.7)}),tread0=this.tread0={press:{value:Array.from({length:16},()=>new T.Vector4(0,0,.1,0))},furrow:{value:[new T.Vector4(),new T.Vector4()]}};
    earth.onBeforeCompile=q=>{Object.assign(q.uniforms,tread0);q.vertexShader=q.vertexShader.replace('#include <common>','#include <common>\nvarying vec2 spot;').replace('#include <begin_vertex>','#include <begin_vertex>\nspot=(modelMatrix*vec4(position,1.)).xz;');
      // Close to, blades of every shade; where weight is on it the light does not get in, and a slide leaves a furrow.
      q.fragmentShader=q.fragmentShader.replace('#include <common>',`#include <common>\nvarying vec2 spot;${PRESS}
        float wild(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec4 h=fract(sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1,0),vec2(127.1,311.7)),dot(i+vec2(0,1),vec2(127.1,311.7)),dot(i+1.,vec2(127.1,311.7))))*43758.5);return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);}`)
        .replace('#include <map_fragment>',`#include <map_fragment>
        float near=1.-smoothstep(12.,45.,length(vViewPosition)),blade=wild(spot*vec2(150.,38.)+wild(spot*9.)*3.)*.6+wild(spot.yx*vec2(120.,33.))*.4;diffuseColor.rgb*=mix(1.,.55+.9*blade,near)*(.9+.2*wild(spot*1.7));
        float dark=0.;for(int i=0;i<16;i++){float l=distance(spot,press[i].xy)/(press[i].z*1.7);dark=max(dark,press[i].w*exp(-l*l*1.6));}
        vec3 worn=pressed(spot);diffuseColor.rgb*=1.-.62*dark;diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.085,.062,.03),min(.6,max(0.,worn.z-dark)*.6*wild(spot*22.)*1.5));`)};
    const ground=new T.Mesh(new T.PlaneGeometry(75,84),earth);ground.rotation.x=-Math.PI/2;ground.position.set(74.5,0,34);ground.receiveShadow=true;s.add(ground);
    const apron=new T.Mesh(new T.PlaneGeometry(260,240),new T.MeshStandardMaterial({color:'#1b2a24',roughness:.95}));apron.rotation.x=-Math.PI/2;apron.position.set(60,-.02,34);s.add(apron);
    this.blades(turf,P);this.stands();this.goal();
    // Match ball: white with dark panels.
    const ball=canvas(512,256,(c,w,h)=>{c.fillStyle='#f4f5f3';c.fillRect(0,0,w,h);c.strokeStyle='#c4c8cc';c.lineWidth=2;for(let r=0;r<4;r++)for(let i=0;i<6;i++){const x=(i+(r%2)/2)*w/6+20,y=(r+.5)*h/4;c.fillStyle=r%3?'#15202e':'#c8102e';c.beginPath();for(let a=0;a<5;a++){const q=a*1.2566-1.57,R=17/Math.max(.5,Math.sin(Math.PI*(r+.5)/4));c.lineTo(x+Math.cos(q)*R,y+Math.sin(q)*17)}c.closePath();c.fill();c.stroke()}});
    this.ball=new T.Mesh(new T.SphereGeometry(.112,32,20),new T.MeshStandardMaterial({map:texture(ball),roughness:.38}));this.ball.castShadow=true;s.add(this.ball);
    this.trail=Array.from({length:16},(_,i)=>{const m=new T.Mesh(this.ball.geometry,new T.MeshBasicMaterial({color:'#ffffff',transparent:true,opacity:.055*(1-i/16),depthWrite:false}));s.add(m);return m});
    // Ticker tape after a goal.
    const soft=texture(canvas(64,128,(c,w,h)=>{const g=c.createLinearGradient(0,0,0,h);g.addColorStop(0,'rgba(0,0,0,.5)');g.addColorStop(1,'rgba(0,0,0,0)');c.fillStyle=g;c.filter='blur(5px)';c.beginPath();c.ellipse(w/2,h*.42,w*.2,h*.42,0,0,7);c.fill()})),flat=new T.PlaneGeometry(.9,2.6);flat.rotateX(-Math.PI/2);flat.translate(0,.012,1.1);
    // Torn grass and earth where a boot digs in.
    this.bits=new T.InstancedMesh(new T.PlaneGeometry(.012,.05),new T.MeshStandardMaterial({color:'#ffffff',side:T.DoubleSide,roughness:.8}),420);this.bits.frustumCulled=false;for(let i=0;i<420;i++)this.bits.setColorAt(i,new T.Color(i%5?['#5d8a34','#7aa045','#46702a'][i%3]:'#4a3a24'));s.add(this.bits);
    this.shade=new T.InstancedMesh(flat,new T.MeshBasicMaterial({map:soft,color:'#000000',transparent:true,opacity:.55,depthWrite:false}),22*3);this.shade.frustumCulled=false;s.add(this.shade);
    const paper=this.paper=new T.InstancedMesh(new T.PlaneGeometry(.07,.12),new T.MeshStandardMaterial({side:T.DoubleSide,roughness:.6}),200);paper.frustumCulled=false;paper.visible=false;s.add(paper);
  }
  // Real blades of grass around whatever the lens is close to.
  blades(turf,P){
    const n=Math.round(64000*this.quality),g=new T.InstancedBufferGeometry();g.instanceCount=n;
    g.setAttribute('position',new T.BufferAttribute(new Float32Array([-.006,0,0,.006,0,0,0,.05,.014]),3));g.setAttribute('normal',new T.BufferAttribute(new Float32Array([0,1,0,0,1,0,0,1,0]),3));
    const seed=new Float32Array(n*4);for(let i=0;i<n*4;i++)seed[i]=Math.random();g.setAttribute('seed',new T.InstancedBufferAttribute(seed,4));
    const m=new T.MeshLambertMaterial({color:'#ffffff',side:T.DoubleSide}),U=this.grass={centre:{value:V3(95,0,34)},turf:{value:texture(turf)},...this.tread0};
    m.onBeforeCompile=q=>{Object.assign(q.uniforms,U);
      q.vertexShader=q.vertexShader.replace('#include <common>',`#include <common>
attribute vec4 seed;uniform vec3 centre;varying vec2 field;varying float tip,flat_;${PRESS}`)
        .replace('#include <begin_vertex>',`float R=6.5;vec2 b=mod(seed.xy*2.*R-centre.xz,2.*R)-R+centre.xz;float a=seed.z*6.283,fade=1.-smoothstep(R*.6,R,length(b-centre.xz));
          vec3 q0=position*vec3(1.,.55+seed.w*.75,1.);vec3 transformed=vec3(b.x+q0.x*cos(a)+q0.z*sin(a),q0.y*fade,b.y-q0.x*sin(a)+q0.z*cos(a));field=vec2((b.x-37.)/75.,1.-(b.y+8.)/84.);tip=position.y/.042;
          // Under a boot, a knee or a body the blades lie down, away from it.
          vec3 give=pressed(b);flat_=give.z;float h=position.y/.042;transformed.y*=1.-.86*flat_;transformed.xz+=give.xy*h*.035;`);
      q.fragmentShader=q.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D turf;varying vec2 field;varying float tip,flat_;')
        .replace('#include <color_fragment>','diffuseColor.rgb=texture2D(turf,field).rgb*mix(.55,1.6,tip)*(1.-.45*flat_);').replace('#include <normal_fragment_begin>','vec3 normal=normalize((viewMatrix*vec4(0.,1.,0.,0.)).xyz);vec3 nonPerturbedNormal=normal;')};
    const mesh=this.lawn=new T.Mesh(g,m);mesh.frustumCulled=false;mesh.receiveShadow=true;this.scene.add(mesh);
  }
  stands(){
    const s=this.scene,concrete=new T.MeshStandardMaterial({color:'#27303d',roughness:.9}),dark=new T.MeshStandardMaterial({color:'#121923',roughness:.8});
    // Spectators: sixteen people, one card each, watching below and with their arms up above.
    const sheet=this.fans,spots=[[],[],[]];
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
    const card=new T.PlaneGeometry(.96,1.8);card.translate(0,.42,0);
    this.crowd=spots.map(list=>{
      const m=new T.InstancedMesh(card,new T.MeshLambertMaterial({map:sheet,alphaTest:.45,side:T.DoubleSide}),list.length),o=new T.Object3D(),pick=new Float32Array(list.length*2);
      list.forEach((q,i)=>{o.position.set(q[0],q[1],q[2]);o.lookAt(q[0]-q[3].x,q[1],q[2]-q[3].z);o.scale.setScalar(.88+q[4]*.24);o.updateMatrix();m.setMatrixAt(i,o.matrix);pick[i*2]=Math.floor(q[5]*16)/16;pick[i*2+1]=q[4]});
      m.geometry=card.clone();m.geometry.setAttribute('pick',new T.InstancedBufferAttribute(pick,2));
m.material.onBeforeCompile=c=>{c.uniforms.up=this.roar;c.uniforms.clock=this.flutter.beat;
        // Everybody for himself: some are up before others, nobody jumps in step. Only the top takes the club's colour.
        c.vertexShader=c.vertexShader.replace('#include <common>','#include <common>\nattribute vec2 pick;uniform float up,clock;varying float hop;').replace('#include <uv_vertex>',`#include <uv_vertex>
          float own=fract(pick.y*7.31+pick.x*3.7);hop=step(own,up*1.06-.02);vMapUv=vec2((uv.x+pick.x*16.)/16.,(uv.y+(hop>.5?0.:1.))*.5);`)
          .replace('#include <begin_vertex>',`#include <begin_vertex>
          float me=fract(pick.y*7.31+pick.x*3.7),far=clock*(6.5+me*2.5)+me*40.;transformed.y+=step(me,up*1.06-.02)*abs(sin(far))*.2;transformed.x+=sin(clock*(.9+me)+me*30.)*.02*(uv.y+.3);`);
        c.fragmentShader=c.fragmentShader.replace('#include <color_fragment>','diffuseColor.rgb*=smoothstep(.45,.8,diffuseColor.a);vec3 top=diffuseColor.rgb*vColor.rgb;diffuseColor.rgb=mix(diffuseColor.rgb*.42,top,smoothstep(.9,.985,diffuseColor.a));').replace('#include <opaque_fragment>','#include <opaque_fragment>\ngl_FragColor.a=1.;')};
      m.userData.list=list;s.add(m);return m;
    });
    // Telephones held up in the dark: out of focus they are the lights behind every slow picture.
    const all=spots.flat(),n=Math.min(300,all.length),at=new Float32Array(n*3),shine=new Float32Array(n*3);
    for(let i=0;i<n;i++){const q=all[Math.floor(noise(i,41)*all.length)],k=.25+noise(i,42)*.9;at.set([q[0]-q[3].x*.3,q[1]+1.25,q[2]-q[3].z*.3],i*3);shine.set(i%3?[.75*k,.86*k,k]:[k,.78*k,.5*k],i*3)}
    const dots=new T.BufferGeometry();dots.setAttribute('position',new T.BufferAttribute(at,3));dots.setAttribute('color',new T.BufferAttribute(shine,3));
    const disc=texture(canvas(64,64,(c,w)=>{const g=c.createRadialGradient(32,32,0,32,32,31);g.addColorStop(0,'rgba(255,255,255,.62)');g.addColorStop(.8,'rgba(255,255,255,.75)');g.addColorStop(.9,'rgba(255,255,255,1)');g.addColorStop(1,'rgba(255,255,255,0)');c.fillStyle=g;c.fillRect(0,0,w,w)}));
    this.phones=new T.Points(dots,new T.PointsMaterial({map:disc,size:26,sizeAttenuation:false,vertexColors:true,transparent:true,depthWrite:false,blending:T.AdditiveBlending,fog:false}));this.phones.frustumCulled=false;s.add(this.phones);
    // Light you can see: beams through the damp night air.
    this.beams=new T.Group();const ray=texture(canvas(64,256,(c,w,h)=>{const id=c.createImageData(w,h);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const v=(1-y/h)**1.7*Math.sin(x/(w-1)*Math.PI)**1.6*255,k=(y*w+x)*4;id.data[k]=id.data[k+1]=id.data[k+2]=v;id.data[k+3]=255}c.putImageData(id,0,0)}));
    for(const [x,z] of [[112,-6],[112,74],[70,90],[36,90],[88,90],[112,34]])for(let i=0;i<3;i++){const to=V3(92+(i-1)*13,0,34+(z>50?12:z<10?-12:0)+(i-1)*6),from=V3(x+(i-1)*2,29,z),l=from.distanceTo(to)*.8,g=new T.PlaneGeometry(1,1);g.translate(0,-.5,0);const m=new T.Mesh(g,new T.ShaderMaterial({uniforms:{map:{value:ray}},transparent:true,depthWrite:false,blending:T.AdditiveBlending,side:T.DoubleSide,vertexShader:`varying vec2 v;uniform float a;void main(){v=uv;vec3 o=(modelMatrix*vec4(0.,0.,0.,1.)).xyz,d=normalize((modelMatrix*vec4(0.,-1.,0.,0.)).xyz),s=normalize(cross(d,cameraPosition-o));float t=-position.y;vec3 p=o+d*t*${l.toFixed(1)}+s*position.x*(1.6+t*11.);gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`,fragmentShader:'varying vec2 v;uniform sampler2D map;void main(){gl_FragColor=vec4(texture2D(map,v).rgb*vec3(.62,.75,1.)*.055,1.);}'}));m.position.copy(from);m.quaternion.setFromUnitVectors(V3(0,-1,0),to.clone().sub(from).normalize());m.frustumCulled=false;this.beams.add(m)}
    s.add(this.beams);
    // Floodlights in the corners of the roof.
    const glow=texture(canvas(128,128,(c,w)=>{const g=c.createRadialGradient(64,64,0,64,64,64);g.addColorStop(0,'rgba(255,255,250,1)');g.addColorStop(.18,'rgba(230,240,255,.5)');g.addColorStop(1,'rgba(180,210,255,0)');c.fillStyle=g;c.fillRect(0,0,w,w)}));
    for(const [x,z] of [[112,-6],[112,74],[70,-22],[70,90],[36,-22],[36,90]]){for(let i=0;i<5;i++){const p=new T.Sprite(new T.SpriteMaterial({map:glow,color:new T.Color(2.1,2.1,2.1),transparent:true,depthWrite:false,fog:false}));p.position.set(x+(i-2)*1.7,29.5,z);p.scale.setScalar(5.2);s.add(p)}}
  }
  goal(){
    const s=this.scene,g=this.frame=new T.Group(),white=new T.MeshStandardMaterial({color:'#ffffff',roughness:.32}),post=(a,b)=>{const l=a.distanceTo(b),m=new T.Mesh(new T.CylinderGeometry(.06,.06,l+.1,20),white);m.position.copy(a).add(b).multiplyScalar(.5);m.quaternion.setFromUnitVectors(V3(0,1,0),b.clone().sub(a).normalize());m.castShadow=true;g.add(m)};
    const a=30.34,b=37.66,H=2.44;post(V3(105,0,a),V3(105,H,a));post(V3(105,0,b),V3(105,H,b));post(V3(105,H,a),V3(105,H,b));
    const cord=texture(canvas(128,128,(c,w)=>{c.clearRect(0,0,w,w);c.strokeStyle='#fff';c.lineWidth=7;c.beginPath();c.moveTo(0,0);c.lineTo(w,0);c.moveTo(0,0);c.lineTo(0,w);c.moveTo(0,w);c.lineTo(w,w);c.moveTo(w,0);c.lineTo(w,w);c.stroke()}));cord.wrapS=cord.wrapT=T.RepeatWrapping;
    const net=(w,h,u,v,place)=>{const q=new T.PlaneGeometry(1,1,u,v),p=q.attributes.position,uv=q.attributes.uv;for(let i=0;i<p.count;i++){const c=place(uv.getX(i),uv.getY(i));p.setXYZ(i,c.x,c.y,c.z);uv.setXY(i,uv.getX(i)*w/.12,uv.getY(i)*h/.12)}q.computeVertexNormals();const m=new T.Mesh(q,new T.MeshStandardMaterial({map:cord,transparent:true,depthWrite:false,alphaTest:.12,side:T.DoubleSide,color:'#e9e6df',roughness:1}));g.add(m);return m};
    const back=y=>lerp(107,106.15,y/H);
    this.net=net(7.32,2.5,48,18,(u,v)=>V3(back(v*H),v*H,lerp(a,b,u)));this.net.userData.rest=this.net.geometry.attributes.position.array.slice();
    net(7.32,1.2,24,4,(u,v)=>V3(lerp(105,106.15,v),H,lerp(a,b,u)));for(const z of [a,b])net(1.7,2.44,6,8,(u,v)=>V3(lerp(105,back(v*H),u),v*H,z));
    s.add(g);
  }
  // Skin of the face: oil and sweat, wet eyes and lips, light that goes in and comes out red, matt hair.
  skinned(s){
    s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nuniform sampler2D mask;uniform float glow;float hair;float grain(vec2 p){return fract(sin(dot(floor(p),vec2(127.1,311.7)))*43758.5);}float cell(vec2 p){vec2 f=fract(p);f=f*f*(3.-2.*f);return mix(mix(grain(p),grain(p+vec2(1,0)),f.x),mix(grain(p+vec2(0,1)),grain(p+1.),f.x),f.y);}')
      .replace('#include <map_fragment>','#include <map_fragment>\nvec3 k=texture2D(mask,vMapUv).rgb;hair=max(k.r,smoothstep(.024,.008,dot(diffuseColor.rgb,vec3(.33)))*step(.3,k.g));\n#ifdef USE_COLOR\nhair=max(hair,smoothstep(.9,.4,vColor.r));\n#endif\ndiffuseColor.rgb*=1.+(1.-hair)*(vec3(.2,.1,.08)*cell(vMapUv*34.)+.1*cell(vMapUv*120.)-vec3(.13,.1,.09));')
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      // Pores and fine lines, seen only from close by; the skin is never one even colour.
      {vec2 q=vMapUv*vec2(420.);float see=(1.-smoothstep(.3,.9,max(fwidth(q.x),fwidth(q.y))))*(1.-hair);if(see>.01){float h=(cell(q)*.6+cell(q*2.3)*.4)*.0006*see;vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition),r1=cross(dy,normal),r2=cross(normal,dx);float d=dot(dx,r1);normal=normalize(abs(d)*normal-sign(d)*(dFdx(h)*r1+dFdy(h)*r2));}}`)
      .replace('#include <roughnessmap_fragment>','float roughnessFactor=mix(k.g*(1.-.14*glow*(1.-k.r)),1.,hair);')
      .replace('#include <lights_physical_fragment>','#include <lights_physical_fragment>\nmaterial.specularColor*=1.-.85*hair;material.specularF90=mix(1.,.1,hair);')
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>\n${SKIN}reflectedLight.directDiffuse+=blood(normal)*diffuseColor.rgb*(1.-hair)*step(.1,k.g);`);
  }
  dressing(v){this.dressed.push(v);return v}
  cast(clip){
    this.moves.forget();this.script=new Script(clip,this.moves);this.people?.forEach(p=>this.scene.remove(p.root));this.dressed?.forEach(v=>v.dispose());this.dressed=[];const kits=clip.kits;
    const lum=c=>{const q=new T.Color('#'+c);return q.r*.3+q.g*.59+q.b*.11};
    const keeperKit=['f2b632','7d6bd6'],shorts=kits.map(k=>lum(k)>.35?'1a2233':'f2f3f5'),number=new Map();
    // Numbers are printed into the shirt; shirt, shorts, socks, trim and boots take the club's colours in the shader.
    const patch=n=>{if(!number.has(n))number.set(n,this.dressing(texture(canvas(256,256,(c,w)=>{c.font='900 215px "Avenir Next Condensed","Helvetica Neue",Arial';c.textAlign='center';c.textBaseline='middle';c.fillStyle='#fff';c.fillText(n,w/2,w/2+12,w-20)}),false)));return number.get(n)};
    const dyed=c=>new T.Color('#'+c),dark=new T.Color('#10151f'),light=new T.Color('#f4f6f8');
    const dress=(base,t,skin)=>{const kit=t.keeper?keeperKit[t.side]:kits[t.side],pants=t.keeper?'20242c':shorts[t.side],m=this.dressing(base.clone());
      const U={parts:{value:base.userData.parts},rest:{value:base.userData.rest},number:{value:patch(String(t.number))},shirt:{value:dyed(kit)},pants:{value:dyed(pants)},sock:{value:dyed(kit)},trim:{value:lum(kit)>.5?dark:light},boot:{value:dyed(['f2f4f5','1c2026','e8472e','d9f04a'][Math.floor(noise(t.number,t.side+21)*3.99)])},ink:{value:lum(kit)>.42?dark:light},skin:{value:new T.Vector3(...skin.map((v,i)=>((v/255)**2.2)/(([193,136,109][i]/255)**2.2)))}};
      Object.assign(U,this.flutter,{print:{value:this.badge},drift:{value:V3()},twist:{value:0},glow:{value:0}});m.userData.cloth=U;
      m.onBeforeCompile=s=>{Object.assign(s.uniforms,U);
        // Shirt and shorts hang clear of the body, trail behind the run and flap; the hems most.
        s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec4 _loose;uniform vec3 drift;uniform float beat;varying float hang;varying vec3 bound;')
          .replace('#include <skinning_vertex>',`#include <skinning_vertex>
        hang=_loose.w;bound=position;if(hang>0.){float flap=sin(beat*17.+position.y*21.+position.x*13.)*.5+sin(beat*29.+position.z*31.-position.y*17.)*.3,g=hang*hang;
          // The wind lays the cloth against him in front and lifts it off his back.
          vec3 off=(skinMatrix*vec4(_loose.xyz,0.)).xyz,blown=drift*(.85+.4*flap)*mix(.6,1.,smoothstep(0.,.1,position.y));float into=dot(blown,normalize(off+1e-5));
          transformed+=off*(.003+.019*g+flap*length(drift)*.42*g)+(blown-normalize(off+1e-5)*min(into,0.)*.7)*g;}`);
        s.fragmentShader=s.fragmentShader.replace('#include <common>',`#include <common>
        uniform sampler2D parts,rest,number,print;uniform vec3 shirt,pants,sock,trim,boot,ink,skin;uniform float beat,twist,glow;uniform vec3 drift;varying float hang;varying vec3 bound;vec3 kind;float damp;
        float bump(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);vec4 h=fract(sin(vec4(dot(i,vec2(127.1,311.7)),dot(i+vec2(1,0),vec2(127.1,311.7)),dot(i+vec2(0,1),vec2(127.1,311.7)),dot(i+1.,vec2(127.1,311.7))))*43758.5);return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);}
        // Creases run across the body, pulled round by every stride.
        float crease(vec3 p,float t){vec2 q=vec2(p.x*3.+p.z*4.,p.y*10.+p.x*6.*sin(p.y*5.+1.+t)+p.z*3.);q+=(vec2(bump(q*.7+5.),bump(q*.7+t*.5))-.5)*1.6;return (1.-abs(2.*bump(q+vec2(t*.5,0.))-1.))*.6+bump(q*2.1+vec2(3.7,t*.7))*.4;}`)
        .replace('#include <map_fragment>',`#include <map_fragment>
        vec3 a=texture2D(parts,vMapUv).rgb,b=texture2D(rest,vMapUv).rgb,cloth=diffuseColor.rgb;kind=vec3(clamp(a.r+b.r+a.g,0.,1.),a.b+b.g,b.b);
        vec2 n=(vec2(.5+.118,.28+.118)-vMapUv)/.236;float print1=n.x>0.&&n.x<1.&&n.y>0.&&n.y<1.?texture2D(number,vec2(n.x,1.-n.y)).a*a.r:0.;
        // Club badge, maker's mark and the word across the chest; two rings round the sock.
        vec2 e=(vMapUv-vec2(.385,.565))/vec2(.23,.115);float word=e.x>0.&&e.x<1.&&e.y>0.&&e.y<1.?texture2D(print,vec2(e.x,1.-e.y)).a*a.r:0.;
        float ring=a.b*(smoothstep(.0,.002,vMapUv.y-.336)-smoothstep(.0,.002,vMapUv.y-.35)+smoothstep(.0,.002,vMapUv.y-.36)-smoothstep(.0,.002,vMapUv.y-.374));
        vec3 dyed=cloth*(mix(shirt,ink,max(print1,word))*a.r+pants*a.g+mix(sock,trim,ring)*a.b+trim*b.r+boot*b.g+skin*b.b);
        diffuseColor.rgb=mix(cloth,dyed,clamp(a.r+a.g+a.b+b.r+b.g+b.b,0.,1.));float pale=dot(diffuseColor.rgb,vec3(.3,.6,.1));diffuseColor.rgb*=1.-(.3-.17*a.g)*(1.-.45*pale)*kind.x*(.66-crease(bound,twist));
        // Close to, the holes of the knit; and where he sweats the shirt goes dark: chest, back and under the arms.
        vec2 knit=vMapUv*vec2(620.,620.);float seen=1.-smoothstep(.25,.7,max(fwidth(knit.x),fwidth(knit.y)));diffuseColor.rgb*=1.-.3*seen*kind.x*smoothstep(.34,.16,length(fract(knit+vec2(0.,.5*mod(floor(knit.x),2.)))-.5));
        damp=a.r*glow*smoothstep(.4,.75,bump(bound.xy*vec2(9.,6.)+3.)*.55+.5*smoothstep(.15,.5,bound.y)*(1.-smoothstep(.1,.24,abs(bound.x))));diffuseColor.rgb*=1.-.26*damp;
        diffuseColor.rgb*=1.+kind.z*(.16*bump(vMapUv*70.)+.1*bump(vMapUv*23.)-.13);`)
        .replace('#include <roughnessmap_fragment>',`float roughnessFactor=mix(mix(.88-.22*damp,.42,b.g),.52-.16*glow*bump(vMapUv*260.),b.b);`)
        .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        if(kind.x>.3){float h=crease(bound,twist)*.03*(1.-.45*dot(diffuseColor.rgb,vec3(.3,.6,.1)))*(.35+hang)*kind.x;vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition),r1=cross(dy,normal),r2=cross(normal,dx);float d=dot(dx,r1);vec3 g=sign(d)*(dFdx(h)*r1+dFdy(h)*r2);normal=normalize(abs(d)*normal-g);}`)
        .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
        // Blood under the skin warms the edge of the shadow; knitted cloth catches light along its rim.
        ${SKIN}reflectedLight.directDiffuse+=mix(vec3(0.),blood(normal)*diffuseColor.rgb,kind.z);reflectedLight.indirectSpecular+=kind.x*diffuseColor.rgb*pow(1.-saturate(dot(normal,geometryViewDir)),3.)*.35;`)};
      m.customProgramCacheKey=()=>'kit';return m};
    const flesh=base=>{const m=this.dressing(base.clone()),U={mask:{value:base.userData.mask},glow:{value:0}};m.userData.cloth=U;m.onBeforeCompile=s=>{Object.assign(s.uniforms,U);this.skinned(s)};m.customProgramCacheKey=()=>'flesh';return m};
    this.people=this.script.tracks.map((t,i)=>{
      const root=new T.Group(),model=clone(this.squad.scene),face=Math.floor(noise(t.number+t.side*50,9)*6.999);root.add(model);
      let skin=[193,136,109];const spare=[];model.traverse(o=>{const h=/^head(\d)/.exec(o.name);if(h&&+h[1]!==face)spare.push(o)});spare.forEach(o=>o.removeFromParent());
      model.traverse(o=>{if(o.isMesh&&o.material.userData.skin)skin=o.material.userData.skin});
      model.traverse(o=>{if(!o.isMesh)return;o.castShadow=true;o.receiveShadow=true;o.frustumCulled=false;if(o.material.name==='Kit')o.material=dress(o.material,t,skin);else if(o.material.userData.mask)o.material=flesh(o.material)});
      const cloth=[],looks=[],sway={value:V3()};model.traverse(o=>{if(o.isMesh&&o.material.userData.cloth)cloth.push(o.material.userData.cloth);if(o.isMesh&&o.morphTargetInfluences)looks.push(o.morphTargetInfluences)});model.traverse(o=>{if(o.isMesh&&o.material.name==='Fur')o.material=this.fur(o.material,sway);else if(o.isMesh&&/^Hair/.test(o.material.name))o.material=this.locks(o.material,sway)});
      
      if(t.keeper)this.gloves(model,t.side);
      root.scale.setScalar(.985+noise(t.number,t.side+7)*.06);this.scene.add(root);root.updateMatrixWorld(true);const skull=model.getObjectByName('Head').getWorldQuaternion(new T.Quaternion()).invert();return {t,root,cloth,looks,sway,face:V3(0,0,1).applyQuaternion(skull),crown:V3(0,1,0).applyQuaternion(skull),straight:['Left','Right'].map(n=>model.getObjectByName(n+'ForeArm').quaternion.clone()),wrist:['Left','Right'].map(n=>model.getObjectByName(n+'Hand').quaternion.clone()),joints:this.moves.bones.map(n=>model.getObjectByName(n)),body0:{},legs:['Left','Right'].map(n=>({up:model.getObjectByName(n+'UpLeg'),low:model.getObjectByName(n+'Leg'),foot:model.getObjectByName(n+'Foot'),toe:model.getObjectByName(n+'ToeBase')})),undo:[],fingers:this.fingers(model),arms:['Left','Right'].map(n=>['Arm','ForeArm','Hand'].map(k=>model.getObjectByName(n+k))),body:{spine:['Spine','Spine1','Spine2'].map(n=>model.getObjectByName(n)).filter(Boolean),neck:model.getObjectByName('Neck'),head:model.getObjectByName('Head')},bones:{feet:['LeftFoot','RightFoot','LeftLeg','RightLeg','LeftHand','RightHand','Hips','Head'].map(n=>model.getObjectByName(n)).filter(Boolean),hands:['LeftHand','RightHand'].map(n=>model.getObjectByName(n)),hips:model.getObjectByName('Hips'),head:model.getObjectByName('Head')}};
    });
    const c=this.boardCanvas.getContext('2d'),A='#'+kits[this.script.attack];c.fillStyle='#0a0f18';c.fillRect(0,0,1024,64);c.font='800 40px "Helvetica Neue",Arial';c.textBaseline='middle';
    c.fillStyle='#e9edf2';c.fillText('TOUCHLINE',40,34);c.fillStyle=A;c.fillRect(330,0,360,64);c.fillStyle=lum(kits[this.script.attack])>.5?'#10151f':'#ffffff';c.fillText('TOUCHLINE',392,34);c.fillStyle='#8fa0b3';c.fillText('TOUCHLINE',740,34);this.boardMap.needsUpdate=true;this.lens.uniforms.tint.value.set(A).convertLinearToSRGB();
    this.fascia.forEach(m=>m.material.color.set(A).multiplyScalar(.45));
    const tint=new T.Color();this.crowd.forEach((m,k)=>{m.userData.list.forEach((q,i)=>{const r=noise(i,k+5);tint.set(r<.46?A:r<.56?'#e4e6ea':r<.8?'#2f343d':r<.9?'#6b5846':'#40557a').multiplyScalar((.4+noise(i,k+8)*.4)*(q[1]>13?.66:1));m.setColorAt(i,tint)});m.instanceColor.needsUpdate=true});
    this.paperTint=[A,'#ffffff','#f5c842'];for(let i=0;i<this.paper.count;i++)this.paper.setColorAt(i,tint.set(this.paperTint[i%3]));this.paper.instanceColor.needsUpdate=true;
    this.script.caught=this.script.save.saves&&this.script.save.near&&this.script.end.y>.5;if(this.script.skill?.near)this.splice(this.people.find(p=>p.t===this.script.shooter));this.fit();this.people.forEach(p=>this.tread(p));this.tears();this.length=this.script.length;return this;
  }
  // Keeper's gloves: the hand itself, a finger's breadth thicker, with a cuff over the wrist.
  gloves(model,side){
    const body=[];model.traverse(o=>{if(o.isSkinnedMesh&&o.material.name==='Kit')body.push(o)});const m=body[0];if(!m)return;
    if(!this.mitts){
      const g=m.geometry,at=g.attributes,names=m.skeleton.bones.map(b=>b.name),n=at.position.count,hand=new Float32Array(n),fore=new Float32Array(n),pos=new Float32Array(n*3),tone=new Float32Array(n*3),v=V3(),d=V3();
      const place=k=>new T.Matrix4().copy(m.skeleton.boneInverses[names.indexOf(k)]).invert(),wrist=['Left','Right'].map(k=>V3().setFromMatrixPosition(place(k+'Hand'))),elbow=['Left','Right'].map(k=>V3().setFromMatrixPosition(place(k+'ForeArm')));
      const size=elbow[0].distanceTo(wrist[0])/.26;
      for(let i=0;i<n;i++){
        for(let c=0;c<4;c++){const w=at.skinWeight.getComponent(i,c),k=names[at.skinIndex.getComponent(i,c)];if(/Hand/.test(k))hand[i]+=w;else if(/ForeArm/.test(k))fore[i]+=w}
        v.fromBufferAttribute(at.position,i).applyMatrix4(m.bindMatrix);const s=v.distanceTo(wrist[0])<v.distanceTo(wrist[1])?0:1,up=d.copy(elbow[s]).sub(wrist[s]).normalize().dot(v.clone().sub(wrist[s]))/size,near=v.distanceTo(wrist[s])/size;
        const cuff=up>-.005&&up<.075&&near<.1;hand[i]=hand[i]>.5||cuff?1:0;const thick=(cuff?.011:.0075)*size;
        d.fromBufferAttribute(at.normal,i);v.fromBufferAttribute(at.position,i).addScaledVector(d.normalize(),thick);v.toArray(pos,i*3);
        // Dark cuff and finger tips in the light: palms are pale latex, backs coloured.
        tone.set(cuff?[.03,.035,.05]:d.y<-.25?[.75,.76,.74]:side?[.9,.2,.05]:[.03,.5,.2],i*3);
      }
      const old=g.index,index=[];for(let i=0;i<old.count;i+=3){const t=[old.getX(i),old.getX(i+1),old.getX(i+2)];if(t.every(k=>hand[k]))index.push(...t)}
      const q=new T.BufferGeometry();q.setAttribute('position',new T.BufferAttribute(pos,3));for(const k of ['normal','skinIndex','skinWeight'])q.setAttribute(k,at[k]);q.setAttribute('color',new T.BufferAttribute(tone,3));q.setIndex(index);this.mitts=q;
      this.latex=new T.MeshStandardMaterial({vertexColors:true,roughness:.72,side:T.DoubleSide});
    }
    const w=new T.SkinnedMesh(this.mitts,this.latex);w.castShadow=true;w.frustumCulled=false;m.parent.add(w);w.position.copy(m.position);w.quaternion.copy(m.quaternion);w.scale.copy(m.scale);w.bind(m.skeleton,m.bindMatrix);
  }
  // How every finger closes: towards the palm, side by side. `open` is how the hand is, 0 relaxed, 1 a fist, -1 spread.
  fingers(model){
    model.updateMatrixWorld(true);const P=n=>model.getObjectByName(n).getWorldPosition(V3()),out=[];
    for(const s of ['Left','Right']){
      const root=P(s+'Hand'),mid=P(s+'HandMiddle1').sub(root).normalize(),palm=mid.clone().cross(P(s+'HandIndex1').sub(P(s+'HandPinky1'))).normalize();if(palm.x*(s==='Left'?1:-1)>0)palm.negate();
      ['Thumb','Index','Middle','Ring','Pinky'].forEach((f,k)=>{for(let d=1;d<4;d++){
        const b=model.getObjectByName(`${s}Hand${f}${d}`);if(!b)continue;const tip=b.children[0],along=(tip?tip.getWorldPosition(V3()):P(`${s}Hand${f}${d}`)).sub(tip?P(b.name):P(`${s}Hand${f}${d-1}`)).normalize(),axis=along.clone().cross(palm).normalize(),side=k&&d===1?mid.clone().multiplyScalar(1.6).add(along):null;
        const inv=b.getWorldQuaternion(new T.Quaternion()).invert(),rest=b.quaternion.clone();
        // Fingers lie next to each other instead of standing apart.
        const close=new T.Quaternion();if(!k&&d===1)close.setFromUnitVectors(along.clone().applyQuaternion(inv),mid.clone().addScaledVector(along,.55).addScaledVector(palm,.28).normalize().applyQuaternion(inv));if(side){const flat=v=>v.addScaledVector(palm,-v.dot(palm)).normalize();close.setFromUnitVectors(flat(along.clone()).applyQuaternion(inv),flat(side).applyQuaternion(inv))}
        out.push({bone:b,rest,close,axis:axis.applyQuaternion(inv),curl:k?[.42,.62,.4][d-1]*(1+.12*(k-2)):[.12,.2,.25][d-1],fist:k?[1.35,1.6,1][d-1]:[.45,.6,.7][d-1]});
      }});
    }
    return out;
  }
  grip(p,open){
    if(p.hand===open)return;p.hand=open;
    for(const f of p.fingers)f.bone.quaternion.copy(f.rest).multiply(still.identity().slerp(f.close,open<0?1+open*.8:1)).multiply(spin.setFromAxisAngle(f.axis,open<0?f.curl*(1+open*.75):lerp(f.curl,f.fist,open)));
  }
  // The body at a moment: captured moves along his way, and for the keeper his save on top.
  pose(p,time){
    const S=this.script,L=this.moves,q=S.at(p.t,time),b=L.at(p.t.track,(time-S.begin)/.05,p.body0),K=S.save;p.act=0;if(p.t===S.keeper&&K.aside)q.z+=K.side*K.aside*step(K.off,K.start+.1,time);
    for(const [bone,rest] of p.undo.splice(0).reverse())bone.quaternion.copy(rest);
    // Trunk and arms flow from one captured move into the next: each angle is taken over a tenth of a second around now.
    if(!this.legsOnly){
      const u=(time-S.begin)/.05,up=this.upper??=L.bones.map((n,i)=>/Hips|Leg|Foot|Toe/.test(n)?-1:i).filter(i=>i>=0),sum=p.flow??=L.bones.map(()=>new T.Quaternion()),swing=/Arm|Hand|Shoulder/,runs=k=>{const c=p.t.track[clamp(k,0,p.t.track.length-1)];return c.run||c.learned?1:0},own=[-3,-2,-1,0,1,2].reduce((m,k)=>m+lerp(runs(Math.floor(u)+k),runs(Math.floor(u)+k+1),u-Math.floor(u)),0)/6;for(const i of up)sum[i].copy(b.q[i]);
      for(const [d,w] of [[-1.7,.33],[-.85,.75],[.85,.75],[1.7,.33]]){const o=L.at(p.t.track,Math.max(0,u+d),p.body1??={});for(const i of up){const a=sum[i],q=o.q[i],k=(a.x*q.x+a.y*q.y+a.z*q.z+a.w*q.w<0?-1:1)*w;a.set(a.x+q.x*k,a.y+q.y*k,a.z+q.z*k,a.w+q.w*k)}}
      // The swing of the arms at a run is as filmed; averaged, it would shrink.
      for(const i of up){sum[i].normalize();b.q[i].slerp(sum[i],swing.test(L.bones[i])?1-own:1)}
      // The legs a little too, so that one stride runs into the next; what stands on the ground is put back there afterwards.
      const down=this.lower??=L.bones.map((n,i)=>/Leg|Foot/.test(n)?i:-1).filter(i=>i>=0),was=down.map(i=>b.q[i].clone());
      for(const d of [-.8,.8]){const o=L.at(p.t.track,Math.max(0,u+d),p.body1??={});down.forEach((i,j)=>{const a=was[j],q=o.q[i],k=(a.x*q.x+a.y*q.y+a.z*q.z+a.w*q.w<0?-1:1)*.42;a.set(a.x+q.x*k,a.y+q.y*k,a.z+q.z*k,a.w+q.w*k)})}
      down.forEach((i,j)=>b.q[i].copy(was[j]).normalize());
    }
    // The captured jumpers leap for a basket, two thirds of a metre. In a match it is a good foot, off a shallower crouch.
    if(S.header&&(p.t===S.shooter||p.t.contest)){const u=time-S.release,w=step(-.75,-.55,u)*(1-step(.5,.75,u)),y=b.hips[1];b.hips[1]=lerp(y,y>.95?.95+(y-.95)*.58:y>.92?y:.92-(.92-y)*.6,w)}
    // As the shot comes he is set: feet wide, weight forward, hands low in front of him. A little hop
    // brings him onto his toes, landing as the ball is struck.
    p.hop=false;
    if(p.t===S.keeper){
      const off=1-step(S.arrive+.35,S.arrive+.9,time),w=step(S.release-1.15,S.release-.6,time)*off*.88,low=step(S.release-.5,S.release-.2,time)*off*.88,leg=this.stance??=L.bones.map(n=>/Hips|Leg|Foot|Toe/.test(n));
      if(w>0){const r=L.sample(L.dives[0],false,leap),u=time-Math.min(S.release,K.start)+.02,bump=(a,z)=>u>a&&u<z?Math.sin((u-a)/(z-a)*Math.PI):0;b.q.forEach((v,i)=>v.slerp(r.q[i],leg[i]?low:w));for(let i=0;i<3;i++)b.hips[i]=lerp(b.hips[i],r.hips[i],low);b.hips[1]+=low*(bump(-.27,-.07)*.07-bump(-.45,-.25)*.035-bump(-.08,.16)*.05);b.hips[0]+=Math.sin(time*2.3)*.02*w;p.hop=u>-.25&&u<-.09;p.set=low>.5&&!p.hop}else p.set=false;
    }
    if(p.t===S.keeper&&!K.wide&&time>K.start){
      const s=(time-K.start)*K.rate,m=K.side<0,whole=((L.moves[K.clip]?.[1]??2)-1)/L.fps-K.skip,at=K.near?s<K.phase?s:K.phase+(s-K.phase)*.2:Math.min(s,whole)+K.skip,k=step(0,.16,s)*(K.near?1-step(K.phase*2.2,K.phase*2.2+.45,s):1-step(whole-.25,whole+.45,s));
      if(K.star){
        const r=L.sample(L.dives[2]+Math.min(s,1.5)*L.fps,m,fall),w=step(0,.12,s)*(1-step(1.05,1.5,s));b.q.forEach((v,i)=>v.slerp(r.q[i],w));for(let i=0;i<3;i++)b.hips[i]=lerp(b.hips[i],r.hips[i],w);p.act=w;
      }else{
      const low=L.sample(K.from+at*L.fps,m,fall);low.hips[0]*=K.size;
      if(K.high){const [off,far,down]=L.flight,w=step(off-.1,far,at)*(1-step(far+.04,down+.06,at));low.hips[1]+=K.rise*w;low.q[0].premultiply(spin.setFromAxisAngle(V3(0,0,1),-K.roll*K.side*w))}
      b.q.forEach((v,i)=>v.slerp(low.q[i],k));for(let i=0;i<3;i++)b.hips[i]=lerp(b.hips[i],low.hips[i],k);p.act=k;
      // Along the goal line, whichever way he was turned.
      q.heading+=wrap(-Math.PI/2-q.heading)*k*.85;
      }
    }
    p.joints.forEach((j,i)=>j.quaternion.copy(b.q[i]));p.bones.hips.position.set(...b.hips);
    const u=clamp((time-S.begin)/.05,0,p.t.tilt.length-1.001),i=Math.floor(u);let [x,z]=[0,1].map(c=>lerp(p.t.tilt[i][c],p.t.tilt[i+1][c],u-i));
    // A full strike: he falls away over the standing leg, the arm on that side thrown wide as the leg goes back and swept
    // across as it comes through, and the boot carries on up after the ball.
    const hit=p.t.strikes.find(v=>v.name==='drive'&&Math.abs(v.at-time)<1);
    const lean=S.tackle?.manner==='body'&&(p.t===S.winner||p.t===S.shooter)?step(S.release-1,S.release-.45,time)*(1-step(S.release+.75,S.release+1.15,time)):0;
    let near=0,jolt=0;if(lean>0){const o=S.at(p.t===S.winner?S.shooter:S.winner,time);near=clamp(((o.x-q.x)*Math.cos(q.heading)-(o.z-q.z)*Math.sin(q.heading))*2.5,-1,1);x+=near*lean*(p.t===S.winner?.15:.1);
      // Each time the shoulders meet the blow runs through both of them: the one who is beaten is thrown further.
      const u=time-S.release,m=p.t===S.winner?-.14:-.34;for(const [at,w] of BUMPS){const v=u-at;if(v>0&&v<1){const e=(v/.15)**2*Math.exp(2-2*v/.15)-.25*Math.exp(-(((v-.48)/.14)**2));x+=near*m*w*e;jolt+=w*e}}}
    const jig=this.jig(p,time);if(jig){const [w,,bend,lean]=jig;z+=(bend-z)*w;x=x*(1-w)+lean*w}
    if(S.skill?.dip?.length&&p.t===S.shooter){const v=time-S.skill.at,d=S.skill.dip;if(v>d[0][0]&&v<d.at(-1)[0])x+=flow(d,v)[0]*S.skill.side*(Math.sin(q.heading)*S.skill.u[0]+Math.cos(q.heading)*S.skill.u[1]>0?1:-1)}
    const turn=(bone,axis,a)=>{const w=still.identity();for(let b=bone.parent;b&&b!==p.root;b=b.parent)w.premultiply(b.quaternion);bone.quaternion.premultiply(spin.setFromAxisAngle(axis.applyQuaternion(w.invert()),a))};
    // Shoulder to shoulder each has the near arm out to feel the other.
    if(lean>0)p.arms.forEach(([a,l],k)=>{const e=k?-1:1,w=Math.max(0,near*e)*lean;turn(l,V3(-1,0,0),.8*w);turn(a,V3(0,0,e),.36*w)});
    if(p.tense>.02&&!lean&&p.t!==S.keeper){const w=p.tense,slow=1-step(3.5,6.5,q.pace??q.speed),at=S.ball(time),o=Math.sign((at.x-q.x)*Math.cos(q.heading)-(at.z-q.z)*Math.sin(q.heading))||1;
      for(const v of p.body.spine)turn(v,V3(1,0,0),.17*w*slow/p.body.spine.length);
      // Elbows out, forearms up; with the ball the arm away from it keeps the other man off.
      p.arms.forEach(([a,l],k)=>{const e=k?-1:1,mine=p.t===S.shooter&&Math.hypot(at.x-q.x,at.z-q.z)<1.6?.16:0;turn(a,V3(0,0,e),(.12*slow+(e!==o?mine*(.4+.6*slow):0))*w);turn(l,V3(-1,0,0),.42*slow*w)})}
    if(jig){const [w,,,,twist,wide]=jig,e=-S.skill.side;for(const v of p.body.spine)turn(v,V3(0,1,0),e*twist*w/p.body.spine.length);
      p.arms.forEach(([a,l],k)=>{const o=k?-1:1;turn(a,V3(0,0,o),wide*w*.55)})}
    if(Math.abs(jolt)>.01){const s=p.t===S.winner?.45:1;for(const v of p.body.spine)turn(v,V3(0,1,0),near*jolt*.3*s/p.body.spine.length);p.arms.forEach(([a,l],k)=>{const e=k?-1:1,far=Math.max(0,-near*e);turn(a,V3(0,0,e),far*Math.max(0,jolt)*.75*s);turn(l,V3(0,0,e),far*Math.max(0,jolt)*.3*s)})}
    // Brings a limb part way to a direction as seen from the hips: across (outwards), up, ahead.
    const point=(bone,child,to,w)=>{if(w<.01)return;const c=child.position.clone().applyQuaternion(bone.quaternion),P=still.identity();for(let b=bone.parent;b&&b!==p.root;b=b.parent)P.premultiply(b.quaternion);const up=P.clone();c.applyQuaternion(up).normalize();const fix=new T.Quaternion().slerp(spin.setFromUnitVectors(c,to.normalize()),w);bone.quaternion.premultiply(up.clone().invert().multiply(fix).multiply(up))};
    // A limb swings through these positions without stopping at any of them.
    const keyed=(keys,u)=>{let j=1;while(j<keys.length-1&&u>keys[j][0])j++;const a=keys[j-1],b=keys[j],o=keys[j-2]??a,e=keys[j+1]??b,d=b[0]-a[0],k=clamp((u-a[0])/d,0,1),k2=k*k,k3=k2*k,m=(p,q,i)=>q===p?0:(q[i]-p[i])/(q[0]-p[0])*d;return a.slice(1).map((v,i)=>{i++;return (2*k3-3*k2+1)*v+(k3-2*k2+k)*m(o,b,i)+(3*k2-2*k3)*b[i]+(k3-k2)*m(a,e,i)})};
    const limbs=(arms,legs,w,v)=>{
      if(arms)p.arms.forEach(([a,l,h],k)=>{const s=k?-1:1,q=arms(k);point(a,l,V3(q[0]*s,q[1],q[2]),w);point(l,h,V3(q[3]*s,q[4],q[5]),w)});
      if(legs)p.legs.forEach(({up,low,foot,toe},k)=>{const s=k?-1:1,q=legs(k),e=Array.isArray(v)?v[k]:v;point(up,low,V3(q[0]*s,q[1],q[2]),e);point(low,foot,V3(q[3]*s,q[4],q[5]),e);if(q[6]!=null)point(foot,toe,V3(q[6]*s,q[7],q[8]),e)});
    };
    if(S.header&&(p.t===S.shooter||p.t.contest)){
      // Off one foot with both arms swinging up and the other knee driven high; in the air elbows wide, back arched and shins
      // behind; then trunk and legs close like a clasp knife, and he comes down on soft knees, arms still out.
      const u=time-S.release-(p.t===S.shooter?0:.04),w=step(-.6,-.42,u)*(1-step(.35,.7,u)),v=step(-.34,-.24,u)*(1-step(.18,.32,u)),lead=noise(p.t.number,51)<.5?0:1;
      // One arm goes for balance and room, the other comes across in front of him.
      limbs(k=>{const q=keyed(HEADER.arms,u+(k===lead?0:.03));if(k!==lead){q[0]*=.72;q[2]+=.2}else{q[1]+=.1}return q},k=>keyed(k?HEADER.free:HEADER.jump,u),w*.92,[v*.85,Math.max(v,step(-.56,-.46,u)*(1-step(0,.1,u)))*.85]);
    }
    if(hit&&p.act<.01){
      const u=time-hit.at,f=hit.foot,far=hit.shot&&S.scene==='freeKick'?1:.7;x+=f*.2*far*step(-.32,-.04,u)*(1-step(.12,.55,u));
      const k=f>0?0:1,wide=step(-.42,-.14,u)*(1-step(.02,.32,u)),through=step(.04,.2,u)*(1-step(.26,.6,u));
      turn(p.arms[k][0],V3(0,0,f),.6*far*wide);p.arms[k][1].quaternion.slerp(p.straight[k],.55*wide);turn(p.arms[1-k][0],V3(0,0,-f),.35*far*step(-.1,.12,u)*(1-step(.3,.7,u)));
      turn(p.legs[1-k].up,V3(1,0,0),-(hit.shot&&S.scene==='freeKick'?.8:.4)*through);
    }
    if(Math.abs(x)+Math.abs(z)>.004){
      // About the point he stands on; the feet stay flat on the grass.
      const T1=new T.Quaternion().setFromEuler(new T.Euler(z,0,-x)),back=T1.clone().invert(),H=p.bones.hips;H.position.applyQuaternion(T1);H.quaternion.premultiply(T1);
      for(const l of p.legs){const w=H.quaternion.clone().multiply(l.up.quaternion).multiply(l.low.quaternion);l.foot.quaternion.premultiply(w.clone().invert().multiply(back).multiply(w))}
      const n=p.bones.head,w=H.quaternion.clone();for(const b of p.body.spine)w.multiply(b.quaternion);w.multiply(p.body.neck.quaternion);n.quaternion.premultiply(w.clone().invert().multiply(still.identity().slerp(back,.6)).multiply(w));
    }
    // Arms are what he keeps his balance with: out to the sides when he turns or brakes, the outer one further, and a
    // little away from the body with the ball at his feet. They come out at the shoulder and open at the elbow.
    if(p.t!==S.keeper&&p.act<.01){
      const [bend,stop,ready,loose]=[2,3,4,5].map(c=>lerp(p.t.tilt[i][c],p.t.tilt[i+1][c],u-i)),ball=p.t.taps.reduce((m,v)=>Math.max(m,1-step(.5,1.1,Math.abs(v.at-time))),0),w=1-p.t.strikes.reduce((m,v)=>Math.max(m,1-step(.55,.9,Math.abs(v.at-time))),0);
      p.arms.forEach(([up,low,hand],k)=>{
        const side=k?-1:1,out=(Math.abs(bend)*.1+Math.max(0,-bend*side)*.16+stop*.1+ball*.08+ready*.2)*w*(p.t.track[Math.min(i,p.t.track.length-1)].act?0:1);
        // About the line he faces, as seen from the hips; the elbow opens by half as much.
        const back=still.identity();for(let b=up.parent;b&&b!==p.root;b=b.parent)back.premultiply(b.quaternion);const axis=V3(0,0,side).applyQuaternion(back.invert());up.quaternion.premultiply(spin.setFromAxisAngle(axis,out));
        // Nobody runs or shuffles about with straight arms: the elbows stay bent, hands in front of the hips.
        const above=low.position.clone().applyQuaternion(up.quaternion),fore=hand.position.clone().applyQuaternion(low.quaternion).applyQuaternion(up.quaternion),lack=Math.max(0,lerp(.85,1.2,ready)+noise(p.t.number,k+19)*.2-above.angleTo(fore))*Math.max(ready,loose*.85)*Math.max(w,.65)*.72;
        if(lack>.01){const A=above.normalize().applyQuaternion(back.invert());turn(low,A.cross(V3(-side*.45,.1,1).normalize()).normalize(),lack)}
      });
      // Ready to go either way he bends forward from the hips.
      if(ready>.01)p.body.spine.forEach(v=>turn(v,V3(1,0,0),ready*w*.3/p.body.spine.length));
    }
    p.root.position.set(q.x,-.012,q.z);p.root.rotation.set(0,q.heading,0,'YXZ');p.now=[q,p.act];if(!this.legsOnly)this.carry(p,time);
    // Hands are loose when he runs, clenched when he celebrates, spread for keepers and open arms.
    const after=time-S.arrive;this.grip(p,Math.round(20*(p.t===S.keeper?-.8*step(S.release-1.2,S.release-.6,time)*(1-step(1.2,1.8,after)):p.t.joy?lerp(p.t.joy[1]?-.4:.95,.95,step(3.5,3.9,after))*step(1.9,2.4,after):p.t.glad?.9*step(1.2,1.7,after):p.t.strikes.some(v=>Math.abs(v.at-time)<.35)?.15:.1))/20);
  }
  // An arm that swings: the elbow brushes past the ribs, the forearm points the way he goes and at most turns in a little.
  // What the moves and all that was put on top of them add up to is brought back into that range, softly, never cut off.
  carry(p,time){
    const S=this.script,T0=p.t,i=clamp(Math.floor((time-S.begin)/.05),0,T0.track.length-1),free=(1-p.act)*(T0.track[i].act||T0===S.keeper||T0.wall||S.header&&(T0===S.shooter||T0.contest)&&Math.abs(time-S.release)<1.1?0:1)*(1-T0.strikes.reduce((m,v)=>Math.max(m,1-step(.45,.8,Math.abs(v.at-time))),0));
    p.loose=(p.loose??free)+clamp(free-(p.loose??free),-.12,.12);const w=p.loose;if(w<.01&&(T0.strikes.length||T0===S.keeper))return;
    p.root.updateMatrixWorld(true);const run=step(1.5,4,p.now[0].speed),neck=p.body.neck.getWorldPosition(V3()).sub(p.bones.hips.getWorldPosition(V3())).normalize();
    const spin1=(bone,axis,a)=>{const W=bone.parent.getWorldQuaternion(new T.Quaternion());bone.quaternion.premultiply(W.clone().invert().multiply(new T.Quaternion().setFromAxisAngle(axis,a)).multiply(W));bone.updateMatrixWorld(true)};
    // Beyond `from` only a part of what is left counts.
    const soft=(v,from,part)=>v>from?from+(v-from)*part:v;
    p.arms.forEach(([up,low,hand],k)=>{
      const a=up.getWorldPosition(V3()),x=a.clone().sub(p.arms[1-k][0].getWorldPosition(V3()));x.addScaledVector(neck,-x.dot(neck)).normalize();const ahead=x.clone().cross(neck).multiplyScalar(k?-1:1);
      // At a run the elbow drives back past the body and the hand comes to the hip; it does not stay in front of the belly.
      spin1(up,x.clone().multiplyScalar(k?-1:1),.2*run*w);
      let u=low.getWorldPosition(V3()).sub(a).normalize();const out=Math.asin(clamp(u.dot(x),-1,1)),most=lerp(.42,.3,run),less=out-soft(out,most,.3);
      if(less>.005)spin1(up,neck.clone().multiplyScalar(-1).cross(x).normalize(),-less*w);
      u=low.getWorldPosition(V3()).sub(up.getWorldPosition(V3())).normalize();
      // The elbow keeps its angle through the swing: about square at a run, never folded shut, never straight. The wrist is loose, not cocked.
      const w0=hand.getWorldPosition(V3()).sub(low.getWorldPosition(V3())).normalize(),fold=u.angleTo(w0),least=lerp(.3,1.15,run),bent=fold<least?least-(least-fold)*.15:fold<1.65?fold:1.65+.35*Math.tanh((fold-1.65)/.35);
      if(Math.abs(bent-fold)>.005&&fold>.05)spin1(low,u.clone().cross(w0).normalize(),(bent-fold)*Math.max(w,!T0.strikes.length&&T0!==S.keeper?.6*run:0));
      hand.quaternion.slerp(p.wrist[k],.5*w);hand.updateMatrixWorld(true);
      // Turned about the upper arm the forearm comes forward again when it lies across the chest or sticks out.
      const f=hand.getWorldPosition(V3()).sub(low.getWorldPosition(V3())).normalize(),e=f.clone().addScaledVector(u,-f.dot(u)),r=e.length();if(r<.25)return;e.normalize();
      const o=u.clone().cross(e),A=e.dot(x)*r+f.dot(u)*u.dot(x),B=o.dot(x)*r,across=Math.asin(clamp(A,-1,1)),want=across<0?-soft(-across,lerp(.45,.3,run),.35):soft(across,.3,.35);if(Math.abs(want-across)<.005||Math.abs(B)<.05)return;
      spin1(up,u,clamp((Math.sin(want)-A)/B,-.6,.6)*w);
    });
  }
  // Chest and eyes follow the ball; the keeper's gloves go to it.
  // When he looks around: twice before every ball that comes to him, and every second while he carries it.
  scans(t){
    if(t.scan)return t.scan;const S=this.script,out=[],moves=S.relay?[...S.moves,{receiver:S.relay.mate.id,release:S.relay.pass,land:S.relay.at}]:S.moves;
    for(const m of moves){if(m.receiver!==t.id||m.source===m.receiver||t===S.shooter&&S.header)continue;const s=noise(t.number,m.release)<.5?1:-1;out.push([m.release-1.25,s],[m.release-.62,-s])}
    if(t===S.shooter&&!S.tackle&&S.scene!=='corner'&&!S.header&&!['freeKick','penalty'].includes(S.scene))out.push([S.release-1.5,noise(t.number,5)<.5?.55:-.55]);
    if(S.tackle){if(t===S.shooter)for(let u=S.begin+.5,j=0;u<S.release-1;u+=1.05,j++)out.push([u,j%2?.62:-.62]);if(t===S.winner)out.push([S.relay.reach+.03,.6])}
    if(!out.length&&!t.keeper)for(let u=S.begin+noise(t.number,71)*1.4;u<S.release-.7;u+=1.3+noise(t.number,u)*.8)out.push([u,(noise(t.number,u*3)<.5?-1:1)*.7]);
    return t.scan=out;
  }
  // What he looks at: the ball, and once it is in, those who scored look at the scorer.
  sight(p,time){
    const S=this.script,b=S.ball(time);if(S.kind!=='goal'||p.t.side!==S.attack||p.t===S.shooter||p.t.keeper)return b;
    const him=this.people.find(o=>o.t===S.shooter);return b.lerp(him.body.head.getWorldPosition(V3()),step(S.arrive+.25,S.arrive+.8,time));
  }
  // How much is at stake for a man right now, 0 to 1: with the ball at his feet, or next to the one who has it.
  nerve(p,time,ball){
    const S=this.script;if(!ball||p.t.wall)return .4;const d=Math.hypot(ball.x-p.root.position.x,ball.z-p.root.position.z);
    return (p.t.joy||S.kind==='goal'?1-step(S.arrive,S.arrive+.4,time):1)*lerp(.3,1,1-step(2.5,11,d));
  }
  balance(p,q,act,time,ball){
    const B=p.body,S=this.script,at=p.root.position,turn=ball?wrap(Math.atan2(ball.x-at.x,ball.z-at.z)-q.heading):0,far=ball?Math.hypot(ball.x-at.x,ball.z-at.z):20,busy=p.t.strikes.some(v=>Math.abs(v.at-time)<.45)?.3:1;
    const watch=p.t.watch?.find(w=>time>w.from&&time<w.to);
    // Everybody follows the ball. One coming from behind is watched over the shoulder: trunk and head turn right round,
    // always over the same one. A scorer has no eyes for it any more.
    const free=p.t!==S.keeper&&!p.t.wall,glad=p.t.joy?step(.25,.7,time-S.arrive):0;if(ball&&Math.abs(turn)<1.7)p.t.eye=Math.sign(turn)||1;
    if(p.t.eye&&Math.sign(turn)!==p.t.eye&&Math.PI*2-Math.abs(turn)>3.55){p.t.eye=Math.sign(turn);if(watch)watch.side=p.t.eye}
    const over=watch?.side||p.t.eye,round=free&&Math.abs(turn)>1.8&&over&&Math.sign(turn)!==over?turn+over*Math.PI*2:turn;
    let look=(free?clamp(round,-2,2):clamp(turn,-1.2,1.2)*(1-step(2.1,2.7,Math.abs(turn))))*(1-act)*busy*(1-glad)*step(.2,.6,far);const dt=Math.abs(time-(p.seen??-9));p.seen=time;
    // Before the ball comes he looks over one shoulder, then the other: who is on me, where is the room. On the ball he
    // glances up between touches.
    let scan=0;if(free&&!watch?.never&&!act)for(const [t0,side] of this.scans(p.t)){const u=(time-t0)/.42;if(u>0&&u<1)scan+=side*Math.sin(u*Math.PI)**.7}
    look=clamp(look*(1-Math.min(1,Math.abs(scan)))+scan*1.45,-2,2);
    p.look=dt>.35?look:p.look+clamp((look-p.look)*(1-Math.exp(-dt*(scan?17:11))),-8*dt,8*dt);
    const down=.16*(1-step(1.8,3.6,far))*(1-act)*busy,bend=(bone,x,y)=>{p.undo.push([bone,bone.quaternion.clone()]);bone.quaternion.multiply(new T.Quaternion().setFromEuler(new T.Euler(x,y,0,'YXZ')))};
    for(const v of B.spine)bend(v,0,clamp(p.look,-1.8,1.8)*.34/B.spine.length);bend(B.neck,down*.4,p.look*.28);bend(B.head,down*.6,p.look*.34);
    // Whatever the body does, eyes stay level: the neck takes out the tilt of the trunk, and the chin neither drops nor points at the sky.
    const calm=(1-act)*(1-.75*p.t.deeds.reduce((m,d)=>{const a=S.begin+d.at*.05,z=S.begin+d.end*.05;return Math.max(m,step(a-.45,a-.05,time)*(1-step(z,z+.45,time)))},0)),leaps=S.header&&(p.t===S.shooter||p.t.contest);
    if(calm>.01){
      p.root.updateMatrixWorld(true);const now=B.head.getWorldQuaternion(new T.Quaternion()),f=p.face.clone().applyQuaternion(now),u=p.crown.clone().applyQuaternion(now),own=Math.atan2(f.x,f.z),yaw=own+wrap(q.heading+p.look-own),pitch=Math.asin(clamp(f.y,-1,1));
      const high=ball?clamp(Math.atan2(ball.y-1.65,Math.max(1,far)),lerp(-.5,-.22,step(1.6,3.6,far)),leaps?.5:.3)*(1-glad)+.08*glad:-.04,tip=lerp(pitch*.25,high,.75),basis=(f,u)=>{const r=u.clone().cross(f).normalize();return new T.Matrix4().makeBasis(r,f.clone().cross(r),f)};
      const F=V3(Math.sin(yaw)*Math.cos(tip),Math.sin(tip),Math.cos(yaw)*Math.cos(tip)),U=u.clone().multiplyScalar(.18).add(V3(0,.82,0)),fix=new T.Quaternion().setFromRotationMatrix(basis(F,U).multiply(basis(f,u).transpose()));
      for(const [bone,k] of [[B.neck,.45],[B.head,.55]]){const w=bone.parent.getWorldQuaternion(new T.Quaternion());p.undo.push([bone,bone.quaternion.clone()]);bone.quaternion.premultiply(w.clone().invert().multiply(new T.Quaternion().slerp(fix,k*calm)).multiply(w));bone.updateMatrixWorld(true)}
    }
    // A header is struck with the forehead: the trunk arches back, then whips through.
    if(p.t===S.shooter&&S.header){const u=time-S.release,k=step(-.45,-.12,u)*(1-step(-.1,.02,u))*-.2+step(-.09,.03,u)*(1-step(.1,.45,u))*.34;for(const v of B.spine)bend(v,k,0);bend(B.neck,k*.6,0)}
    // Hands travel in front of the body, and never closer to the shoulder than a folded elbow allows.
    const hands=(goals,w)=>{p.root.updateMatrixWorld(true);p.arms.forEach(([up,low,hand],i)=>{if(!goals[i]||w<=.01)return;const n=hand.getWorldPosition(V3()),e=low.getWorldPosition(V3()),o=up.getWorldPosition(V3()),front=V3(Math.sin(q.heading),0,Math.cos(q.heading)),to=n.clone().lerp(goals[i],w).addScaledVector(front,Math.sin(Math.min(1,w)*Math.PI)*.2),near=to.distanceTo(o);if(near<.3)to.addScaledVector(front,Math.sqrt(.09-near*near));const c=to.clone().sub(o).normalize(),out=V3((i?-1:1)*Math.cos(q.heading),-.35,(i?1:-1)*Math.sin(q.heading)),pole=e.sub(o).normalize().multiplyScalar(.4).addScaledVector(out,w);pole.addScaledVector(c,-pole.dot(c));for(const v of [up,low,hand])p.undo.push([v,v.quaternion.clone()]);this.reach({up,low,foot:hand},to,pole.normalize(),'hand')})};
    // The chance is gone: hands to the head.
    if(p.t===S.shooter&&S.kind!=='goal'&&!S.tackle&&!p.t.deeds.length){const w=step(S.arrive+.25,S.arrive+1,time);if(w>0){p.root.updateMatrixWorld(true);const c=B.head.getWorldPosition(V3()),h=q.heading;hands([1,-1].map(s=>c.clone().add(V3(Math.cos(h)*.13*s+Math.sin(h)*.04,.15,-Math.sin(h)*.13*s+Math.cos(h)*.04))),w)}}
    // Men in the wall keep their hands where a wall keeps them, until they jump.
    if(p.t.wall){const w=.95*(1-step(S.release-.05,S.release+.2,time)),h=q.heading;if(w>.01){p.root.updateMatrixWorld(true);const c=p.bones.hips.getWorldPosition(V3());hands([1,-1].map(s=>c.clone().add(V3(Math.cos(h)*.055*s+Math.sin(h)*(s>0?.27:.23),-.05,-Math.sin(h)*.055*s+Math.cos(h)*(s>0?.27:.23)))),w)}}
    // A chasing defender gets a hand to the runner's shirt.
    if(p.t.chase&&!p.t.slides){const me=S.at(S.shooter,time),x=me.x-at.x,z=me.z-at.z,d=Math.hypot(x,z),w=step(S.release-1.5,S.release-1.2,time)*(1-step(S.release-.5,S.release-.25,time))*(1-step(1.15,1.6,d));if(w>0){const right=x*Math.cos(q.heading)-z*Math.sin(q.heading)<0?1:0,g=V3(me.x-Math.sin(me.heading)*.14,1.22,me.z-Math.cos(me.heading)*.14),l=[null,null];l[right]=g;hands(l,w)}}
    // Hands rest on the grass, never in it.
    if(act>.3||p.t.deeds.length){p.root.updateMatrixWorld(true);for(const [up,low,hand] of p.arms){const n=hand.getWorldPosition(V3());if(n.y>.05)continue;for(const v of [up,low,hand])p.undo.push([v,v.quaternion.clone()]);const o=up.getWorldPosition(V3()),c=n.clone().sub(o).normalize(),pole=low.getWorldPosition(V3()).sub(o);pole.addScaledVector(c,-pole.dot(c)).add(V3(0,.05,0));this.reach({up,low,foot:hand},n.setY(.05),pole.normalize(),'hand')}}
    if(p.t===S.keeper&&S.save.saves){
      const K=S.save,w=step(S.meet-.3,S.meet-.02,time)*(1-(S.caught?step(S.meet+1.2,S.meet+1.8,time):step(S.meet+.02,S.meet+.2,time)));if(w<=0)return;
      p.root.updateMatrixWorld(true);const h=q.heading,to=K.target.clone();
      // A ball that sticks is brought to the chest.
      if(S.caught)to.lerp(p.body.spine.at(-1).getWorldPosition(V3()).add(V3(Math.sin(h)*.36,-.02,Math.cos(h)*.36)),step(S.meet,S.meet+.3,time));
      p.arms.forEach((a,i)=>{const [up,low,hand]=a,l={up,low,foot:hand},n=hand.getWorldPosition(V3()),e=low.getWorldPosition(V3()),o=up.getWorldPosition(V3()),apart=V3(Math.cos(h),0,-Math.sin(h)).multiplyScalar((i?-1:1)*.1*(1-act*.6)).add(V3(0,(i?-1:1)*K.side*act*.07,0)),goal=to.clone().add(apart).addScaledVector(V3(Math.sin(h),0,Math.cos(h)),-.1).lerp(n,1-w);
        // The shoulder goes along with the arm.
        const collar=up.parent;for(const v of [collar,...a])p.undo.push([v,v.quaternion.clone()]);const c=n.clone().sub(o).normalize(),aim=still.identity().slerp(new T.Quaternion().setFromUnitVectors(c,goal.clone().sub(o).normalize()),.3).clone(),world=collar.parent.getWorldQuaternion(new T.Quaternion());collar.quaternion.premultiply(world.clone().invert().multiply(aim).multiply(world));collar.updateMatrixWorld(true);const pole=e.sub(o);pole.addScaledVector(c,-pole.dot(c)).addScaledVector(V3(0,-1,0),.05);this.reach(l,goal,pole.normalize(),'hand')});
    }
  }
  // Under heel and ball of the foot, and the way it points, seen from the ankle.
  get sole(){
    if(this.soles)return this.soles;const m=this.squad.scene;m.updateMatrixWorld(true);
    return this.soles=['Left','Right'].map(s=>{const f=m.getObjectByName(s+'Foot'),t=m.getObjectByName(s+'ToeBase').getWorldPosition(V3()),a=f.getWorldPosition(V3()),q=f.getWorldQuaternion(new T.Quaternion()).invert(),ball=V3(t.x-a.x,.002-a.y,t.z-a.z),way=V3(ball.x,0,ball.z).normalize(),heel=way.clone().multiplyScalar(-.05).setY(.002-a.y);return {length:Math.hypot(ball.x,ball.z)+.05,ball:ball.applyQuaternion(q),heel:heel.applyQuaternion(q),way:way.applyQuaternion(q),rest:q.invert()}});
  }
  // How far each kick or touch of the captured moves is from this very ball; the leg makes up for it.
  fit(){
    for(const p of this.people)for(const v of [...p.t.strikes,...p.t.taps]){
      this.pose(p,v.at);p.root.updateMatrixWorld(true);const toe=p.legs[v.foot>0?1:0].toe.getWorldPosition(V3()),h=v.heading??p.now[0].heading;
      v.fix=v.ball.clone().add(V3(-Math.sin(h)*.165,0,-Math.cos(h)*.165)).setY(.1).sub(toe);const l=v.fix.length();v.off=l;if(l>.5)v.fix.multiplyScalar(.5/l);
    }
  }
  // Moves an ankle so that boot and ball do not share the same place. Says if it had to.
  around(goal,turn,i,k,b){
    const M=this.sole[i],way=M.way.clone().applyQuaternion(turn),up=V3(0,1,0).addScaledVector(way,-way.y).normalize(),heel=M.heel.clone().applyQuaternion(turn).multiplyScalar(k).addScaledVector(up,.04),tip=M.ball.clone().applyQuaternion(turn).multiplyScalar(k).addScaledVector(up,.035).addScaledVector(way,.055),d=tip.clone().sub(heel),c=b.clone().sub(goal),u=clamp(c.clone().sub(heel).dot(d)/d.lengthSq(),0,1),off=heel.addScaledVector(d,u).sub(c),l=off.length(),lack=.11+.04-l;
    if(lack<.002)return false;if(off.y<.09)off.setY(0);goal.addScaledVector(off.normalize(),lack);return true;
  }
  // The ankle has given way a little: what is left of the boot, or the shin, in the ball comes out of it.
  beside(p,time){
    const b=this.script.ball(time),k=p.root.scale.x;if(p.t===this.script.keeper||b.y>1||Math.hypot(b.x-p.root.position.x,b.z-p.root.position.z)>1.3)return;
    p.legs.forEach((l,i)=>{
      const Q=l.foot.getWorldQuaternion(new T.Quaternion()),was=l.foot.getWorldPosition(V3()),goal=was.clone();for(let n=0;n<3;n++)if(!this.around(goal,Q,i,k,b))break;
      const a=l.low.getWorldPosition(V3()),d=goal.clone().sub(a),u=clamp(b.clone().sub(a).dot(d)/d.lengthSq(),0,1),off=a.addScaledVector(d,u).sub(b).setY(0),y=a.y-b.y,lack=Math.sqrt(Math.max(0,.0185-y*y))-off.length();if(lack>0)goal.addScaledVector(off.normalize(),Math.min(.12,lack)*step(.15,.6,u)*(1-step(.85,1,u)));
      const move=goal.distanceTo(was);if(move<.0005)return;if(move>.16)goal.sub(was).setLength(.16).add(was);
      for(const o of [l.up,l.low,l.foot])p.undo.push([o,o.quaternion.clone()]);const h=l.up.getWorldPosition(V3());this.reach(l,goal,l.low.getWorldPosition(V3()).sub(h).normalize(),'hand');
    });
  }
  // Where a trick is planned to the last step: how much of it there is now, then hips, bend, lean, twist and arms, in his own sense.
  jig(p,time){
    const S=this.script,K=S.skill;if(!K?.near||p.t!==S.shooter)return null;const t=time-K.at,[a,b]=K.span??[-1.2,.5],w=step(a-.07,a+.07,t)*(1-step(b-.07,b+.07,t));if(w<=0)return null;
    const q=glide(K.body,t);return [w,q[0],q[1],q[2]*K.side,q[3],q[4]];
  }
  // One foot of it on the pitch: the ankle and how the boot lies.
  stepping(i,t,k){
    const way=this.script.skill.way;if(way){const u=clamp((t+1.45)/.01,0,way[i].length-1.001),j=Math.floor(u),[a,p]=way[i][j],[b,q]=way[i][j+1];return [a.clone().lerp(b,u-j),p.clone().slerp(q,u-j)]}
    const S=this.script,K=S.skill,q=glide((i===1)===(K.side>0)?K.near:K.far,t),M=this.sole[i],Q=new T.Quaternion().setFromAxisAngle(V3(0,1,0),Math.atan2(K.u[0],K.u[1])-K.side*q[3]).multiply(spin.setFromAxisAngle(V3(1,0,0),q[4])).multiply(M.rest),long=Math.hypot(M.ball.x,M.ball.y,M.ball.z)*k;
    // He turns and leaves the ground over the ball of the foot: that is the point the plan speaks of, as if the ankle were behind it.
    const ball=M.ball.clone().applyQuaternion(Q).multiplyScalar(k),at=S.spot(q[0]+long*.86,q[1],0);at.x-=ball.x;at.z-=ball.z;
    at.y=q[2]+.002-Math.min(M.heel.clone().applyQuaternion(Q).y*k,ball.y);return [at,Q];
  }
  // He goes over from the captured run to the planned steps, and back, when his feet are nearest to where they would be.
  splice(p){
    const S=this.script,K=S.skill,k=p.root.scale.x,best=(a,b)=>{let m=9e9,at=a;for(let t=a;t<=b;t+=.02){this.pose(p,K.at+t);p.root.updateMatrixWorld(true);let e=0;p.legs.forEach((l,i)=>{const d=l.foot.getWorldPosition(V3()).sub(this.stepping(i,t,k)[0]);e+=d.x*d.x+d.z*d.z+d.y*d.y*2});if(e<m){m=e;at=t}}return at};
    K.span=[-9,-9];
    // The ways of both feet, bent round the ball where they would touch it, kept within the reach of the leg, and rounded off again.
    const D=.01,hips=[[],[]];K.span=[-9,9];for(let j=0;j<=207;j++){const t=-1.45+j*D;this.pose(p,K.at+t);p.bones.hips.position.y=glide(K.body,t)[0];p.root.updateMatrixWorld(true);p.legs.forEach((l,i)=>hips[i].push(l.up.getWorldPosition(V3())))}K.span=[-9,-9];
    const ways=[0,1].map(i=>{const l=[],far=(p.legs[i].low.position.length()+p.legs[i].foot.position.length())*k*.975,near=(v,j)=>{const d=v[0].clone().sub(hips[i][j]),r=d.length();if(r>far)v[0].copy(hips[i][j]).addScaledVector(d,far/r)};for(let j=0;j<=207;j++)l.push(this.stepping(i,-1.45+j*.01,k));
      const still=l.map(([a],j)=>a.distanceTo(hips[i][j])<far*1.02&&(j<1||j>206||a.distanceTo(l[j-1][0])<.0012||a.distanceTo(l[j+1][0])<.0012)),balls=l.map((_,j)=>S.ball(K.at-1.45+j*.01));
      for(let n=0;n<18;n++){l.forEach((v,j)=>{if(!still[j]){near(v,j);for(let c=0;c<2;c++)this.around(v[0],v[1],i,k,balls[j])}});if(n>16)continue;const was=l.map(v=>v[0].clone());l.forEach((v,j)=>{if(!still[j]&&j&&j<207)v[0].copy(was[j]).multiplyScalar(2).add(was[j-1]).add(was[j+1]).multiplyScalar(.25)})}return l});K.way=ways;
    K.span=[best(-1.36,K.first0[0]-.07),best(.3,.55)];
  }
  // Puts the ankle at `goal`, the knee towards `pole`, the toes along `toe` (or at an angle to the shin).
  reach(l,goal,pole,toe,angle){
    const spin=(bone,q)=>{const w=bone.parent.getWorldQuaternion(new T.Quaternion());bone.quaternion.premultiply(w.clone().invert().multiply(q).multiply(w));bone.updateMatrixWorld(true)};
    const aim=(bone,tip,to)=>spin(bone,new T.Quaternion().setFromUnitVectors(tip.getWorldPosition(V3()).sub(bone.getWorldPosition(V3())).normalize(),to));
    const a=l.up.getWorldPosition(V3()),b=l.low.getWorldPosition(V3()),c=l.foot.getWorldPosition(V3()),A=a.distanceTo(b),B=b.distanceTo(c),line=goal.clone().sub(a),R=clamp(line.length(),Math.abs(A-B)+.02,(A+B)*.999);line.normalize();
    const x=(A*A+R*R-B*B)/(2*R),y=Math.sqrt(Math.max(0,A*A-x*x)),side=pole.clone().addScaledVector(line,-pole.dot(line)).normalize(),knee=a.clone().addScaledVector(line,x).addScaledVector(side,y),end=a.clone().addScaledVector(line,R);
    const facing=l.foot.getWorldQuaternion(new T.Quaternion());aim(l.up,l.low,knee.clone().sub(a).normalize());aim(l.low,l.foot,end.clone().sub(l.low.getWorldPosition(V3())).normalize());
    // A hand goes with its forearm; the wrist is never left behind.
    if(toe==='hand')return;
    if(toe){l.foot.quaternion.copy(l.foot.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(facing));l.foot.updateMatrixWorld(true)}
    else{const d=end.clone().sub(knee).normalize(),n=side.clone().addScaledVector(d,-side.dot(d)).normalize();toe=d.multiplyScalar(Math.cos(angle)).addScaledVector(n,Math.sin(angle))}
    aim(l.foot,l.toe,toe.clone().normalize());
  }
  // Every step of the film is worked out beforehand. A foot comes down on the heel, lies flat and leaves
  // over the ball of the foot, and that point does not move on the grass while it carries him. What the
  // captured step is off by is made up in the air, between one print and the next.
  tread(p){
    const S=this.script,L=this.moves,D=1/40,n=Math.ceil((S.arrive+(S.kind==='goal'?6.4:4.7)-S.begin)/D),k=p.root.scale.x,M=this.sole,track=p.t.track;p.steps={D,n,legs:[],drop:new Float32Array(n+1)};this.legsOnly=true;
    const own=p.t.deeds.filter(d=>d.ground).map(d=>[S.begin+d.at*.05-.02,S.begin+d.at*.05+d.ground]).concat(p.t===S.keeper&&S.save.star?[[S.save.start+.05,S.save.start+1.15]]:[]),rec=[[],[]],lift=new Float32Array(n+1).fill(9),K=S.save,limb=p.legs.map(l=>l.low.position.length()+l.foot.position.length());
    for(let j=0;j<=n;j++){
      const time=S.begin+j*D;this.pose(p,time);const u=clamp(Math.floor((time-S.begin)/.05),0,track.length-1),q=track[u],f=Math.floor(L.within(q.frame,q)),down=own.some(([a,z])=>time>a&&time<z),s=(time-K.start)*K.rate,diving=p.t===S.keeper&&!K.wide&&s>0&&p.act>.02;
      p.legs.forEach((l,i)=>{
        l.toe.updateWorldMatrix(true,false);const N=l.foot.getWorldPosition(V3()),Q=l.foot.getWorldQuaternion(new T.Quaternion()),way=M[i].way.clone().applyQuaternion(Q),heel=M[i].heel.clone().multiplyScalar(k).applyQuaternion(Q).add(N),ball=M[i].ball.clone().multiplyScalar(k).applyQuaternion(Q).add(N),yaw=Math.atan2(way.x,way.z);
        // The keeper pushes off with the foot on the side he goes to; the other one leaves the ground first.
        const lead=i===(K.side<0?1:0),stands=down?false:diving&&!K.near&&!K.star?!(K.high&&s+K.skip>L.flight[0]-.02&&s+K.skip<L.flight[2])&&L.stands(Math.floor(K.from+Math.min(s+K.skip,L.moves[K.clip][1]/L.fps-.04)*L.fps),i,K.side<0):p.t===S.keeper&&(p.set||p.hop)?!p.hop:L.stands(f,i,q.mirror);
        rec[i].push({N,Q,yaw,heel,ball,pitch:way.y,hip:l.up.getWorldPosition(V3()),stands,speed:p.now[0].speed,flat:way.y>0?heel.clone().add(V3(Math.sin(yaw),0,Math.cos(yaw)).multiplyScalar(M[i].length*k)):ball});
      });
    }
    this.legsOnly=false;
    rec.forEach((R,i)=>{
      const off=new Float32Array((n+1)*4),prints=[];let a=0;
      const far=(x,y)=>Math.hypot(x.flat.x-y.flat.x,x.flat.z-y.flat.z)>(i?.32:.24)+Math.min(.3,x.speed*.06)||Math.abs(wrap(x.yaw-y.yaw))>(i?.75:.55);
      while(a<=n){
        if(!R[a].stands){a++;continue}
        let b=a;while(b<n&&R[b+1].stands&&!far(R[b+1],R[a]))b++;
        const again=b<n&&R[b+1].stands;if(b-a>1)prints.push({a,b,again});
        // He has turned or drifted off his print: he picks the foot up and puts it down anew.
        a=b+(again?9:1);
      }
      for(const v of prints){
        const w=Math.floor((v.b-v.a)/4),A=V3();let c=0;for(let j=v.a+w;j<=v.b-w;j++){A.add(R[j].flat);c++}A.multiplyScalar(1/c).setY(0);const yaw=R[(v.a+v.b)>>1].yaw;
        for(let j=v.a;j<=v.b;j++){
          const r=R[j],dy=wrap(yaw-r.yaw),q=spin.setFromAxisAngle(V3(0,1,0),dy).multiply(r.Q),up=r.pitch>0,g=up?A.clone().sub(V3(Math.sin(yaw),0,Math.cos(yaw)).multiplyScalar(M[i].length*k)):A.clone();
          g.sub((up?M[i].heel:M[i].ball).clone().multiplyScalar(k).applyQuaternion(q));off.set([g.x-r.N.x,g.y-r.N.y,g.z-r.N.z,dy],j*4);
        }
      }
      // Between the prints.
      for(let e=0;e<=prints.length;e++){
        const p0=prints[e-1],p1=prints[e],from=p0?p0.b:-1,to=p1?p1.a:n+1,gap=to-from,long=gap>30||!p0||!p1;
        for(let j=Math.max(0,from+1);j<Math.min(n+1,to);j++){
          const u=(j-from)/gap,x=p0?long?1-step(0,10,j-from):1-step(0,1,u):0,y=p1?long?step(-10,0,j-to):step(0,1,u):0;
          for(let c=0;c<4;c++)off[j*4+c]=(p0?off[p0.b*4+c]*x:0)+(p1?off[p1.a*4+c]*y:0);
          if(p0?.again&&!long)off[j*4+1]+=Math.sin(u*Math.PI)*.07;
          const low=Math.min(R[j].heel.y,R[j].ball.y)+off[j*4+1],clear=long?0:Math.sin(u*Math.PI)*.045;if(low<clear)off[j*4+1]+=clear-low;
        }
      }
      // A leg has weight: off the grass and back it takes its time, the foot is never at full speed from one moment to the next.
      const held=new Uint8Array(n+1);for(const v of prints)held.fill(1,v.a,v.b+1);for(const v of p.t.strikes)held.fill(1,clamp(Math.floor((v.at-.12-S.begin)/D),0,n),clamp(Math.ceil((v.at+.12-S.begin)/D),0,n)+1);
      const most1=300*D*D,way=R.map((r,j)=>V3(r.N.x+off[j*4],r.N.y+off[j*4+1],r.N.z+off[j*4+2])),low1=way.map(v=>Math.min(v.y,.13));
      for(let e=0;e<40;e++)for(let j=1;j<n;j++){if(held[j])continue;const v=way[j-1].clone().add(way[j+1]).addScaledVector(way[j],-2),l=v.length();if(l>most1){way[j].addScaledVector(v,.45*(1-most1/l));way[j].y=Math.max(way[j].y,low1[j])}}
      way.forEach((v,j)=>{if(!held[j])off.set([v.x-R[j].N.x,v.y-R[j].N.y,v.z-R[j].N.z],j*4)});
      p.steps.legs.push(off);p.steps.prints=(p.steps.prints??[]).concat(prints);
      // How free the foot is to go to a ball: not at all while it stands.
      const free=new Float32Array(n+1).fill(1);for(const v of prints)for(let j=Math.max(0,v.a-4);j<=Math.min(n,v.b+4);j++)free[j]=Math.min(free[j],j<v.a?(v.a-j)/4:j>v.b?(j-v.b)/4:0);(p.steps.free??=[]).push(free);
      // Where a print is out of a straight leg's reach the hips come down to it.
      // Where it is nearer than the leg was long, he stands as tall as he was captured: no knee bends for a height.
      const most=limb[i]*k*.9985;for(const v of prints)for(let j=v.a;j<=v.b;j++){const r=R[j],x=r.N.x+off[j*4]-r.hip.x,y=r.hip.y-r.N.y-off[j*4+1],z=r.N.z+off[j*4+2]-r.hip.z,h=x*x+z*z,own=r.N.distanceTo(r.hip);lift[j]=Math.min(lift[j],clamp(Math.sqrt(Math.max(0,Math.min(own,most)**2-h))-y,-.02,.05));if(h+y*y>most*most)p.steps.drop[j]=Math.max(p.steps.drop[j],clamp(y-Math.sqrt(Math.max(0,most*most-h)),0,.13))}
    });
    p.steps.drop.forEach((v,j)=>{if(v<=0&&lift[j]<9)p.steps.drop[j]=-Math.max(0,lift[j])});
    const d=p.steps.drop,wide=d.map((_,j)=>Math.max(...d.subarray(Math.max(0,j-2),j+3)));p.steps.drop=wide.map((_,j)=>{let v=0,sum=0;for(let c=-5;c<=5;c++){const w=Math.exp(-c*c/8);v+=wide[clamp(j+c,0,n)]*w;sum+=w}return v/sum});
  }
  // The legs as worked out: hips, ankles and the bend of the toes.
  plant(p,time){
    const S=this.script,P=p.steps,u=clamp((time-S.begin)/P.D,0,P.n-.001),j=Math.floor(u),f=u-j,k=p.root.scale.x,hit=p.t.strikes.find(v=>Math.abs(v.at-time)<.2)??p.t.taps.find(v=>Math.abs(v.at-time)<.2);
    p.root.updateMatrixWorld(true);const was=p.legs.map(l=>[l.foot.getWorldPosition(V3()),l.foot.getWorldQuaternion(new T.Quaternion())]);
    // Ready to go any moment: knees bent, weight low, more so round the ball. Every landing gives at the knees.
    const q=p.now[0],own=p.t.deeds.some(d=>time>S.begin+d.at*.05-.15&&time<S.begin+d.end*.05+.15)||p.act>.05||p.t.strikes.some(v=>Math.abs(v.at-time)<.6)||S.header&&(p.t===S.shooter||p.t.contest)&&Math.abs(time-S.release)<1;p.tense=(p.tense??0)+((own?0:this.nerve(p,time,S.ball(time)))-(p.tense??0))*.2;
    p.bones.hips.position.y-=lerp(P.drop[j],P.drop[j+1],f)/k+(own?0:.05*p.tense*(1-.55*step(5,8,q.speed)));const jig=this.jig(p,time);if(jig)p.bones.hips.position.y=lerp(p.bones.hips.position.y,jig[1],jig[0]);p.root.updateMatrixWorld(true);
    p.legs.forEach((l,i)=>{
      const o=P.legs[i],at=c=>lerp(o[j*4+c],o[j*4+4+c],f),[n,face]=was[i],goal=n.clone(),move=V3(at(0),at(1),at(2));let dy=o[j*4+3]+wrap(o[j*4+7]-o[j*4+3])*f;
      // The kicking leg goes through the ball where the ball is.
      if(hit&&(hit.foot>0)===(i===1)&&hit.fix){const free=P.free[i],then=free[clamp(Math.round((hit.at-S.begin)/P.D),0,P.n)],w=(1-step(.02,.2,Math.abs(hit.at-time)))*(then<.4?1:lerp(free[j],free[j+1],f));move.lerp(hit.fix,w);dy*=1-w}
      goal.add(move);
      // The blocking leg is thrown at the line of the shot, a hand's breadth late.
      if(p.t.blocks===i){const w=step(S.release-.16,S.release+.05,time)*(1-step(S.release+.14,S.release+.42,time));goal.lerp(p.t.stop,w)}
      // A trick: the foot goes over the ball, or stays on it, wherever the ball is.
      const own=p.t.steps?.find(v=>v.foot===i&&time>v.from-.09&&time<v.to+.1);if(own){const w=step(own.from-.09,own.from+.02,time)*(1-step(own.to-.02,own.to+.1,time));goal.lerp(own.at(clamp(time,own.from,own.to)),w);dy*=1-w}
      if(jig){const [at,face1]=this.stepping(i,clamp(time-S.skill.at,-1.45,.62),k);goal.lerp(at,jig[0]);dy*=1-jig[0];face.slerp(face1,jig[0])}
      // Nobody's boot goes through the ball: it is set down beside it, or goes round it.
      if(p.t!==S.keeper){const b=S.ball(time);if(b.y<.5&&b.distanceTo(goal)<.55){const turn=spin.setFromAxisAngle(V3(0,1,0),dy).multiply(face).clone();for(let n=0;n<3;n++)if(!this.around(goal,turn,i,k,b))break}}
      // Nothing to put right: he moves exactly as captured.
      if(goal.distanceTo(l.foot.getWorldPosition(V3()))<.002&&Math.abs(dy)<.002&&!jig)return;
      for(const b of [l.up,l.low,l.foot,l.toe])p.undo.push([b,b.quaternion.clone()]);
      const a=l.up.getWorldPosition(V3()),pole=l.low.getWorldPosition(V3()).sub(a),d=l.foot.getWorldPosition(V3()).sub(a).normalize(),turn=spin.setFromAxisAngle(V3(0,1,0),dy).multiply(face).clone(),way=this.sole[i].way.clone().applyQuaternion(turn);
      // Knees bend the way the toes point.
      pole.addScaledVector(d,-pole.dot(d)).addScaledVector(way.clone().setY(0),.12*step(.25,.6,goal.distanceTo(a)/(l.low.position.length()+l.foot.position.length())/k));this.reach(l,goal,pole.normalize(),'hand');
      l.foot.quaternion.copy(l.foot.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(turn));l.foot.updateMatrixWorld(true);
      // Heel up, toes flat: they bend where the foot does.
      const ball=l.toe.getWorldPosition(V3()).y-.02*k,dip=Math.asin(clamp(-way.y,-1,1)),free=Math.asin(clamp(ball/.09,0,1)),bend=Math.min(1,dip-free);
      if(bend>.02){const axis=V3(0,1,0).cross(way).normalize(),w=l.toe.parent.getWorldQuaternion(new T.Quaternion());l.toe.quaternion.premultiply(w.clone().invert().multiply(new T.Quaternion().setFromAxisAngle(axis,-bend)).multiply(w));l.toe.updateMatrixWorld(true)}
    });
  }
  // What an ankle can do, seen from the shin: 25 degrees up, 45 down, 20 to either side, 18 over the edge; toes bend up to 45.
  // Where the ground asks for more the foot gives way as a real one does: the heel comes off the grass, or the knee turns out.
  ankles(p){
    const k=p.root.scale.x,side=V3(1,0,0),log=q=>{const s=q.w<0?-1:1,l=Math.hypot(q.x,q.y,q.z);if(l<1e-6)return V3();return V3(q.x,q.y,q.z).multiplyScalar(s*2*Math.atan2(l,q.w*s)/l)};
    // The last tenth before the end of the range is met softly.
    const hold=(v,lo,hi)=>v>hi*.8?hi*.8+hi*.2*Math.tanh((v-hi*.8)/(hi*.2)):v<lo*.8?lo*.8+lo*.2*Math.tanh((v-lo*.8)/(lo*.2)):v;
    p.legs.forEach((l,i)=>{
      const rest=this.ankle[i],sole=this.sole[i];l.foot.updateMatrixWorld(true);
      const point=v=>v.clone().multiplyScalar(k).applyQuaternion(l.foot.getWorldQuaternion(new T.Quaternion())).add(l.foot.getWorldPosition(V3()));let kept=false,ball,heel,on=0,pivot;
      for(let n=0;n<3;n++){
        // How far the foot is turned out of its resting place on the shin: up and down, in and out, over the edge.
        const v=log(l.foot.quaternion.clone().multiply(rest.foot.clone().invert())),a=v.dot(rest.side),b=v.dot(rest.shin),c=v.dot(rest.way),A=hold(a,-UP,DOWN),B=hold(b,-TURN,TURN),C=hold(c,-EDGE,EDGE),off=Math.abs(A-a)+Math.abs(B-b)+Math.abs(C-c);if(off<.012)break;
        if(!kept){kept=true;for(const b of [l.up,l.low,l.foot,l.toe])p.undo.push([b,b.quaternion.clone()]);ball=point(sole.ball);heel=point(sole.heel);pivot=a<A||ball.y<heel.y?sole.ball:sole.heel;const g=pivot===sole.ball?ball:heel;on=1-step(.03,.12,g.y)}
        l.foot.quaternion.copy(new T.Quaternion().setFromAxisAngle(V3().addScaledVector(rest.side,A).addScaledVector(rest.shin,B).addScaledVector(rest.way,C).normalize(),Math.hypot(A,B,C))).multiply(rest.foot);l.foot.updateMatrixWorld(true);
        if(on<.02)break;
        // The point he stands on stays where it is: the ankle moves, the shin follows, and the knee goes with the foot.
        const world=l.foot.getWorldQuaternion(new T.Quaternion()),to=pivot===sole.ball?ball:heel,move=to.clone().sub(point(pivot)).multiplyScalar(on),hip=l.up.getWorldPosition(V3()),goal=l.foot.getWorldPosition(V3()).add(move),line=goal.clone().sub(hip).normalize(),pole=l.low.getWorldPosition(V3()).sub(hip);
        pole.addScaledVector(line,-pole.dot(line)).applyAxisAngle(l.foot.getWorldPosition(V3()).sub(l.low.getWorldPosition(V3())).normalize(),clamp(b-B,-.35,.35)*on);this.reach(l,goal,pole.normalize(),'hand');
        l.foot.quaternion.copy(l.foot.parent.getWorldQuaternion(new T.Quaternion()).invert().multiply(world));l.foot.updateMatrixWorld(true);
      }
      if(kept){const v=log(l.foot.quaternion.clone().multiply(rest.foot.clone().invert())),e=V3().addScaledVector(rest.side,hold(v.dot(rest.side),-UP,DOWN)).addScaledVector(rest.shin,hold(v.dot(rest.shin),-TURN,TURN)).addScaledVector(rest.way,hold(v.dot(rest.way),-EDGE,EDGE)),n=e.length();l.foot.quaternion.setFromAxisAngle(n>1e-6?e.divideScalar(n):side,n).multiply(rest.foot);l.foot.updateMatrixWorld(true)}
      // Toes only hinge, and only so far.
      const t=log(l.toe.quaternion.clone().multiply(rest.toe.clone().invert())),bend=t.dot(rest.hinge),b=hold(bend,-CURL,.2);if(t.addScaledVector(rest.hinge,-bend).length()>.01||Math.abs(b-bend)>.01){p.undo.push([l.toe,l.toe.quaternion.clone()]);l.toe.quaternion.setFromAxisAngle(rest.hinge,b).multiply(rest.toe);l.toe.updateMatrixWorld(true)}
    });
  }
  // The foot at rest on its shin, with the axes it moves about, all as the shin sees them (the toes' hinge as the foot does).
  get ankle(){
    if(this.ankled)return this.ankled;const m=this.squad.scene;m.updateMatrixWorld(true);
    return this.ankled=['Left','Right'].map(s=>{const g=n=>m.getObjectByName(s+n),low=g('Leg'),foot=g('Foot'),toe=g('ToeBase'),q=o=>o.getWorldQuaternion(new T.Quaternion()).invert(),a=foot.getWorldPosition(V3()),shin=a.clone().sub(low.getWorldPosition(V3())).normalize(),way=toe.getWorldPosition(V3()).sub(a).setY(0).normalize(),side=V3(0,1,0).cross(way).normalize(),L=q(low);
      return {foot:foot.quaternion.clone(),toe:toe.quaternion.clone(),shin:shin.applyQuaternion(L),way:way.clone().applyQuaternion(L),side:side.clone().applyQuaternion(L),hinge:side.applyQuaternion(q(foot))}});
  }
  // On his knees: kneecap, shin and instep lie on the grass from the moment he is down, however he sways above them.
  kneel(p,time){
    const S=this.script,d=p.t.joy&&p.t.deeds.find(v=>v.ground===9);if(!d)return;const land=S.begin+d.at*.05+KNEEL,w=step(land-.12,land,time);if(w<=0)return;
    const k=p.root.scale.x,y=p.legs.map(l=>l.low.getWorldPosition(V3()).y),rest=.078*k,sit=p.bones.hips.getWorldPosition(V3()).y,low=(y[0]+y[1])/2-rest;p.bones.hips.position.y-=Math.min(low,Math.max(0,sit-.37*k))*w/k;p.root.updateMatrixWorld(true);
    const spin=(bone,tip,to)=>{const o=bone.getWorldPosition(V3()),v=tip.getWorldPosition(V3()).sub(o).normalize(),q=new T.Quaternion().slerp(new T.Quaternion().setFromUnitVectors(v,to.normalize()),w),r=bone.parent.getWorldQuaternion(new T.Quaternion());bone.quaternion.premultiply(r.clone().invert().multiply(q).multiply(r));bone.updateMatrixWorld(true)};
    const level=(bone,tip,high)=>{const o=bone.getWorldPosition(V3()),v=tip.getWorldPosition(V3()).sub(o),l=v.length(),up=clamp((high-o.y)/l,-.98,.98),r=Math.hypot(v.x,v.z)||1,f=Math.sqrt(1-up*up);return V3(v.x/r*f,up,v.z/r*f)};
    for(const l of p.legs){
      spin(l.up,l.low,level(l.up,l.low,rest));spin(l.low,l.foot,level(l.low,l.foot,.088*k));
      const back=l.foot.getWorldPosition(V3()).sub(l.low.getWorldPosition(V3())).setY(0).normalize();spin(l.foot,l.toe,back.setY(-.16));
    }
    const under=Math.max(0,...p.legs.flatMap(l=>[.072-l.low.getWorldPosition(V3()).y,.075-l.foot.getWorldPosition(V3()).y,.04-l.toe.getWorldPosition(V3()).y]));if(under>0){p.bones.hips.position.y+=under/k;p.root.updateMatrixWorld(true)}
  }
  // Boots, knees, hands and bodies on the grass, those nearest to the picture first.
  weigh(S,time,L){
    const spots=[],put=(x,y,z,r,top)=>{if(y<top)spots.push([x,z,r,(1-step(top*.45,top,y))*(r>.2?.75:1),Math.hypot(x-L.x,z-L.z)])};
    for(const p of this.people){if(!p.root.visible||Math.hypot(p.root.position.x-L.x,p.root.position.z-L.z)>14)continue;const v=V3(),w=V3(),low=p.bones.hips.getWorldPosition(v).y<.6;if(low)put(v.x,v.y,v.z,.34,.42);
      for(const l of p.legs){l.foot.getWorldPosition(v);l.toe.getWorldPosition(w);put(lerp(v.x,w.x,.05),v.y-.08,lerp(v.z,w.z,.05),.085,.09);put(w.x,w.y,w.z,.085,.1);if(low){l.low.getWorldPosition(v);put(v.x,v.y,v.z,.15,.2)}}
      if(low)for(const h of p.bones.hands){h.getWorldPosition(v);put(v.x,v.y,v.z,.11,.14)}
      if(low){p.body.spine.at(-1).getWorldPosition(v);put(v.x,v.y,v.z,.36,.45)}}
    const b=this.ball.position;put(b.x,b.y-.1,b.z,.09,.08);spots.sort((a,b)=>a[4]-b[4]);
    this.tread0.press.value.forEach((v,i)=>{const s=spots[i];s?v.set(...s.slice(0,4)):v.set(0,0,.1,0)});
    // A furrow from where he went down to where he is now.
    this.tread0.furrow.value.forEach((v,i)=>{const f=this.slides[i];if(!f||time<f.from){v.set(0,0,0,0);return}const a=S.at(f.t,f.from),z=S.at(f.t,Math.min(time,f.to));v.set(a.x,a.z,z.x,z.z)});
  }
  // Moments that tear up the turf: the strike, hard steps at speed, a slide, knees and bodies coming down.
  tears(){
    const S=this.script,out=[];this.slides=[];
    const add=(t,x,z,vx,vz,n,up,wide=.5)=>out.push({t,x,z,vx,vz,n,up,wide});
    if(!S.header&&!S.tackle){const l=S.start.distanceTo(S.end)||1;add(S.release-.02,S.start.x,S.start.z,(S.end.x-S.start.x)/l*2.6,(S.end.z-S.start.z)/l*2.6,60,2,.8)}
    for(const p of this.people){const t=p.t;
      const fall=t.deeds.find(d=>d.ground);if(fall&&(t===S.winner||fall.ground===9)){const from=S.begin+fall.at*.05+(S.down?KNEEL:.2),to=from+(S.down?1.3:.8);this.slides.push({t,from,to});for(let u=from;u<to;u+=.05){const a=S.at(t,u);if(a.speed<.8)break;add(u,a.x,a.z,a.vx*.75,a.vz*.75,13,.5+a.speed*.22,.5)}}
      if(t===S.keeper&&S.save&&!S.save.wide){const at=S.save.start+.62/S.save.rate,a=S.at(t,at);add(at,a.x,a.z,0,S.save.side*1.4,30,1.1,.9)}
      for(const v of p.steps.prints){const at=S.begin+v.b*p.steps.D,a=S.at(t,at);if(a.speed<4.2)continue;const f=p.steps.legs,g=V3(a.x,0,a.z);add(at,g.x,g.z,-a.vx*.12,-a.vz*.12,Math.round(3+(a.speed-4)*1.6),.7+a.speed*.09,.35)}
    }
    this.torn=out.sort((a,b)=>a.t-b.t);
  }
  // Every blade has its own moment, way and speed, so any time of the film can be drawn on its own.
  dust(S,time){
    const o=this.speck??=new T.Object3D(),N=this.bits.count;let i=0;
    for(const [k,e] of this.torn.entries()){const t=time-e.t;if(t<0||t>1.1)continue;
      for(let c=0;c<e.n&&i<N;c++){const r=q=>noise(c*7+q,k*3.1+e.t),late=r(1)*.03,u=t-late;if(u<0)continue;const slow=(1-Math.exp(-u*2.4))/2.4,pace=.4+r(2)*1.1,y=.02+e.up*(.4+r(3)*1.1)*slow-3.4*u*u;if(y<0)continue;
        o.position.set(e.x+e.vx*pace*slow+(r(4)-.5)*(e.wide*.5+e.wide*2.4*slow),y,e.z+e.vz*pace*slow+(r(5)-.5)*(e.wide*.5+e.wide*2.4*slow));o.rotation.set(u*9*(.4+r(6)),r(7)*6+u*5,u*7*r(8));o.scale.setScalar(.45+r(9)*.85);o.updateMatrix();this.bits.setMatrixAt(i++,o.matrix)}}
    o.position.set(0,-1,0);o.updateMatrix();for(;i<N;i++)this.bits.setMatrixAt(i,o.matrix);
    this.bits.instanceMatrix.needsUpdate=true;
  }
  // Where along the line the low camera sees boot and ball: nobody else stands in between.
  clear(S){
    if(S.stand!==undefined)return S.stand;let best=1e9;const pz=Math.max(-4.6,S.start.z-9.2),mine=new Set([S.shooter,S.winner]);
    for(const o of [-3.4,-1.5,-5.2,.4,-7,2.2,4]){let bad=Math.abs(o+3.4)*.06;for(const [dt,who] of [[-.95,S.winner],[-.7,S.winner],[-.45,S.winner],[-.8,S.shooter],[-.5],[-.25],[-.1],[0],[.1],[.3]]){const time=S.release+dt,m=who&&S.at(who,time),tx=m?m.x:S.start.x,tz=m?m.z:S.start.z,px=tx+o,l=Math.hypot(tx-px,tz-pz);for(const t of S.tracks){if(mine.has(t))continue;const a=S.at(t,time),u=((a.x-px)*(tx-px)+(a.z-pz)*(tz-pz))/l;if(u<l-.1&&u>0)bad+=Math.max(0,1.1-Math.abs((a.x-px)*(tz-pz)-(a.z-pz)*(tx-px))/l)}}if(bad<best){best=bad;S.stand=o}}
    return S.stand;
  }
  shot(f,time){
    const S=this.script,c=S.cut(f),k=(f-c.at)/c.length,b=S.ball(time),side=S.start.z<34?1:-1;let P,L,fov;
    if(c.name==='move'){
      // The main camera stands in the middle of the main stand and only turns and zooms.
      const i=clamp((time-S.lensFrom)/.04,0,S.lens.length-1.001),q=S.lens[Math.floor(i)],r=S.lens[Math.floor(i)+1],g=i%1;
      P=V3(68,14.5,-21.5);L=V3(lerp(q[0],r[0],g),.9,lerp(q[1],r[1],g));fov=2*Math.atan(lerp(q[2],r[2],g)*(S.skill?.72:1)/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI;
    }else if(c.name==='side'&&S.tackle){
      // Down on the grass beside the challenge.
const w=S.tackle.way,me=S.at(S.winner,time),he=S.at(S.shooter,time),q=ease(k),on=step(S.release-.75,S.release-.1,time);P=V3(S.start.x+this.clear(S)+q*1.1,.62,Math.max(-4.6,S.start.z-9.4));
      // Both men are in the picture as they close on each other; it tightens as they meet.
      const mx=(me.x+he.x)/2,mz=(me.z+he.z)/2,far=P.distanceTo(V3(mx,.7,mz)),apart=Math.abs(Math.atan2(me.x-P.x,me.z-P.z)-Math.atan2(he.x-P.x,he.z-P.z))*far;L=V3(lerp(mx,lerp(me.x+w[0]*.8,b.x,.45),on),.98,lerp(mz,lerp(me.z+w[1]*.8,b.z,.45),on));
      fov=clamp(2*Math.atan(lerp(clamp(apart+2.2,4.8,11),4.4,on)/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI,8,60);
    }else if(c.name==='side'&&S.skill){
      // At grass height beside the two of them, going with the ball.
      const me=S.at(S.shooter,time),he=S.at(S.skill.him,time),on=step(S.skill.at-.7,S.skill.at-.2,time)*(1-step(S.skill.at+.5,S.skill.at+1,time));P=V3(S.start.x+.6+k*1.4,.72,Math.max(-4.6,S.start.z-8.2));L=V3(lerp(me.x,lerp(me.x,he.x,.4),on),lerp(1,Math.max(1,b.y*.5+.7),on),lerp(me.z,lerp(me.z,he.z,.4),on));fov=clamp(2*Math.atan(lerp(5.4,4.3,on)*(1+Math.max(0,b.y-1.2)*.16)/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI,8,50);
    }else if(c.name==='side'){
      // Low in the grass, on the main stand's side like the live picture: it holds the striker, then goes with the ball.
      const q=step(S.release-.02,S.arrive,time),me=S.at(S.shooter,time),on=S.header?1.45:1.02;P=V3(S.start.x+this.clear(S)+k*.9,S.header?1.15:.58,Math.max(-4.6,S.start.z-9.2));L=V3(lerp(lerp(me.x,S.start.x,.5)+.3,Math.min(103,b.x),q),lerp(on,1.1,q),lerp(lerp(me.z,S.start.z,.5),b.z,q));const wide=lerp(S.header?6:lerp(5.8,4.6,step(S.release-.7,S.release,time)),11,q);fov=clamp(2*Math.atan(wide/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI,4,46);
    }else if(c.name==='back'){
      // Behind the taker: wall, goal and the bend of the ball in one picture.
      const x=105-S.start.x,z=34-S.start.z,l=Math.hypot(x,z),g=Math.sign(S.start.z-34)||1,q=step(S.release,S.arrive,time);P=V3(S.start.x-x/l*9-z/l*g*1.6,1.9,S.start.z-z/l*9+x/l*g*1.6);L=V3(lerp(S.start.x+x/l*6,103,q*.7),lerp(1.2,1.5,q),lerp(S.start.z+z/l*6,34,q*.7));fov=lerp(33,24,q);
    }else if(c.name==='track'){
      // Above and behind the passer: the gap, the run and the finish.
      const o=S.moves.at(-2),w=S.run,q=step(o.release,S.release,time),me=S.at(S.shooter,time);P=V3(lerp(o.from[0]-w[0]*11,S.start.x-w[0]*16,q),lerp(7.5,6,q),lerp(o.from[1]-w[1]*11,S.start.z-w[1]*16,q));L=V3(lerp((b.x+me.x)/2+2,lerp(S.start.x,104,.5),step(S.release-.4,S.arrive,time)),.9,lerp((b.z+me.z)/2,lerp(S.start.z,34,.5),step(S.release-.4,S.arrive,time)));fov=lerp(34,28,q);
    }else if(c.name==='goal'){
      // Just behind the net: the ball coming at the lens.
      const o=Math.sign(S.end.z-34)||1,q=ease(k);P=V3(110.7,2.5,34-o*3.4);L=V3(lerp(98.5,102.6,q),1.15,lerp(lerp(S.start.z,34,.4),lerp(34,S.end.z,.6),q));fov=lerp(48,40,q);
    }else{
      const at=S.at(S.shooter,time),lead=clamp(at.speed,0,4)*.18;const low=S.down?step(S.arrive+1.8,S.arrive+2.5,time):0;P=V3(clamp(at.x-7,60,96),lerp(1.7,.8,low),Math.min(-5,at.z-17));L=V3(at.x+Math.sin(at.heading)*lead,lerp(1.02,.86,low),at.z+Math.cos(at.heading)*lead);fov=clamp(2*Math.atan(lerp(5.4,3.7,low)/this.camera.aspect/2/P.distanceTo(L))*180/Math.PI,3.2,16);
    }
    // Hand-held: a breath of movement.
    const m=c.name==='move'?0:.006;P.x+=Math.sin(f*1.7)*m;P.y+=Math.sin(f*2.3+1)*m;P.z+=Math.sin(f*1.3+2)*m;
    this.camera.position.copy(P);this.camera.fov=fov;this.camera.near=c.name==='move'?6:.5;this.camera.updateProjectionMatrix();this.camera.lookAt(L);return {c,L};
  }
  // Faces, breath and cloth.
  alive(p,time){
    const S=this.script,q=p.now[0],u=time-S.arrive,n=p.t.number,mine=p.t.side===S.attack,goal=S.kind==='goal',near=this.nerve(p,time,S.ball(time));
    const joy=goal&&mine&&!p.t.keeper?step(.1,.5,u):0,shout=joy*(p.t===S.shooter?.72+.28*Math.sin(u*3.1):.45+.35*Math.sin(u*2.6+n)),hit=p.t.strikes.reduce((m,v)=>Math.max(m,Math.exp(-(((time-v.at)/.22)**2))),0),clash=S.tackle&&(p.t===S.winner||p.t===S.shooter)?Math.exp(-(((time-S.release)/.5)**2)):0,dive=p.t===S.keeper?p.act*(1-step(S.arrive+.4,S.arrive+1,time)):0;
    const blow=.5+.5*Math.sin(time*(5.5+q.speed*.35)+n),beat=(time*.37+n*.31)%1,wink=Math.max(0,1-Math.abs(beat-.5)/.022),effort=clamp(Math.max(hit,clash,dive,.18+.4*near*step(2,7,q.speed))*(1-joy),0,1);
    for(const m of p.looks){m[0]=shout+(1-joy)*(.05+.13*blow*step(2.5,7,q.speed));m[1]=effort;m[2]=wink*(1-Math.max(hit,joy*.5));m[3]=joy*(1-shout*.8)*.8}
    for(const c of p.cloth){if(c.twist)c.twist.value=time*(.5+q.speed*.22)+n;if(c.glow)c.glow.value=1}
    // The chest goes with his breath.
    const b=p.body.spine.at(-1),s=1+.012*blow;b.scale.set(s,1,s);
  }
  render(f){
    const S=this.script,time=S.time(f);this.flutter.beat.value=time;for(const p of this.people){this.pose(p,time);this.balance(p,...p.now,time,this.sight(p,time));this.plant(p,time);this.ankles(p,time);this.beside(p,time);this.kneel(p,time);this.alive(p,time)}
    this.scene.updateMatrixWorld();for(const p of this.people)this.swing(p,time);
    const spot=new T.Object3D();let used=0;for(const p of this.people)for(const a of [.7,2.6,4.5]){if(used>=66)break;spot.position.set(p.root.position.x,0,p.root.position.z);spot.rotation.y=a;spot.updateMatrix();this.shade.setMatrixAt(used++,spot.matrix)}
    this.shade.count=used;this.shade.instanceMatrix.needsUpdate=true;
    this.scene.updateMatrixWorld();const {c,L}=this.shot(f,time),cam=this.camera.position;
    // Nobody blocks the lens.
    for(const p of this.people){const main=p.t===S.shooter||p.t===S.keeper,d=Math.hypot(p.root.position.x-cam.x,p.root.position.z-cam.z);p.root.visible=main?d>.7:d>3}
    if(c.name==='joy'){const o=this.people.find(q=>q.t===S.shooter).root.position,ax=o.x-cam.x,az=o.z-cam.z,l=Math.hypot(ax,az);
      // Only the scorer between the lens and his celebration.
      for(const p of this.people){if(p.t===S.shooter)continue;if(p.t.side!==S.attack){p.root.visible=false;continue}const bx=p.root.position.x-cam.x,bz=p.root.position.z-cam.z,u=(bx*ax+bz*az)/l;if(u<l-.7&&Math.abs(bx*az-bz*ax)/l<.8)p.root.visible=false}}
    const b=S.ball(time);
    if(S.caught&&time>S.release){
      // A shot straight at him stays in his gloves.
      const keeper=this.people.find(p=>p.t===S.keeper),hold=keeper.bones.hands.reduce((v,h)=>v.add(h.getWorldPosition(V3())),V3()).multiplyScalar(.5);
      hold.x-=.09;b.lerp(hold,ease(clamp((time-S.release)/(S.meet-S.release),0,1)));
    }
    this.ball.position.copy(b);this.ball.quaternion.copy(S.turned(time));
    const fast=!S.tackle&&time>S.release&&time<S.arrive+.05;this.trail.forEach((m,i)=>{const u=time-(i+1)*.004;m.visible=fast&&u>S.release&&c.name!=='joy';if(m.visible)m.position.copy(S.ball(u))});
    // The net gives where the ball hits it.
    const rest=this.net.userData.rest,a=this.net.geometry.attributes.position,u=time-S.arrive+.03,push=S.kind==='goal'&&u>0?.75*Math.exp(-u*1.9)*Math.min(1,u*14)*(1+.25*Math.sin(u*17)):0;
    if(push>.002||this.bulged){for(let i=0;i<a.count;i++){const y=rest[i*3+1],z=rest[i*3+2],d=(y-S.end.y)**2+(z-S.end.z)**2;a.setX(i,rest[i*3]+push*Math.exp(-d*.95)*Math.min(1,y*3))}a.needsUpdate=true;this.bulged=push>.002}
    // Crowd on its feet after a goal.
    this.roar.value=S.kind==='goal'&&time>S.arrive?step(.1,1.3,time-S.arrive):S.kind!=='goal'&&!S.tackle?.12+.3*step(S.release-.4,S.release+.3,time):.1;
    this.boardMap.offset.x=f*.02;
    this.paper.visible=S.kind==='goal'&&c.name==='joy';if(this.paper.visible){const o=new T.Object3D(),s=time-S.arrive;for(let i=0;i<this.paper.count;i++){const h=5.5-((noise(i,3)*6+s*(.75+noise(i,4)*.6))%6);o.position.set(L.x+(noise(i,1)-.5)*17+Math.sin(s*1.6+i)*.25,h,L.z+2.5+noise(i,2)*15);o.rotation.set(s*3+i,i,s*2.2+i*2);o.updateMatrix();this.paper.setMatrixAt(i,o.matrix)}this.paper.instanceMatrix.needsUpdate=true}
    const focus=c.name==='goal'?V3(103,0,34):L;this.sun.position.set(focus.x-13,30,focus.z+(S.start.z<34?-20:20));this.sun.target.position.set(focus.x,0,focus.z);this.rim.position.set(focus.x+24,16,focus.z+(S.start.z<34?18:-18));this.rim.target.position.copy(focus);
    this.dust(S,time);this.weigh(S,time,L);
    // Live pictures are evenly lit; slow motion has the light behind the players.
    const film=c.name==='move'?0:1;this.sky.intensity=lerp(1.6,.9,film);this.rim.intensity=lerp(1.5,3.4,film);this.rim.color.set(film?'#d3e2fb':'#9cc4ff');this.sun.intensity=lerp(3.7,3.1,film);this.bloom.strength=lerp(.12,.24,film);this.lens.uniforms.mood.value=film;this.phones.visible=!!film;this.scene.fog.density=lerp(.0021,.0052,film);this.scene.fog.color.set(film?'#1a2536':'#0e1620');this.beams.visible=!!film;
    this.focus.enabled=this.smooth.enabled=!!film;if(film){
      // The assistant pulls focus from the striker to the ball, never behind the goal line; behind the net the keeper is the subject.
      const man=S.at(S.shooter,time),at=S.at(S.keeper,time),look=c.name==='joy'||S.tackle?L:c.name==='goal'?V3(at.x,1,at.z):V3(man.x,1,man.z).lerp(V3(Math.min(b.x,104.5),b.y,b.z),step(S.release+.05,S.release+.4,time)),u=this.focus.uniforms,e=this.camera.getWorldDirection(V3());
      u.sharp.value=Math.max(1.5,look.clone().sub(cam).dot(e));u.near.value=this.camera.near;u.far.value=this.camera.far;u.open.value=c.name==='side'?.034:c.name==='joy'?.03:.012;u.depth.value=this.composer.readBuffer.depthTexture;this.phones.material.size=u.open.value*this.tall*1.2;
    }
    // Blades where the lens is low and near.
    const d=L.clone().sub(cam).setY(0).normalize();this.grass.centre.value.set(cam.x+d.x*(film?6.2:5),0,cam.z+d.z*(film?6.2:5));if(c.name==='joy')this.grass.centre.value.set(L.x,0,L.z);this.lawn.visible=cam.y<3;
// The wipe covers the picture at the moment it changes.
    const turn=S.cuts.find(q=>q.wipe&&Math.abs(f-q.at)<.34);this.lens.uniforms.wipe.value=turn?(f-turn.at+.34)/.68:-1;this.lens.uniforms.time.value=(f*24|0)%97;this.lens.uniforms.blur.value=c.name==='joy'?.8:c.name==='move'?.04:.2;
    this.composer.render();
  }
}
