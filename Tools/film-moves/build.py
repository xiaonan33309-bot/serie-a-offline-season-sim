"""Packs the captured moves into Touchline/Resources/Film/moves.bin.

python3 build.py RETARGETED.json ../../Touchline/Resources/Film/moves.bin

Per frame (30 a second): path and heading of the body, hips and ankles in the body's own frame and the turn
of every bone, as 16-bit whole numbers. Kicks carry the moment and place of contact. The goalkeeper's two
dives are not captured (no free recording exists); they are posed here from the way keepers dive: a step
with the near foot, push-off from it, body stretched sideways, landing on forearm, shoulder and hip.
"""
import json,sys
import numpy as np
D=json.load(open(sys.argv[1]));R=D['rig'];B=D['bones'];C={k:np.array(v[1:],float) for k,v in D['clips'].items()}
def qm(a,b):
    ax,ay,az,aw=np.moveaxis(a,-1,0);bx,by,bz,bw=np.moveaxis(b,-1,0)
    return np.stack([aw*bx+ax*bw+ay*bz-az*by,aw*by-ax*bz+ay*bw+az*bx,aw*bz+ax*by-ay*bx+az*bw,aw*bw-ax*bx-ay*by-az*bz],-1)
def qr(q,v):
    v=np.broadcast_to(np.asarray(v,float),q.shape[:-1]+(3,));u=q[...,:3];w=q[...,3:];t=2*np.cross(u,v);return v+w*t+np.cross(u,t)
def fk(a):
    P={};Q={}
    for i,b in enumerate(B):
        q=a[:,3+i*4:7+i*4]
        if b=='Hips':P[b]=a[:,:3].copy();Q[b]=q
        else:
            p=R['parent'][b];P[b]=P[p]+qr(Q[p],R['off'][b]);Q[b]=qm(Q[p],q)
    for s in('Left','Right'):
        for t in('ToeBase','Toe_End'):
            p=R['parent'][s+t];P[s+t]=P[p]+qr(Q[p],R['off'][s+t]);Q[s+t]=qm(Q[p],np.broadcast_to(R['off'][s+t+'q'],Q[p].shape))
    return P,Q
def g(x,s):
    r=int(s*3*30)+1;k=np.exp(-np.arange(-r,r+1)**2/(2*(s*30)**2));k/=k.sum()
    # linear continuation at both ends keeps speed
    n=len(x);i=np.arange(-r,n+r);e=min(6,n-1);y=np.interp(np.clip(i,0,n-1),np.arange(n),x);y[:r]+=(np.arange(-r,0))*(x[e]-x[0])/e;y[-r:]+=np.arange(1,r+1)*(x[-1]-x[-1-e])/e
    return np.convolve(y,k,'valid')
def frm(d,h):
    d=d/np.linalg.norm(d);h=h-d*np.dot(h,d);h=h/np.linalg.norm(h);return np.stack([d,h,np.cross(d,h)],1)
def m2q(m):
    w=np.sqrt(max(0,1+m[0,0]+m[1,1]+m[2,2]))/2
    if w>.05:return np.array([m[2,1]-m[1,2],m[0,2]-m[2,0],m[1,0]-m[0,1],4*w*w])/(4*w)
    i=np.argmax(np.diag(m));j,k=(i+1)%3,(i+2)%3;s=np.sqrt(1+m[i,i]-m[j,j]-m[k,k])*2;q=np.zeros(4);q[i]=s/4;q[3]=(m[k,j]-m[j,k])/s;q[j]=(m[j,i]+m[i,j])/s;q[k]=(m[k,i]+m[i,k])/s;return q
inv=lambda q:q*np.array([-1,-1,-1,1])
rest=np.concatenate([R['off']['Hips'],*[R['off'][b+'q'] for b in B]])[None];P0,Q0=fk(rest)
kid={}
for s in('Left','Right'):kid.update({s+'Arm':s+'ForeArm',s+'ForeArm':s+'Hand',s+'UpLeg':s+'Leg',s+'Leg':s+'Foot'})
X=np.array([1.,0,0])
def pose(k):
    # k: hips x,y,z; tilt towards +x (degrees), lean forward, twist about the long axis; then limb directions
    hx,hy,hz,tilt,lean,twist=k[:6];d=np.array(k[6:]).reshape(8,3);D=np.radians
    rx=lambda a:np.array([np.sin(a/2),0,0,np.cos(a/2)]);ry=lambda a:np.array([0,np.sin(a/2),0,np.cos(a/2)]);rz=lambda a:np.array([0,0,np.sin(a/2),np.cos(a/2)])
    rp=qm(rz(-D(tilt)*.86),qm(ry(D(twist)),rx(D(lean)*.5)));rc=qm(rz(-D(tilt)*1.06),qm(ry(D(twist)*1.2),rx(D(lean))))
    W={'Hips':qm(rp,Q0['Hips'][0])}
    def mix(a,b,t):
        b=b if a@b>0 else -b;q=a*(1-t)+b*t;return q/np.linalg.norm(q)
    for b,t in(('Spine',.3),('Spine1',.65),('Spine2',1.),('LeftShoulder',1),('RightShoulder',1)):W[b]=qm(mix(rp,rc,t),Q0[b][0])
    look=qm(rz(-D(tilt)*.75),rx(D(5)));W['Neck']=qm(mix(rc,look,.5),Q0['Neck'][0]);W['Head']=qm(look,Q0['Head'][0])
    lat=qr(rp,X);clat=qr(rc,X)
    for i,s in enumerate(('Left','Right')):
        for j,(u,l,hinge) in enumerate((('UpLeg','Leg',lat),('Arm','ForeArm',None))):
            a,b=d[i*4+j*2],d[i*4+j*2+1];a=a/np.linalg.norm(a);b=b/np.linalg.norm(b)
            if j==0:
                h=np.cross(b,a) ;h=h if np.linalg.norm(h)>.12 else hinge;h=h if h@hinge>0 else -h
                h=h/np.linalg.norm(h)*.6+hinge*.4;r0=X
            else:
                h=np.cross(a,b);r=np.cross(P0[s+'ForeArm'][0]-P0[s+'Arm'][0],P0[s+'Hand'][0]-P0[s+'ForeArm'][0]);r0=r/np.linalg.norm(r)
                h=h/np.linalg.norm(h) if np.linalg.norm(h)>.05 else qr(rc,r0)
            for bone,v in((s+u,a),(s+l,b)):
                M=frm(v,h)@frm(P0[kid[bone]][0]-P0[bone][0],r0).T;W[bone]=qm(m2q(M),Q0[bone][0])
        W[s+'Hand']=qm(qm(W[s+'ForeArm'],inv(Q0[s+'ForeArm'][0])),Q0[s+'Hand'][0])
        W[s+'Foot']=qm(qm(W[s+'Leg'],inv(Q0[s+'Leg'][0])),qm(rx(D(35*min(1,tilt/60)) ),Q0[s+'Foot'][0]))
    out=[hx,hy,hz]
    for b in B:
        p=R['parent'][b];out+=list(W[b] if b=='Hips' else qm(inv(W[p]),W[b]))
    return np.array(out)
def spline(keys,T):
    t=np.array([k[0] for k in keys]);y=np.array([k[1] for k in keys],float);m=np.gradient(y,t,axis=0);m[0]=m[-1]=0;o=[]
    for u in T:
        i=min(max(np.searchsorted(t,u)-1,0),len(t)-2);h=t[i+1]-t[i];s=min(1,max(0,(u-t[i])/h));o.append((2*s**3-3*s*s+1)*y[i]+(s**3-2*s*s+s)*h*m[i]+(3*s*s-2*s**3)*y[i+1]+(s**3-s*s)*h*m[i+1])
    return np.array(o)
#        hips            tilt lean twist | near thigh,shin | near upper arm, forearm | far thigh, shin | far upper arm, forearm
S0=[0,.76,0, 0,32,0, .42,-.8,.5, .08,-.88,-.42, .55,-.75,.2, .15,-.15,.95, -.42,-.8,.5, -.08,-.88,-.42, -.55,-.75,.2, -.15,-.15,.95]
S1=[.28,.7,.02, 16,30,-8, .62,-.62,.45, .1,-.93,-.35, .75,-.45,.45, .55,.1,.8, -.5,-.82,.28, -.42,-.88,-.25, .0,-.6,.8, .45,.05,.85]
GR=[2.85,.17,0, 90,12,-24, -.95,-.02,.32, -.95,-.02,-.3, .9,-.12,.42, .82,-.06,.58, -.8,-.0,.6, -.86,-.12,-.5, .65,-.0,.75, .82,-.12,.55]
high=[(0,S0),(.2,S1),
 (.4,[.82,.8,.05, 46,18,-10, .0,-.95,.3, -.42,-.9,-.12, .85,.3,.4, .85,.42,.32, -.05,-.5,.86, -.5,-.82,-.25, .55,.45,.7, .85,.42,.36]),
 (.55,[1.3,.97,.05, 64,8,-10, -.55,-.83,.08, -.63,-.76,-.12, .9,.4,.2, .9,.42,.14, -.42,-.5,.75, -.85,-.42,-.35, .82,.5,.32, .92,.38,.14]),
 (.72,[1.85,1.0,.03, 78,0,-8, -.86,-.5,.12, -.93,-.33,-.18, .94,.3,.12, .95,.3,.05, -.72,-.18,.65, -.9,-.08,-.45, .9,.38,.22, .95,.3,.06]),
 (.86,[2.22,.78,.01, 86,2,-10, -.93,-.32,.2, -.95,-.2,-.25, .97,.05,.2, .98,.05,.12, -.8,-.02,.6, -.92,-.06,-.42, .94,.18,.28, .97,.05,.18]),
 (1.02,[2.58,.3,0, 93,5,-14, -.96,-.1,.26, -.95,-.05,-.3, .95,-.16,.28, .97,-.06,.22, -.85,.06,.52, -.92,-.1,-.4, .9,.06,.42, .94,-.1,.32]),
 (1.25,GR),(1.6,GR)]
low=[(0,S0),(.18,S1),
 (.36,[.68,.52,.05, 44,26,-10, .5,-.36,.78, -.4,-.82,-.4, .84,-.45,.35, .86,-.42,.28, -.42,-.74,.5, -.74,-.66,-.12, .55,-.35,.75, .82,-.4,.42]),
 (.53,[1.12,.31,.04, 74,14,-14, -.3,-.22,.92, -.8,-.22,-.56, .95,-.17,.25, .96,-.17,.2, -.76,-.38,.52, -.94,-.25,-.24, .84,-.02,.54, .95,-.15,.26]),
 (.7,[1.5,.19,.02, 90,8,-16, -.78,-.04,.62, -.9,-.04,-.42, .97,-.06,.22, .98,-.04,.16, -.88,.04,.48, -.95,-.08,-.3, .9,.08,.42, .97,-.02,.22]),
 (1.0,[1.85]+GR[1:]),(1.5,[1.9]+GR[1:])]
T=np.arange(0,1.55,1/30)
C['dive high']=np.array([pose(k) for k in spline(high,T)]);C['dive low']=np.array([pose(k) for k in spline(low,T)])
def part(a,f,far=1.):
    # The pose between two captured frames.
    i=int(f);j=min(i+1,len(a)-1);k=f-i;b=a[j].copy();o=a[i].copy()
    for q in range(3,len(o),4):
        if o[q:q+4]@b[q:q+4]<0:b[q:q+4]*=-1
        o[q:q+4]=o[q:q+4]*(1-k)+b[q:q+4]*k;o[q:q+4]/=np.linalg.norm(o[q:q+4])
    o[:3]=o[:3]*(1-k)+b[:3]*k;return o
def mix(x,y,k):return part(np.stack([x,y,y]),k)
def aim(r,b,to,way,w):
    # Turns one bone so that the next joint lies the given way, as far as w says.
    P,Q=fk(r[None]);v=P[to][0]-P[b][0];v/=np.linalg.norm(v);way=way/np.linalg.norm(way);c=np.cross(v,way);q=np.append(c,1+v@way);q/=np.linalg.norm(q);z=np.array([0,0,0,1.]);q=z*(1-w)+q*w;q/=np.linalg.norm(q)
    p=Q[R['parent'][b]][0];i=3+4*B.index(b);r=r.copy();r[i:i+4]=qm(inv(p),qm(q,Q[b][0]));return r
def slide():
    # A sliding tackle out of real pieces: the last stride of a run, down on the hip with one leg
    # out in front (a man coming out of a roll passes through exactly that), then up and running again.
    a=C['128_11'];out=[];x=0.;d=a[90,[0,2]]-a[0,[0,2]];d/=np.linalg.norm(d);down=a[35,[0,2]].copy()
    n=len(a);T0,T1=.24,.95
    for i in range(int((T1+(n-1-38)/30)*30)):
        t=i/30
        if t<T0:k=t/T0;k=k*k*(3-2*k);r=mix(part(a,min(5,t*30*.6)),part(a,34.5),k)
        elif t<T1:r=part(a,34.5+3.5*((t-T0)/(T1-T0))**2)
        else:r=part(a,38+(t-T1)*30)
        # The leg that goes for the ball is stretched along the grass, the arm on that side out for balance.
        w=min(1,max(0,(t-.06)/.2))*min(1,max(0,(T1+.1-t)/.3));w=w*w*(3-2*w);f=np.array([d[0],0,d[1]]);o=np.array([f[2],0,-f[0]])*(1 if LEAD=='LeftLeg' else -1);u=np.array([0,1.,0]);e=LEAD[:-3]
        r=aim(r,e+'UpLeg',e+'Leg',f+o*.22-u*.02,w);r=aim(r,e+'Leg',e+'Foot',f+o*.05-u*.12,w);r=aim(r,e+'Foot',e+'ToeBase',f*.75+u*.6+o*.1,w*.7)
        r=aim(r,e+'Arm',e+'ForeArm',o*.9+f*.25-u*.25,w*.85);r=aim(r,e+'ForeArm',e+'Hand',o*.55+f*.7+u*.1,w*.85)
        v=5.6 if t<T0 else 5.6-4.2*((t-T0)/(T1-T0))
        if t<T1:x+=v/30;r[[0,2]]=down+d*x
        else:r[[0,2]]=r[[0,2]]-part(a,38)[[0,2]]+down+d*x
        out.append(r)
    return np.array(out)
def lead():
    P,_=fk(C['128_11'][35:36]);return 'LeftLeg' if P['LeftFoot'][0][1]>P['RightFoot'][0][1] else 'RightLeg'
LEAD=lead();C['slide']=slide()
if __name__=='__main__':
    loco='09_01 09_02 09_03 09_06 16_08 16_57 16_35 16_36 16_37 16_38 16_39 16_40 16_41 16_42 16_43 16_44 16_48 16_49 16_50 16_51 16_52 16_53 16_54 16_55 16_11 16_13 16_17 16_19 16_15 16_33 35_17 35_19 102_01 102_02 102_03 102_04 102_05 102_08 102_10 102_18 102_19 102_22 102_23 102_24 102_25 102_26 102_27 102_28 102_30 102_31 102_32 102_33 104_04 104_06 104_08 104_09 104_10 104_53 104_54 104_55 104_56 104_57 127_03 127_04 127_05 127_06 127_09 127_11 127_13 127_14 127_15 127_16 127_17 127_18 127_19 127_20 128_02 128_03 128_05 128_06 141_01 141_20 141_31 141_32 141_33 143_01 143_02 143_03 143_04 143_39 143_40 139_02 139_12 38_03 Rushed_FR Rushed_BR Rushed_SR OnToesCrouched_FR OnToesCrouched_BR OnToesCrouched_SR OnToesCrouched_ID Neutral_SR'.split()
    act=['10_01','10_02','10_03','10_05','10_06','11_01','16_03','13_39','113_08','dive high','dive low','slide','128_11','127_23','124_06','127_21','18_05','19_05']
    trim={'141_33':(0,6),'143_39':(0,5),'143_40':(0,5),'139_02':(1,6),'113_08':(9.9,14.4),
          'Rushed_FR':(3.3,20),'Rushed_BR':(3.3,16),'Rushed_SR':(2,16),'OnToesCrouched_FR':(3.3,12),'OnToesCrouched_BR':(3.3,16),'OnToesCrouched_SR':(3.3,18),'OnToesCrouched_ID':(0,3),'Neutral_SR':(3.3,12),'124_06':(1.6,5.3),'18_05':(.4,3.6),'19_05':(.4,3.6)}
    # Moves over the ground: the body has no clear front there, so the way he travels is his heading.
    roll=['slide','128_11','127_23']
    rows=[];index=[]
    for n in [x for x in loco+act if x in C]:
        a=C[n].copy()
        if n in trim:a=a[int(trim[n][0]*30):int(trim[n][1]*30)]
        P,Q=fk(a)
        # drop spells where capture jumps
        j=np.abs(np.linalg.norm(np.diff(P['Hips'],axis=0),axis=1))*30;bad=np.where(j>9)[0]
        for i in range(len(B)):
            q=a[:,3+i*4:7+i*4];q/=np.linalg.norm(q,axis=1,keepdims=True)
            for k in range(1,len(q)):
                if q[k]@q[k-1]<0:q[k]*=-1
        P,Q=fk(a);ankle=np.minimum(P['LeftFoot'][:,1],P['RightFoot'][:,1])
        if 'dive' not in n:
            if n in('113_08',):floor=np.median(ankle[-20:])-.09
            elif n in roll:floor=0
            else:floor=np.percentile(ankle,8)-.088
            if n in('113_08',) or n in roll:
                # Some part of him is always on the grass.
                k=np.min([P[b][:,1]-(.12 if b in('Hips','Spine','Spine1','Spine2','Head') else .085 if 'Foot' in b else .06) for b in P if 'End' not in b],0);floor=g(k,.12)
            a[:,1]-=floor
            for j in P:P[j][:,1]-=floor
        lying=n in('113_08',) or 'dive' in n
        def yaw(q,v):f=qr(q,v);return np.arctan2(f[:,0],f[:,2])
        w=qm(Q['Hips'],np.broadcast_to(inv(Q0['Hips'][0]),Q['Hips'].shape));c=qm(Q['Spine2'],np.broadcast_to(inv(Q0['Spine2'][0]),w.shape))
        f=qr(w,[0,0,1.])*.6+qr(c,[0,0,1.])*.4;h=np.unwrap(np.arctan2(f[:,0],f[:,2]))
        if lying:h=np.zeros(len(a));rx,rz=(a[:,0]*0,a[:,2]*0)
        elif n in roll:h=0*h+np.arctan2(a[-1,0]-a[0,0],a[-1,2]-a[0,2]);rx,rz=g(a[:,0],.16),g(a[:,2],.16)
        else:h=g(h,.12);rx,rz=g(a[:,0],.16),g(a[:,2],.16)
        s,co=np.sin(h),np.cos(h)
        loc=lambda p:np.stack([(p[:,0]-rx)*co-(p[:,2]-rz)*s,p[:,1],(p[:,0]-rx)*s+(p[:,2]-rz)*co],1)
        u=np.stack([0*h,np.sin(-h/2),0*h,np.cos(h/2)],1);hq=qm(u,a[:,3:7])
        kind=2 if n in act else 1
        q=a[:,3:].copy();q[:,:4]=hq
        for i in range(len(B)):
            z=q[:,i*4:i*4+4];z*=np.where(z[:,3:]<0,-1,1)
        index.append([n,sum(map(len,rows)),len(a),kind]);rows.append(np.concatenate([np.stack([rx-rx[0],rz-rz[0],h],1),loc(a[:,:3]),loc(P['LeftFoot']),loc(P['RightFoot']),q[:,[i for i in range(len(B)*4) if i%4<3]]],1))
    starts={n:(f,l) for n,f,l,_ in index}
    # The moment of contact: the toe passes the standing ankle; the ball lies just beyond the toe.
    kicks=[]
    for n in act[:6]:
        a=C[n];P,Q=fk(a);v=np.linalg.norm(np.gradient(P['RightToeBase'],axis=0),axis=1);i=v.argmax()
        d=P['RightToeBase'][i+1]-P['RightToeBase'][i-1];hd=np.arctan2(d[0],d[2]);al=lambda k:((P['RightToeBase'][k]-P['LeftFoot'][k])*[np.sin(hd),0,np.cos(hd)]).sum()
        k=i
        while al(k)<.02:k+=1
        c=k-(al(k)-.02)/(al(k)-al(k-1));z=int(c);u=c-z;toe=P['RightToeBase'][z]*(1-u)+P['RightToeBase'][z+1]*u
        row=rows[[x[0] for x in index].index(n)];r=row[z]*(1-u)+row[z+1]*u;x0=a[:,0];rx0=g(a[:,0],.16)[0];rz0=g(a[:,2],.16)[0]
        # ball centre, .13 m past the toe joint, in the frame of the body
        bx=toe[0]+np.sin(hd)*.13-(r[0]+rx0);bz=toe[2]+np.cos(hd)*.13-(r[1]+rz0);h=r[2];kicks.append([n,round(starts[n][0]+c,3),round(bx*np.cos(h)-bz*np.sin(h),3),round(bx*np.sin(h)+bz*np.cos(h),3),round(float(hd-h),3)])
        print(kicks[-1],'speed',np.linalg.norm(row[z+1][:2]-row[z][:2])*30,'pre',[round(float(np.linalg.norm(row[max(0,z-j)][:2]-row[max(0,z-j-1)][:2])*30),1) for j in(6,12,18,24)])
    # Getting up starts from the captured pose nearest to the end of a dive.
    mirrorq=lambda a:np.concatenate([a[...,:1]*[-1],a[...,1:2],a[...,2:3]]+[a[...,3+4*(B.index(b.replace('Left','~').replace('Right','Left').replace('~','Right'))):7+4*(B.index(b.replace('Left','~').replace('Right','Left').replace('~','Right')))]*[1,-1,-1,1] for b in B],-1)
    _,E=fk(C['dive low'][-1:]);best=(9e9,)
    for n in('113_08',):
        a=C[n];o=int(trim.get(n,(0,0))[0]*30)
        for m in(0,1):
            _,G=fk(mirrorq(a) if m else a)
            for f in range(o,min(len(a),o+24),3):
                for y in np.arange(0,2*np.pi,.2):
                    u=np.array([0,np.sin(y/2),0,np.cos(y/2)]);e=sum(w*(1-abs((qm(u,G[b][f])*E[b][0]).sum())) for b,w in(('Hips',3),('Spine2',3),('Head',1),('LeftUpLeg',1),('RightUpLeg',1),('LeftLeg',1),('RightLeg',1),('LeftArm',.6),('RightArm',.6)))
                    if e<best[0]:best=(e,n,starts[n][0]+f-o,m,round(float(y),2),starts[n][0]+starts[n][1]-1)
    # Where the man whose shirt is pulled stands, seen from the man who pulls it.
    o=int(trim['18_05'][0]*30);ra=rows[[x[0] for x in index].index('18_05')][0];rb=rows[[x[0] for x in index].index('19_05')][0]
    w=[np.array([g(C[n][o:int(trim[n][1]*30),0],.16)[0],g(C[n][o:int(trim[n][1]*30),2],.16)[0]]) for n in('18_05','19_05')];e=w[1]-w[0];pair=[round(float(v),3) for v in(e[0]*np.cos(ra[2])-e[1]*np.sin(ra[2]),e[0]*np.sin(ra[2])+e[1]*np.cos(ra[2]),rb[2]-ra[2])];print('pair',pair)
    print('getup',best);apex={n:int(starts[n][0]+C[n][:,1].argmax()) for n in('16_03','13_39','127_21')};apex['124_06']=int(starts['124_06'][0]+C['124_06'][48:159,1].argmax())
    M=np.concatenate(rows);print(M.shape,np.abs(M).max(0)[:12].round(2))
    scale=np.array([1000]*2+[2000]+[4000]*9+[32767]*(M.shape[1]-12));Z=np.clip(np.round(M*scale),-32767,32767).astype('<i2')
    head=json.dumps({'bones':B,'fps':30,'width':M.shape[1],'clips':index,'kicks':kicks,'getup':best[2:],'apex':apex,'pair':pair,'moves':{n:list(starts[n]) for n in('slide','128_11','127_23','18_05','19_05')},'dives':[starts['dive low'][0],starts['dive high'][0]]}).encode();head+=b' '*((4-len(head)%4)%4)
    open(sys.argv[2],'wb').write(np.uint32(len(head)).tobytes()+head+Z.tobytes());print(len(Z.tobytes())/1e6,'MB')
