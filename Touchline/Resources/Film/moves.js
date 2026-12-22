// Moves of real people (CMU motion capture) for everybody in the film. For each player the film knows
// the way he goes; this finds, a few times a second, the captured moment whose next second goes the same
// way from nearly the same pose, and strings those moments together ("motion matching").
import {Quaternion as Q} from 'three';

const clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),ease=k=>{k=clamp(k,0,1);return k*k*(3-2*k)},wrap=a=>((a+Math.PI*5)%(Math.PI*2))-Math.PI;
// What is compared: where he is after these frames, which way he faces, feet and their speed, height of the hips.
const AHEAD=[5,10,18,27],SIZE=8+4+12+1,WEIGHT=[...AHEAD.flatMap((_,i)=>[[1.5,1.25,1,.75][i],[1.5,1.25,1,.75][i]]),.5,.5,.6,.6,...Array(6).fill(.7),...Array(6).fill(.09),1.1];

export class Moves{
  constructor(buffer){
    const n=new Uint32Array(buffer,0,1)[0],head=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,4,n)));
    this.bones=head.bones;this.fps=head.fps;this.width=head.width;this.kicks=head.kicks;this.getup=head.getup;this.apex=head.apex;this.dives=head.dives;this.moves=head.moves;this.pair=head.pair;this.data=new Int16Array(buffer,4+n);this.count=this.data.length/this.width;
    this.clips=new Map(head.clips.map(([name,from,length,kind])=>[name,{name,from,length,kind}]));this.clipOf=new Uint16Array(this.count);this.list=[...this.clips.values()];this.list.forEach((c,i)=>this.clipOf.fill(i,c.from,c.from+c.length));
    this.twin=this.bones.map(b=>this.bones.indexOf(b.startsWith('Left')?'Right'+b.slice(4):b.startsWith('Right')?'Left'+b.slice(5):b));
    this.index();
  }
  // Path of a clip: x, z, heading; frames beyond its ends go on at the same pace.
  root(f,c){
    const at=i=>{const o=i*this.width;return [this.data[o]/1000,this.data[o+1]/1000,this.data[o+2]/2000]},a=c.from,z=c.from+c.length-1;
    if(f>z){const p=at(z),q=at(z-3),k=(f-z)/3;return [p[0]+(p[0]-q[0])*k,p[1]+(p[1]-q[1])*k,p[2]]}
    if(f<a){const p=at(a),q=at(a+3),k=(a-f)/3;return [p[0]+(p[0]-q[0])*k,p[1]+(p[1]-q[1])*k,p[2]]}
    const i=Math.floor(f),k=f-i,p=at(i);if(k<1e-4||i>=z)return p;const q=at(i+1);return p.map((v,j)=>v+(q[j]-v)*k);
  }
  // Where the body gets to from frame f, in its own frame of reference.
  gone(f,n,c){const a=this.root(f,c),b=this.root(f+n,c),x=b[0]-a[0],z=b[1]-a[1],s=Math.sin(a[2]),k=Math.cos(a[2]);return [x*k-z*s,x*s+z*k,b[2]-a[2]]}
  foot(f,side){const o=f*this.width+6+side*3;return [this.data[o]/4000,this.data[o+1]/4000,this.data[o+2]/4000]}
  index(){
    const list=[];// The end of a clip is no place to begin, unless he is sprinting there.
    for(const c of this.list)if(c.kind===1)for(let i=0;i<c.length-(c.length<48?8:24);i++)list.push(c.from+i);
    this.pick=Int32Array.from(list);const F=this.features=new Float32Array(list.length*2*SIZE);
    list.forEach((f,i)=>{const c=this.list[this.clipOf[f]];F.set(this.describe(f,false,c),i*2*SIZE);F.set(this.describe(f,true,c),(i*2+1)*SIZE)});
  }
  describe(f,mirror,c){
    const v=[],m=mirror?-1:1;for(const n of AHEAD){const g=this.gone(f,n,c);v.push(g[0]*m,g[1])}
    for(const n of [10,27]){const g=this.gone(f,n,c);v.push(Math.sin(g[2])*m,Math.cos(g[2]))}
    v.push(...this.feet(f,mirror,c),this.data[f*this.width+4]/4000);for(let i=0;i<SIZE;i++)v[i]*=WEIGHT[i];return v;
  }
  feet(f,mirror,c){
    const m=mirror?-1:1,z=c.from+c.length-1,a=Math.min(Math.floor(f),z),b=Math.min(a+2,z),d=Math.max(1,b-a)/this.fps,out=[],speed=[];
    // The way the body goes is part of how fast a foot moves over the grass.
    const g=this.gone(a,Math.max(1,b-a),c);
    for(const s of mirror?[1,0]:[0,1]){const p=this.foot(a,s),q=this.foot(b,s);out.push(p[0]*m,p[1],p[2]);speed.push((q[0]-p[0]+g[0])/d*m,(q[1]-p[1])/d,(q[2]-p[2]+g[1])/d)}
    return [...out,...speed];
  }
  // The body at a (fractional) frame: turns of all bones and the hips' place.
  sample(f,mirror,out){
    const W=this.width,i=Math.floor(f),c=this.list[this.clipOf[Math.min(i,this.count-1)]],j=Math.min(i+1,c.from+c.length-1),k=f-i,D=this.data;out.q??=this.bones.map(()=>new Q());out.hips??=[0,0,0];
    for(let n=0;n<3;n++)out.hips[n]=(D[i*W+3+n]*(1-k)+D[j*W+3+n]*k)/4000;if(mirror)out.hips[0]*=-1;
    const read=(o,q)=>{const x=D[o]/32767,y=D[o+1]/32767,z=D[o+2]/32767;return q.set(x,y,z,Math.sqrt(Math.max(0,1-x*x-y*y-z*z)))};
    this.bones.forEach((_,b)=>{const s=12+(mirror?this.twin[b]:b)*3,q=read(i*W+s,out.q[b]);if(k>1e-3)q.slerp(read(j*W+s,spare),k);if(mirror){q.y*=-1;q.z*=-1}});
    return out;
  }
  // Strings captured moments along a path sampled every D seconds: `path[i]` has x, z, heading and
  // perhaps `low`, the height of the hips wanted. `acts` are moves that must happen: {at (index), end, frame, rate, mirror}.
  follow(path,D,acts=[]){
    const track=[],n=path.length,want=new Float32Array(SIZE),F=this.features,step=D*this.fps;let now=null,since=9;
    for(let i=0;i<n;i++){
      const act=acts.find(a=>i>=a.at&&i<a.end);
      if(act){if(now?.act!==act){now={act,seg:track.length?track.at(-1).seg+1:0,rate:act.rate,mirror:act.mirror,frame:act.frame+(i-act.at)*step*act.rate};since=0}else now.frame+=step*act.rate;const c=this.list[this.clipOf[Math.max(0,Math.round(act.frame))]];now.frame=clamp(now.frame,c.from,c.from+c.length-1);track.push({seg:now.seg,frame:now.frame,mirror:now.mirror,act});since+=D;continue}
      const p=path[i],s=Math.sin(p.heading),k=Math.cos(p.heading),q=j=>path[Math.min(n-1,j)],local=m=>{const t=m/step+i,a=q(Math.floor(t)),b=q(Math.floor(t)+1),u=t%1,x=a.x+(b.x-a.x)*u-p.x,z=a.z+(b.z-a.z)*u-p.z;return [x*k-z*s,x*s+z*k,wrap(a.heading-p.heading)]};
      let c=now&&this.list[this.clipOf[Math.floor(now.frame)]],left=now?c.from+c.length-1-now.frame:0;
      if(now){now.frame+=step*now.rate;left-=step*now.rate}
      const forced=!now||now.act||left<1.2;
      // Look for something better every tenth of a second.
      if(forced||since>=.3&&i%2===0){
        let o=0;for(const m of AHEAD){const g=local(m);want[o++]=g[0];want[o++]=g[1]}for(const m of [10,27]){const g=local(m);want[o++]=Math.sin(g[2]);want[o++]=Math.cos(g[2])}
        const feet=now?this.feet(Math.min(now.frame,c.from+c.length-1),now.mirror,c):[.1,.09,0,-.1,.09,0,0,0,0,0,0,0];for(const v of feet)want[o++]=v;want[o]=(p.low||.89);for(let j=0;j<SIZE;j++)want[j]*=WEIGHT[j];
        const slack=8;let best=Infinity,at=-1;
        for(let j=0,e=0;j<this.pick.length*2;j++,e+=SIZE){let d=0;for(let m=0;m<SIZE-1;m++){const v=F[e+m]-want[m];d+=v*v;if(d>best)break}if(d<best){const v=F[e+SIZE-1]-want[SIZE-1];d+=v*v*slack*4;if(d<best){best=d;at=j}}}
        let stay=Infinity;if(!forced){const v=this.describe(Math.floor(now.frame),now.mirror,c);stay=0;for(let m=0;m<SIZE;m++){const d=v[m]-want[m];if(m<8||m>=8&&m<12)stay+=d*d;else if(m===SIZE-1)stay+=d*d*slack*4}}
        const f=this.pick[at>>1],mirror=at%2===1,same=now&&!forced&&mirror===now.mirror&&Math.abs(f-now.frame)<4;
        if(!same&&(forced||best<stay*.72-.12)){now={seg:track.length?track.at(-1).seg+1:0,frame:f,mirror,rate:1};c=this.list[this.clipOf[f]];since=0}
      }
      // Keep pace with the ground: a captured stride a little quicker or slower.
      const g=this.gone(now.frame,8,c),l=local(8),a=Math.hypot(g[0],g[1]),b=Math.hypot(l[0],l[1]),rate=a>.25?clamp(b/a,.78,1.28):1;now.rate+=(rate-now.rate)*.35;
      now.frame=Math.min(now.frame,c.from+c.length-1);track.push({seg:now.seg,frame:now.frame,mirror:now.mirror});since+=D;
    }
    // Where each stretch begins, for the blends between them.
    track.forEach((t,i)=>{t.start=i&&track[i-1].seg===t.seg?track[i-1].start:i});track.step=step;return track;
  }
  // The body at time index u of a track, blended out of the stretch before.
  at(track,u,out,length=6){
    u=clamp(u,0,track.length-1);const i=Math.floor(u),t=track[i],n=track[i+1],f=n&&n.seg===t.seg?t.frame+(n.frame-t.frame)*(u-i):t.frame+(u-i)*track.step*.9;this.sample(this.within(f,t),t.mirror,out);
    const age=u-t.start,L=t.act?.blend??length;
    if(t.start>0&&age<L){const b=track[t.start-1],k=1-ease((age+.5)/(L+.5));this.sample(this.within(b.frame+(age+1)*track.step*.9,b),b.mirror,ghost);for(let j=0;j<3;j++)out.hips[j]+=(ghost.hips[j]-out.hips[j])*k;out.q.forEach((q,j)=>q.slerp(ghost.q[j],k))}
    return out;
  }
  within(f,t){const c=this.list[this.clipOf[Math.floor(t.frame)]];return clamp(f,c.from,c.from+c.length-1.001)}
}
const spare=new Q(),ghost={};
