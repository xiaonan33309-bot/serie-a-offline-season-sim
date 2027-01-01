"""Walking and running, from a stroll to a sprint, as strides that repeat.

The movement is captured (a man running freely). How far thighs, shins, trunk and arms go at each speed was
measured on 88 runs and 53 walks and slow jogs in broadcast pictures (SoccerNet game state recordings; no picture is kept here): footage.json holds those angles, in degrees, over twelve parts
of a stride that starts where the left thigh is furthest ahead of the right one. `aim` is what the figures are
given so that, filmed from the stand and measured the same way, they show those angles.
"""
import json,os
import numpy as np
HERE=os.path.dirname(os.path.abspath(__file__))
N=48                                   # frames to a stride
X=np.arange(N)/N*2*np.pi
def waves(t,h):return np.stack([np.ones_like(t)]+[f(k*t) for k in range(1,h+1) for f in(np.cos,np.sin)],1)
def smooth(y,h):
    # A closed curve through values spread over the stride: its first h waves.
    y=np.asarray(y,float);return waves(X,h)@np.linalg.lstsq(waves((np.arange(len(y))+.5)/len(y)*2*np.pi,h),y,rcond=None)[0]
def round_(y,s):
    k=np.exp(-((np.arange(N)+N//2)%N-N//2)**2/(2*s*s));return np.real(np.fft.ifft(np.fft.fft(y)*np.fft.fft(k/k.sum())))
class Runs:
    def __init__(self,t,targets=None):
        self.__dict__.update({k:t[k] for k in('fk','qm','qr','inv','B','Q0','g','rest','R')});self.F=targets or json.load(open(HERE+'/footage.json'))
    def stride(self,clips):
        # The mean stride of some captured runs and of their mirror images: turns of all bones at N moments.
        B=self.B;swap=[B.index(b.replace('Left','~').replace('Right','Left').replace('~','Right')) for b in B];got=[]
        for a in clips:
            P,Q=self.fk(a);t=np.arange(len(a))/30;v=np.stack([self.g(P['Hips'][:,i],.2) for i in(0,2)],1);d=v[-1]-v[0];h=np.arctan2(d[0],d[1]);fw=np.array([np.sin(h),0,np.cos(h)])
            thigh=lambda s:np.arctan2(((P[s+'Leg']-P[s+'UpLeg'])*fw).sum(1),-(P[s+'Leg']-P[s+'UpLeg'])[:,1]);w=thigh('Left')-thigh('Right')
            fit=lambda f:np.linalg.lstsq(waves(2*np.pi*f*t,1),w,rcond=None);f=min(np.linspace(.6,2.2,161),key=lambda f:fit(f)[1][0]);c=fit(f)[0];ph=2*np.pi*f*t-np.arctan2(c[2],c[1])
            q=a[:,3:].reshape(len(a),-1,4).copy();q[:,0]=self.qm(np.broadcast_to([0,np.sin(-h/2),0,np.cos(h/2)],q[:,0].shape),q[:,0]);side=(P['Hips'][:,0]-v[:,0])*np.cos(h)-(P['Hips'][:,2]-v[:,1])*np.sin(h)
            got+=[(ph,q,side),(ph+np.pi,q[:,swap]*np.array([1,-1,-1,1]),-side)]
        out=np.zeros((N,len(B),4));sway=np.zeros(N);ref=got[0][1][0]
        for i,x in enumerate(X):
            W=0
            for ph,q,s in got:
                w=np.exp(-(((ph-x+np.pi)%(2*np.pi)-np.pi)/.16)**2/2);out[i]+=(q*np.where((q*ref).sum(-1,keepdims=True)<0,-1,1)*w[:,None,None]).sum(0);sway[i]+=(s*w).sum();W+=w.sum()
            out[i]/=np.linalg.norm(out[i],axis=1,keepdims=True);sway[i]/=W
        return out,round_(sway-sway.mean(),2)
    def arms(self,a,late=None):
        """How the arms of a man filmed at a run go over one stride, collar bone to hand, as turns against the bone before.
        Where his legs are hidden, `late` is the moment of the stride at which his arms reach furthest ahead and back."""
        P,Q=self.fk(a);t=np.arange(len(a))/30;f=self.qr(self.qm(Q['Spine2'],self.inv(np.broadcast_to(self.Q0['Spine2'][0],(len(a),4)))),[0,0,1.]);f[:,1]=0;f/=np.linalg.norm(f,axis=1)[:,None]
        ahead=lambda p,c:((P[c]-P[p])*f).sum(1);hands=ahead('RightArm','RightHand')-ahead('LeftArm','LeftHand');fit=lambda w,f:np.linalg.lstsq(waves(2*np.pi*f*t,1),w,rcond=None)
        F=min(np.linspace(.35,2.8,246),key=lambda f:fit(hands,f)[1][0]);c=fit(hands,F)[0];mine=np.arctan2(c[2],c[1])
        if late is None:l=fit(ahead('LeftUpLeg','LeftLeg')-ahead('RightUpLeg','RightLeg'),F)[0];late=(mine-np.arctan2(l[2],l[1])+np.pi)%(2*np.pi)-np.pi
        ph=2*np.pi*F*t-mine+late;print('arms: strides a second',F.round(2),'late',np.degrees(late).round(),'strides seen',(t[-1]*F).round(2));out={}
        for part in('Shoulder','Arm','ForeArm','Hand'):
            i,j=(3+4*self.B.index(s+part) for s in('Left','Right'));flip=np.array([1,-1,-1,1]);q=np.concatenate([a[:,i:i+4],a[:,j:j+4]*flip]);p=np.concatenate([ph,ph+np.pi]);q=q*np.where(q@q[0]<0,-1,1)[:,None]
            r=np.zeros((N,4))
            for k,x in enumerate(X):w=np.exp(-(((p-x+np.pi)%(2*np.pi)-np.pi)/.17)**2/2);r[k]=(q*w[:,None]).sum(0)/w.sum()
            r=np.stack([smooth(r[:,c],5) for c in range(4)],1);r/=np.linalg.norm(r,axis=1)[:,None];out['Left'+part]=r;out['Right'+part]=np.roll(r,-(N//2),0)*flip
        return out,late
    def swing(self,a,v):
        """Puts the filmed arms on a stride at v m/s: those of a steady run up to about 5, those of a sprint from 8."""
        k=np.clip((v-4.6)/3.2,0,1);size=np.interp(v,[2.4,3.4,4.9,7.8],[.6,.8,1.08,1.35])
        for b,j in self.jog.items():
            s=self.sprint[b];s=s*np.where((s*j).sum(1)<0,-1,1)[:,None];q=j*(1-k)+s*k;q/=np.linalg.norm(q,axis=1)[:,None];m=q.mean(0);m/=np.linalg.norm(m);q=m*(1-size)+q*size;i=3+4*self.B.index(b);a[:,i:i+4]=q/np.linalg.norm(q,axis=1)[:,None]
    def at(self,v,stride,keep=0.,walk=False):
        """The stride at v m/s. `keep`: how much of the man's own way of moving arms and legs stays. Walking, one foot is always down."""
        fk,qm,inv,B,F=self.fk,self.qm,self.inv,self.B,self.F['walk'] if walk else self.F;small=min(1,v/F['speed'][0])**.5;q,sway=stride;T={k:smooth([np.interp(v,F['speed'],[c[i] for c in F['aim'][k]]) for i in range(12)],h) for k,h in dict(th=3,kn=4,ua=2,el=2,lean=0).items()}
        for k in('th','kn','ua') if walk else ():T[k]=T[k].mean()+(T[k]-T[k].mean())*small
        a=np.concatenate([np.zeros((N,3)),q.reshape(N,-1)],1);a[:,:3]=self.rest[0,:3];_,Q9=fk(a);col=lambda b:slice(3+4*B.index(b),7+4*B.index(b))
        def put(bone,w,P=None):
            # Turns a bone, as seen from outside, by w.
            _,Q=fk(a);w=qm(w,Q[bone]);a[:,col(bone)]=w if bone=='Hips' else qm(inv(Q[self.R['parent'][bone]]),w)
        def about(ax,deg):z=np.radians(np.broadcast_to(deg,N))/2;return np.concatenate([np.broadcast_to(ax,(N,3))*np.sin(z)[:,None],np.cos(z)[:,None]],1)
        X_=np.array([1.,0,0])
        def now(p,c):P,_=fk(a);d=P[c]-P[p];return np.degrees(np.arctan2(d[:,2],-d[:,1]))
        P,_=fk(a);d=P['LeftArm']+P['RightArm']-P['LeftUpLeg']-P['RightUpLeg'];more=T['lean']-np.degrees(np.arctan2(d[:,2],d[:,1])).mean()
        put('Hips',about(X_,more*.6));put('Spine1',about(X_,more*.4));
        # Shoulders turn against the hips, further than a man running indoors lets them (measured as well); the head stays level.
        Y=np.array([0,1.,0]);yaw=lambda b:(lambda f:np.degrees(np.arctan2(f[:,0],f[:,2])))(self.qr(qm(fk(a)[1][b],inv(np.broadcast_to(self.Q0[b][0],(N,4)))),[0,0,1.]))
        G=self.F;wave=np.cos(X-G['twist']['late']);hips,chest=(np.interp(v,G['speed'],G['twist'][k]) for k in('hips','chest'))
        if not walk:put('Hips',about(Y,-hips*wave-yaw('Hips')))
        for b,part in(('Spine',.35),('Spine1',.55),('Spine2',1.)) if not walk else ():put(b,about(Y,(chest*wave-yaw('Spine2'))*part))
        z=np.radians(G['nod']-6*walk)/2;level=qm(np.array([np.sin(z),0,0,np.cos(z)]),self.Q0['Head'][0]);h=fk(a)[1]['Head'];h=h*np.where(h@level<0,-1,1)[:,None]*.25+level*.75;a[:,col('Head')]=qm(inv(fk(a)[1]['Neck']),h/np.linalg.norm(h,axis=1)[:,None])
        for s,o in(('Left',0),('Right',N//2)):
            r=lambda k:np.roll(T[k],o)
            for bone,kid,want in((s+'UpLeg',s+'Leg',r('th')),(s+'Leg',s+'Foot',r('th')-r('kn')),(s+'Arm',s+'ForeArm',r('ua'))):put(bone,about(X_,-(want-now(bone,kid))*(1-keep)))
            # The elbow opens and shuts about its own hinge.
            P,_=fk(a);u=P[s+'ForeArm']-P[s+'Arm'];f=P[s+'Hand']-P[s+'ForeArm'];ax=np.cross(u,f);sn=np.linalg.norm(ax,axis=1);put(s+'ForeArm',about(ax/sn[:,None],(r('el')-np.degrees(np.arctan2(sn,(u*f).sum(1))))*(1-keep)))
        if not walk and hasattr(self,'jog'):self.swing(a,v)
        # When each foot carries him: from where it goes back over the grass as fast as he comes on.
        rate=np.interp(v,F['speed'],F['rate'])*small;hold=.62/rate if walk else np.interp(v,[2.5,3.5,5,7.5,9],[.25,.205,.16,.115,.1]);m=int(round(hold*rate*N));P,Q=fk(a);z=P['LeftFoot'][:,2]-P['Hips'][:,2];y=P['LeftFoot'][:,1]
        go=lambda j:(j+np.arange(m+1))%N;a0=min(range(N),key=lambda j:np.abs(z[go(j)]-z[go(j)].mean()+v*hold*(np.arange(m+1)/m-.5)).mean()+max(0,y[go(j)].mean()-y.min()-.06));on=np.zeros((N,2),bool);on[go(a0),0]=True;on[(go(a0)+N//2)%N,1]=True
        for i,s in enumerate(('Left','Right')):
            # On the grass the foot lies as it was captured; in the air it goes with the shin.
            w=np.clip(round_(on[:,i]*1.,2.2)*1.3,0,1)*.75+.25;A,B_=Q9[s+'Foot'],Q[s+'Foot'];A=A*np.where((A*B_).sum(1)<0,-1,1)[:,None];f=A*w[:,None]+B_*(1-w)[:,None];f/=np.linalg.norm(f,axis=1)[:,None];a[:,col(s+'Foot')]=qm(inv(fk(a)[1][s+'Leg']),f)
        # Height: carried by the foot that stands, thrown in between.
        P,Q=fk(a);low=np.stack([np.minimum((P[s+'Foot']+self.qr(qm(Q[s+'Foot'],inv(np.broadcast_to(self.Q0[s+'Foot'][0],(N,4)))),[0,-.115,-.05]))[:,1],P[s+'ToeBase'][:,1]-.02) for s in('Left','Right')],1);h=np.full(N,np.nan)
        for i in(0,1):h[on[:,i]]=np.fmax(h[on[:,i]],-low[on[:,i],i])
        i0=int(np.argmax(on[:,0]&~np.roll(on[:,0],1)));k=0
        while k<N:
            j=(i0+k)%N
            if not np.isnan(h[j]):k+=1;continue
            n=0
            while np.isnan(h[(j+n)%N]):n+=1
            p,e=h[j-1],h[(j+n)%N];dt=1/(rate*N)
            for c in range(n):x=(c+1)/(n+1);h[(j+c)%N]=p+(e-p)*x+4.9*(c+1)*(n-c)*dt*dt
            k+=n
        a[:,1]=self.rest[0,1]+round_(h,1.6);a[:,0]=sway;a[:,2]=0
        return a,on.astype(float),rate
