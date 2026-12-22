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
    this.begin=Math.max(moves[0].begin,this.release-3.6);
    for(const t of this.tracks)this.rehearse(t);
    // Film time: the move, the strike from behind, the goal from the net, the close-up.
    this.cuts=[];let f=0;const add=(name,from,to,speed)=>{this.cuts.push({name,from,to,speed,at:f,length:(to-from)/speed});f+=(to-from)/speed};
    const change=this.release+this.flight*.5;
    if(clip.build!==false)add('move',this.begin,this.release-.42,1.15);
    add('strike',this.release-.42,change,.32);
    add('goal',change-.05,this.arrive+.55,.3);
    if(this.kind==='save')add('close',this.meet-.32,this.meet+1.35,.62);
    else add('close',this.arrive+.5,this.arrive+(this.kind==='goal'?1.8:2.5),.9);
    if(this.kind==='goal')add('joy',this.arrive+1.8,this.arrive+4.2,.9);
    this.length=f;
  }
  spline(t,time){
    const k=t.knots;if(time<=k[0][0])return [k[0][1],k[0][2]];if(time>=k.at(-1)[0])return [k.at(-1)[1],k.at(-1)[2]];
    let i=1;while(k[i][0]<time)i++;const a=k[i-1],b=k[i],h=Math.max(.01,b[0]-a[0]),u=(time-a[0])/h;
    const slope=(j,n)=>{const p=k[Math.max(0,j-1)],q=k[Math.min(k.length-1,j+1)];return (q[n]-p[n])/Math.max(.01,q[0]-p[0])};
    return [1,2].map(n=>(2*u**3-3*u*u+1)*a[n]+(u**3-2*u*u+u)*h*slope(i-1,n)+(3*u*u-2*u**3)*b[n]+(u**3-u*u)*h*slope(i,n));
  }
  // Path, stride and heading of a player every twentieth of a second, so any film time can be drawn.
  rehearse(t){
    const D=.05,from=this.begin,n=Math.ceil((this.arrive+5-from)/D);t.path=[];
    let stride=noise(t.number,t.side+3),heading=null,x,z,cheer=0;
    const strike=this.strikeSpot();
    for(let i=0;i<=n;i++){
      const time=from+i*D,p=this.spline(t,time);
      if(t===this.shooter){
        const k=step(this.release-1,this.release-.3,time);p[0]=lerp(p[0],strike[0],k);p[1]=lerp(p[1],strike[1],k);
        if(time>this.release)[p[0],p[1]]=strike;
        const go=time-this.arrive-.15;
        if(this.kind==='goal'&&go>0){const side=this.start.z<34?-1:1,far=go<2.1?go*go*1.1:4.85+(go-2.1)*4.6*Math.exp(-(go-2.1)*1.6),l=Math.hypot(.25,1);p[0]=strike[0]+Math.min(.25/l*far,102.5-strike[0]);p[1]=clamp(strike[1]+side/l*far,-3,71)}
      }else if(t===this.keeper){
        // He narrows the angle: on the line from the ball to the middle of the goal.
        const k=step(this.release-1.6,this.release-.2,time);p[0]=lerp(p[0],103.9,k);p[1]=lerp(p[1],34+clamp((this.start.z-34)*.13,-1.7,1.7),k);
      }else if(this.kind==='goal'&&t.side===this.attack&&!t.keeper&&time>this.arrive+.4&&t.path.length){
        const w=t.path.at(-1),goal=this.shooter.path?.[Math.min(i,this.shooter.path.length-1)]??{x:strike[0],z:strike[1]};
        const dx=goal.x-w.x,dz=goal.z-w.z,d=Math.hypot(dx,dz),v=Math.min(5.2,(time-this.arrive-.4)*5)*D;
        p[0]=w.x+(d>2+noise(t.number,4)*2.5?dx/d*v:0);p[1]=w.z+(d>2+noise(t.number,4)*2.5?dz/d*v:0);
      }
      const vx=i?(p[0]-x)/D:0,vz=i?(p[1]-z)/D:0;x=p[0];z=p[1];
      const old=t.path.at(-1),speed=old?lerp(old.speed,Math.hypot(vx,vz),.3):0;
      let want;const ball=this.ball(time,true);
      if(t===this.shooter&&time>this.release-.75&&time<this.arrive+.15)want=Math.atan2(this.end.x-this.start.x,this.end.z-this.start.z);
      else if(t===this.keeper&&time>this.release-1.2)want=Math.atan2(this.start.x-x,this.start.z-z);
      else if(speed>1)want=Math.atan2(vx,vz);else want=Math.atan2(ball.x-x,ball.z-z);
      if(heading===null)heading=want;
      let turn=((want-heading+Math.PI*3)%(Math.PI*2))-Math.PI;heading+=clamp(turn,-.42,.42)*(t===this.shooter?1:.6);
      stride+=speed*D/(speed>2.4?3.5:1.55);
      t.path.push({x,z,speed,heading,stride});
    }
  }
  strikeSpot(){
    // Where he stands so that boot or forehead meets the ball (contact point of the prepared move).
    const a=Math.atan2(this.end.x-this.start.x,this.end.z-this.start.z),[ox,oz]=this.header?[0,.4]:[-.19,.56];
    return [this.start.x-(ox*Math.cos(a)+oz*Math.sin(a)),this.start.z-(-ox*Math.sin(a)+oz*Math.cos(a))];
  }
  at(t,time){const i=clamp((time-this.begin)/.05,0,t.path.length-1.001),a=t.path[Math.floor(i)],b=t.path[Math.floor(i)+1],k=i%1;return {x:lerp(a.x,b.x,k),z:lerp(a.z,b.z,k),speed:lerp(a.speed,b.speed,k),heading:lerp(a.heading,b.heading,k),stride:lerp(a.stride,b.stride,k)}}
  ball(time,rough=false){
    if(time>=this.release){
      const u=(time-this.release)/this.flight,p=this.start.clone().lerp(this.end,clamp(u,0,1));
      p.y+=Math.sin(Math.PI*clamp(u,0,1))*(this.header?.1:.12+this.end.distanceTo(this.start)*.016);
      if(this.kind==='save'&&time>this.meet){const s=time-this.meet,m=this.start.clone().lerp(this.end,(this.meet-this.release)/this.flight),side=Math.sign(this.end.z-34)||1;return V3(m.x-s*2.4,Math.max(.11,m.y+1.7*s-4.9*s*s),m.z+side*s*6)}
      if(u>1){const s=time-this.arrive;if(this.kind==='goal'){p.y=Math.max(.11,this.end.y-3.4*s*s);p.x-=Math.min(.55,s*.8)}else{p.x+=s*13;p.y=Math.max(.11,this.end.y+.6*s-4.9*s*s)}}
      return p;
    }
    const m=this.moves.findLast(q=>time>=q.begin)??this.moves[0];
    const foot=id=>{const t=this.by.get(id);if(!t)return null;if(rough||!t.path?.length||(t.path.length-1)*.05<time-this.begin){const p=this.spline(t,time);return V3(p[0],.11,p[1])}
      const p=this.at(t,time),near=.55+.35*Math.abs(Math.sin(p.stride*Math.PI*2));return V3(p.x+Math.sin(p.heading)*near,.11,p.z+Math.cos(p.heading)*near)};
    const spot=q=>V3(q[0],.11,q[1]);
    if(m===this.moves.at(-1)&&time>this.release-.9){const k=ease((time-this.release+.9)/.9),p=(foot(this.shooter.id)??this.start.clone()).lerp(this.start,k);if(this.header){const u=(time-this.release+.9)/.9;p.y=lerp(3.6,2.02,u)+Math.sin(u*Math.PI)*.5;p.x-=(1-u)*5;p.z+=(this.start.z<34?-1:1)*(1-u)*6}return p}
    if(time<m.release)return foot(m.source)??spot(m.from);
    if(time>m.land)return foot(m.receiver)??spot(m.to);
    const u=(time-m.release)/Math.max(.05,m.land-m.release),a=spot(m.from),b=spot(m.to),p=a.clone().lerp(b,u);
    p.y+=4*u*(1-u)*Math.max(0,a.distanceTo(b)-13)*.17;return p;
  }
  cut(f){return this.cuts.findLast(c=>f>=c.at)??this.cuts[0]}
  time(f){const c=this.cut(f);return Math.min(c.to,c.from+(f-c.at)*c.speed)}
}

export class MatchFilm{
  constructor(target,{width,height,ratio=1,quality=1,assets='./'}){
    this.assets=assets;this.quality=quality;
    const r=this.renderer=new T.WebGLRenderer({canvas:target,antialias:false,powerPreference:'high-performance'});
    r.setPixelRatio(ratio);r.setSize(width,height,false);r.shadowMap.enabled=true;r.shadowMap.type=T.PCFShadowMap;
    r.toneMapping=T.ACESFilmicToneMapping;r.toneMappingExposure=1.12;
    this.scene=new T.Scene();this.scene.background=new T.Color('#070c16');this.scene.fog=new T.FogExp2('#0d1826',.0052);
    this.camera=new T.PerspectiveCamera(40,width/height,.1,400);
    const buffer=new T.WebGLRenderTarget(width*ratio,height*ratio,{type:T.HalfFloatType,samples:4});
    const c=this.composer=new EffectComposer(r,buffer);c.addPass(new RenderPass(this.scene,this.camera));
    this.bloom=new UnrealBloomPass(new T.Vector2(width/2,height/2),.32,.7,.92);c.addPass(this.bloom);c.addPass(new OutputPass());
    // The lens: soft corners, a little grain, edge blur and a warm-cool grade.
    this.lens=new ShaderPass({uniforms:{tDiffuse:{value:null},time:{value:0},flash:{value:0},blur:{value:1},size:{value:new T.Vector2(width*ratio,height*ratio)}},
      vertexShader:'varying vec2 v;void main(){v=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader:`varying vec2 v;uniform sampler2D tDiffuse;uniform float time,flash,blur;uniform vec2 size;
        float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453);}
        void main(){vec2 d=v-.5;float r=length(d*vec2(1.,.8));vec3 c=vec3(0.);float s=blur*smoothstep(.28,.72,r)*4.;
          for(int i=0;i<8;i++){float a=float(i)*.7854;c+=texture2D(tDiffuse,v+vec2(cos(a),sin(a))*s/size*1.6).rgb;}c/=8.;
          c=mix(texture2D(tDiffuse,v).rgb,c,smoothstep(.0,.8,s));
          float l=dot(c,vec3(.299,.587,.114));c=mix(vec3(l),c,1.08);c=mix(c,c*vec3(.93,1.,1.08),(1.-l)*.6);c*=mix(vec3(1.),vec3(1.05,1.01,.94),l);
          c*=1.-smoothstep(.34,.86,r)*.62;c+=(h(v*size+time)-.5)*.028;gl_FragColor=vec4(mix(c,vec3(1.),flash),1.);}`});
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
      const X=x=>(x-37)*P,Y=y=>(y+8)*P;c.fillStyle='#2f5a2b';c.fillRect(0,0,w,h);
      for(let i=0;i<14;i++){c.fillStyle=i%2?'#42713a':'#345f30';c.fillRect(X(31.5+i*5.25),Y(0),5.25*P+1,68*P)}
      const id=c.getImageData(0,0,w,h),d=id.data;for(let i=0;i<d.length;i+=4){const n=(noise(i,.3)-.5)*26,p=i/4,m=Math.sin((p%w)*.031)*Math.sin(Math.floor(p/w)*.027)*5;d[i]+=n*.8+m;d[i+1]+=n+m;d[i+2]+=n*.5}c.putImageData(id,0,0);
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
    const people=canvas(512,128,(c,w,h)=>{for(let i=0;i<8;i++){const x=i*64+32,up=i%4===3;c.fillStyle='#fff';c.beginPath();c.ellipse(x,h-30,19,38,0,0,7);c.fill();c.fillRect(x-19,h-30,38,30);if(up){c.lineWidth=9;c.strokeStyle='#fff';c.lineCap='round';c.beginPath();c.moveTo(x-15,h-50);c.lineTo(x-24,h-104);c.moveTo(x+15,h-50);c.lineTo(x+24,h-104);c.stroke()}
      c.fillStyle='#b98a68';c.beginPath();c.arc(x,h-81,12.5,0,7);c.fill();c.fillStyle=['#1d1510','#2e2118','#0f0f12','#4a3524'][i%4];c.beginPath();c.arc(x,h-85,12.5,Math.PI,0);c.fill()}});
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
      const board=new T.Mesh(new T.PlaneGeometry(length,.95),new T.MeshBasicMaterial({map:this.boardMap,color:new T.Color(1.25,1.25,1.25)}));board.position.copy(origin).addScaledVector(along,length/2).addScaledVector(out,-.9);board.position.y=.5;board.lookAt(board.position.clone().sub(out));s.add(board);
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
      root.scale.setScalar(.985+noise(t.number,t.side+7)*.06);this.scene.add(root);return {t,root,mixer,actions,bones:{feet:['LeftFoot','RightFoot','LeftLeg','RightLeg','LeftHand','RightHand','Hips','Head'].map(n=>model.getObjectByName(n)).filter(Boolean),hands:['LeftHand','RightHand'].map(n=>model.getObjectByName(n)),hips:model.getObjectByName('Hips'),head:model.getObjectByName('Head')}};
    });
    const c=this.boardCanvas.getContext('2d'),A='#'+kits[this.script.attack];const G=c.createLinearGradient(0,0,1024,0);G.addColorStop(0,'#0b1426');G.addColorStop(.35,A);G.addColorStop(.5,'#ffffff');G.addColorStop(.65,A);G.addColorStop(1,'#0b1426');c.fillStyle=G;c.fillRect(0,0,1024,64);this.boardMap.needsUpdate=true;
    this.fascia.forEach(m=>m.material.color.set(A).multiplyScalar(1.3));
    const tint=new T.Color();this.crowd.forEach((m,k)=>{m.userData.list.forEach((q,i)=>{const r=noise(i,k+5);tint.set(r<.5?A:r<.68?'#d8dce2':r<.85?'#28303c':'#7b4136').multiplyScalar(.35+noise(i,k+8)*.5);m.setColorAt(i,tint)});m.instanceColor.needsUpdate=true});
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
      const name=S.header?'Jumping header':'Shoot (football)',contact=S.header?.5:.27,s=time-S.release+contact,end=S.header?1.1:.95;
      act=step(0,S.header?.12:.07,s)*(1-step(end-.25,end,s));if(act>0)play(name,clamp(s,0,end-.01),act);
      if(S.kind==='goal'&&after>1.75){const u=after-1.75,k=step(0,.25,u);play('Siu celebration',clamp(u,0,1.9),k);act=Math.max(act,k)}
      else if(S.kind!=='goal'&&after>.35){const k=step(.35,.8,after);play('Cry',Math.min(1.2,after*.6),k);act=Math.max(act,k)}
    }else if(p.t===S.keeper){
      const reach=S.end.z-z,low=S.end.y<.72,side=reach>0?'left':'right';
      // He faces the ball, up the pitch: his left is towards greater z.
      const name=`Goalkeeper ${low?'low ':''}dive ${side}`;
      const h=S.end.y,contact=low?lerp(.68,.36,clamp((h-.2)/.4,0,1)):h>1.5?lerp(.5,.38,clamp((h-1.5)/.3,0,1)):lerp(.66,.5,clamp((h-1)/.5,0,1));
      const s=time-S.meet+contact;
      if(Math.abs(reach)<.45&&S.kind==='save'&&!low){S.caught=true;act=step(-.05,.12,s-contact+.25);play('Goalkeeper catch',clamp(s-contact+.18,0,.88),act)}
      else if(s>0){act=step(0,.12,s);play(name,Math.min(s,.98),act);const arm=p.arm??=this.hands(p,name,contact),k=ease(s/contact);
        if(S.kind==='save'){const m=S.start.clone().lerp(S.end,(S.meet-S.release)/S.flight),at=S.at(p.t,S.meet);x=lerp(x,m.x+.12-arm.x,k);z=lerp(z,m.z-arm.z,k);y=clamp(m.y-arm.y,-.35,.6)*k*(1-step(contact+.05,contact+.4,s))}
        else{z+=Math.sign(reach)*Math.max(-.3,Math.min(Math.abs(reach)*.62,Math.abs(reach)-1.25))*k;x=lerp(x,104.1,k)}
        y-=.3*step(contact+.22,contact+.55,s);roll=(side==='left'?-1:1)*(low?.2:.36)*step(contact+.1,contact+.5,s)}
      if(act<1){const ready=step(S.release-1.4,S.release-.8,time)*(1-act);if(ready>0){play('Goalkeeper ready',time%.9,ready);act+=ready}}
    }else if(S.kind==='goal'&&after>.35&&p.t.side===S.attack){const k=step(.35,.8,after)*(1-step(1.5,3.5,q.speed));if(k>0){play('Cheer',(time+noise(p.t.number,1))%this.clips.get('Cheer').duration,k);act=k}}
    const rest=1-act,run=step(1.9,3.4,q.speed),walk=step(.25,1.1,q.speed)*(1-run);
    const D=n=>this.clips.get(n).duration,add=(n,s,v)=>{if(v>0.001)w.set(n,[s,v])};
    add('Run',(q.stride%1)*D('Run'),rest*run);add('Walk',(q.stride%1)*D('Walk'),rest*walk);add('Idle',(time+noise(p.t.number,2)*3)%D('Idle'),rest*(1-run-walk));
    for(const [n,a] of p.actions){const v=w.get(n);a.setEffectiveWeight(v?v[1]:0);if(v)a.time=v[0]}
    p.mixer.update(0);p.root.position.set(x,y,z);p.root.rotation.set(0,q.heading,roll,'YXZ');
    if(p.t===S.keeper&&time>S.release){p.root.updateMatrixWorld(true);const low=Math.min(...p.bones.feet.map(b=>b.getWorldPosition(V3()).y));if(low<.09)p.root.position.y+=.09-low}
  }
  shot(f,time){
    const S=this.script,c=S.cut(f),k=(f-c.at)/c.length,b=S.ball(time),side=S.start.z<34?1:-1;let P,L,fov;
    if(c.name==='move'){const q=ease(k);P=V3(lerp(b.x-15,S.start.x-11,q*.75),lerp(6.2,2.5,q),clamp(lerp(b.z+side*15,S.start.z+side*8.5,q),-4,72));L=V3(b.x+lerp(3.5,1.5,q),lerp(.9,1.1,q),b.z);fov=lerp(38,33,q)}
    else if(c.name==='strike'){const d=S.end.clone().sub(S.start).setY(0).normalize(),r=V3(-d.z*side,0,d.x*side),q=ease(k);
      P=S.start.clone().addScaledVector(d,lerp(-4.3,-3.2,q)).addScaledVector(r,lerp(1.75,1.35,q));P.y=lerp(.42,.85,q);L=S.start.clone().lerp(V3(104.5,1.2,34),lerp(.3,.62,q));L.y=lerp(.95,1.15,q);fov=lerp(43,36,q)}
    else if(c.name==='goal'){const q=ease(k),o=S.kind==='miss'?1:Math.sign(S.end.z-34)||1;P=V3(lerp(108.9,108.3,q),lerp(1.15,1.5,q),34-o*lerp(1.7,1.2,q));L=V3(103.4,clamp(b.y,.6,1.6),lerp(34,S.end.z,.62));fov=lerp(52,44,q)}
    else if(c.name==='joy'){const h=S.at(S.shooter,time),t0=S.at(S.shooter,S.arrive+2.6),a=t0.heading+Math.PI+lerp(-.55,.25,ease(k)),far=lerp(4.6,2.9,ease(k));
      P=V3(h.x+Math.sin(a)*far,lerp(.55,1.1,k),h.z+Math.cos(a)*far);L=V3(h.x,lerp(1.15,1.3,k),h.z);fov=lerp(40,34,k)}
    else{const t=S.kind==='save'?S.keeper:S.shooter,p=this.people.find(q=>q.t===t),h=p.bones.head.getWorldPosition(V3()),o=p.bones.hips.getWorldPosition(V3()),q=S.at(t,time);
      const turn=q.heading+lerp(-.75,.35,k)*(S.kind==='save'?-side:1),far=S.kind==='save'?3.1:lerp(4.2,2.7,ease(k*1.2));const calm=[-.2,-.1,0,.1,.2].map(d=>S.at(t,time+d));o.x=calm.reduce((a,v)=>a+v.x,0)/5;o.z=S.kind==='save'?o.z:calm.reduce((a,v)=>a+v.z,0)/5;this.follow=o;
      P=this.follow.clone().add(V3(Math.sin(turn)*far,0,Math.cos(turn)*far));P.y=S.kind==='save'?.62:lerp(.9,1.35,k);L=this.follow.clone();L.y=S.kind==='save'?clamp(o.y*.95,.45,1.35):lerp(1.15,h.y-.22,k*.5);fov=S.kind==='save'?40:lerp(38,31,k)}
    // Hand-held: a breath of movement.
    const m=c.name==='move'?.02:.012;P.x+=Math.sin(f*1.7)*m;P.y+=Math.sin(f*2.3+1)*m;P.z+=Math.sin(f*1.3+2)*m;
    this.camera.position.copy(P);this.camera.fov=fov;this.camera.updateProjectionMatrix();this.camera.lookAt(L);return {c,L};
  }
  render(f){
    const S=this.script,time=S.time(f);for(const p of this.people)this.pose(p,time);
    this.scene.updateMatrixWorld();const {c,L}=this.shot(f,time),cam=this.camera.position;
    // Nobody blocks the lens.
    for(const p of this.people){const main=p.t===S.shooter||p.t===S.keeper,d=Math.hypot(p.root.position.x-cam.x,p.root.position.z-cam.z);p.root.visible=main?d>.7:c.name==='move'||d>(c.name==='close'||c.name==='joy'?3.6:3.1)}
    if((c.name==='close'||c.name==='joy')&&S.kind!=='save'){const o=this.people.find(q=>q.t===S.shooter).root.position,ax=o.x-cam.x,az=o.z-cam.z,l=Math.hypot(ax,az);
      for(const p of this.people){if(p.t===S.shooter)continue;const bx=p.root.position.x-cam.x,bz=p.root.position.z-cam.z,along=(bx*ax+bz*az)/l,off=Math.abs(bx*az-bz*ax)/l;if(along<l+(p.t.side===S.attack?.3:1.6)&&off<along*.75)p.root.visible=false}}
    if(c.name==='close'&&S.kind==='save')for(const p of this.people)if(p.t!==S.keeper&&p.root.position.distanceTo(this.people.find(q=>q.t===S.keeper).root.position)<1.4)p.root.visible=false;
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
    this.boardMap.offset.x=f*.12;
    this.paper.visible=S.kind==='goal'&&(c.name==='close'||c.name==='joy');if(this.paper.visible){const o=new T.Object3D(),s=time-S.arrive;for(let i=0;i<this.paper.count;i++){const h=5.5-((noise(i,3)*6+s*(.75+noise(i,4)*.6))%6);o.position.set(L.x+(noise(i,1)-.5)*13+Math.sin(s*1.6+i)*.25,h,L.z+(noise(i,2)-.5)*13);o.rotation.set(s*3+i,i,s*2.2+i*2);o.updateMatrix();this.paper.setMatrixAt(i,o.matrix)}this.paper.instanceMatrix.needsUpdate=true}
    const focus=c.name==='goal'?V3(103,0,34):L;this.sun.position.set(focus.x-13,30,focus.z+(S.start.z<34?-20:20));this.sun.target.position.set(focus.x,0,focus.z);this.rim.position.set(focus.x+24,16,focus.z+(S.start.z<34?18:-18));this.rim.target.position.copy(focus);
    // Blades where the lens is low and near.
    const d=L.clone().sub(cam).setY(0).normalize();this.grass.centre.value.set(cam.x+d.x*5,0,cam.z+d.z*5);this.lawn.visible=cam.y<3;
    const since=f-c.at;this.lens.uniforms.flash.value=c.at>0&&since<.12?.55*(1-since/.12):0;this.lens.uniforms.time.value=(f*24|0)%97;this.lens.uniforms.blur.value=c.name==='move'?.8:1.5;
    this.composer.render();
  }
}
