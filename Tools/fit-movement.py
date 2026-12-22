#!/usr/bin/env python3
"""Learn how players move without the ball, for the live pitch (model.movementModel).

Data: the IDSSE set (Bassek et al. 2025, Scientific Data 12:195, CC BY 4.0): seven complete
Bundesliga and 2. Bundesliga matches, all 22 players and the ball at 25 frames a second.
  https://huggingface.co/datasets/pysport/idsse-data  (DFL_02_01*.xml and DFL_04_03*.xml)

Every stretch with the same 22 players is laid on the app's formation slots (minimum-cost
assignment of average positions). A linear model then gives a player's velocity over the next
second from the ball, his slot, his own speed, how long his side has had the ball, the nearest
opponent and team-mate and the offside line: one row per group (CB FB CM WM ST WF) and phase
(attack, defence). engine.js movementStep mirrors feat().

Checked leaving one match out: positions are rolled forward from real starting points with only
the ball, possession and opponents given, and compared with where the players really went.

`variation` is not fitted here: scale (.8) and shared (.6) were set so that simulated matches have
the real spread of line depth, team length, offside share and pace (Tests/replay-pitch.test.mjs).

  python3 Tools/fit-movement.py XML_DIR CACHE_DIR [--write]      needs numpy and scipy
"""
import glob, json, os, re, sys
from multiprocessing import Pool
import numpy as np
from scipy.optimize import linear_sum_assignment
XML, NPZ = sys.argv[1], sys.argv[2]
MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'Touchline', 'Resources', 'model.json')

# --- XML to 5 Hz arrays, one file per match
fr=re.compile(rb'<Frame N="(\d+)" [^>]*?X="([-\d.]+)" Y="([-\d.]+)"')
bl=re.compile(rb'BallPossession="(\d)" BallStatus="(\d)"')
def one(p):
    m=p.split('MAT-')[1][:6];info=open(glob.glob(f'{XML}/DFL_02*{m}.xml')[0]).read()
    teams={}
    for t in re.finditer(r'<Team (.*?)>(.*?)</Team>',info,re.S):
        a=dict(re.findall(r'(\w+)="([^"]*)"',t[1]))
        for q in re.findall(r'<Player ([^>]*)/>',t[2]):
            b=dict(re.findall(r'(\w+)="([^"]*)"',q));teams[b['PersonId']]=(0 if a['Role']=='home' else 1,b.get('PlayingPosition',''),a['LineUp'],a['TeamId'],b.get('Starting'))
    out={};cur=None;sets={}
    for line in open(p,'rb'):
        if line.startswith(b'<Frame N'):
            if cur is None: continue
            g=fr.match(line);n=int(g[1])
            if n%5: continue
            row=(n,float(g[2]),float(g[3]))
            if cur[1]=='BALL':
                b=bl.search(line);row+=(int(b[1]),int(b[2]))
            sets[cur].append(row)
        elif line.startswith(b'<FrameSet'):
            a=dict(re.findall(r'(\w+)="([^"]*)"',line.decode()))
            k='BALL' if a['TeamId']=='BALL' else a['PersonId']
            cur=None if k!='BALL' and k not in teams else (a['GameSection'],k)
            if cur: sets[cur]=[]
    res={}
    for h in ('firstHalf','secondHalf'):
        b=np.array(sets[(h,'BALL')]);n0=b[0,0];T=len(b);ids=[k[1] for k in sets if k[0]==h and k[1]!='BALL']
        X=np.full((T,len(ids)),np.nan,np.float32);Y=X.copy()
        for j,i in enumerate(ids):
            a=np.array(sets[(h,i)]);t=((a[:,0]-n0)/5).astype(int);ok=(t>=0)&(t<T);X[t[ok],j]=a[ok,1];Y[t[ok],j]=a[ok,2]
        for k,v in dict(X=X,Y=Y,ball=b[:,1:3],poss=b[:,3]-1,alive=b[:,4],ids=ids,team=[teams[i][0] for i in ids],gk=[teams[i][1]=='TW' for i in ids],pos=[teams[i][1] for i in ids],lineup=[teams[i][2] for i in ids]).items(): res[h[0]+'_'+k]=np.array(v)
    np.savez_compressed(f'{NPZ}/{m}.npz',**res)
    return m

# --- stretches laid on the app's slots, in each side's own direction
F={'4-3-3':[('DF',4,.26),('MF',3,.50),('FW',3,.73)],'4-4-2':[('DF',4,.26),('MF',4,.50),('FW',2,.74)],'3-5-2':[('DF',3,.25),('MF',5,.50),('FW',2,.74)],'4-2-3-1':[('DF',4,.25),('MF',2,.42),('MF',3,.62),('FW',1,.77)],'3-4-3':[('DF',3,.25),('MF',4,.49),('FW',3,.74)],'4-2-2-2':[('DF',4,.25),('MF',2,.43),('MF',2,.62),('FW',2,.75)],'4-1-3-2':[('DF',4,.25),('MF',1,.39),('MF',3,.55),('FW',2,.75)],'3-4-1-2':[('DF',3,.25),('MF',4,.48),('MF',1,.63),('FW',2,.75)],'3-1-4-2':[('DF',3,.25),('MF',1,.38),('MF',4,.53),('FW',2,.75)]}
def slots(s): return [(r,x*105,(i+1)*68/(n+1)) for r,n,x in F[s] for i in range(n)]
LU={'3-3-2-2':['3-1-4-2','3-5-2'],'4-3-3 Double-6':['4-2-3-1','4-3-3'],'4-4-2 Double-6 offensive Outliner':['4-4-2','4-2-2-2']}
G=['CB','FB','CM','WM','ST','WF']
def group(role,y):
    w=abs(y-34)/34
    if role=='DF': return 'FB' if w>.5 else 'CB'
    if role=='MF': return 'WM' if w>.45 else 'CM'
    return 'WF' if w>.3 else 'ST'
def load(m):
    """segments: list of dict(att/def oriented) at 5 Hz: for each team T: P (T,10,2) own direction, B ball, O opp outfield(T,10,2), GK opp, mine(poss), slots"""
    z=np.load(f'{NPZ}/{m}.npz');out=[]
    for h in 'fs':
        X,Y=z[h+'_X']+52.5,z[h+'_Y']+34;b=z[h+'_ball']+[52.5,34];poss=z[h+'_poss'];al=z[h+'_alive']==1;team=z[h+'_team'];gk=z[h+'_gk'];lu=z[h+'_lineup']
        on=~np.isnan(X)
        # keeper direction
        for t in (0,1):
            k=np.where((team==t)&gk)[0];flip=np.nanmean(X[:,k])>52.5
            o=np.where(team!=t)[0];me=np.where((team==t)&~gk)[0];og=[j for j in o if gk[j]];oo=[j for j in o if not gk[j]]
            key=np.array([hash(r.tobytes()) for r in on[:,np.r_[me,oo]]])
            cuts=np.r_[0,np.where(np.diff(key)!=0)[0]+1,len(key)]
            for a,c in zip(cuts[:-1],cuts[1:]):
                if c-a<5*240: continue
                mi=[j for j in me if on[a,j]];oi=[j for j in oo if on[a,j]]
                if len(mi)!=10 or len(oi)!=10: continue
                s=slice(a,c);fx=lambda v:105-v if flip else v;fy=lambda v:68-v if flip else v
                P=np.stack([fx(X[s][:,mi]),fy(Y[s][:,mi])],-1);O=np.stack([fx(X[s][:,oi]),fy(Y[s][:,oi])],-1)
                g=[j for j in og if on[a,j]][0];K=np.stack([fx(X[s][:,g]),fy(Y[s][:,g])],-1)
                B=np.stack([fx(b[s,0]),fy(b[s,1])],-1);live=al[s]
                mean=P[live].mean(0);l=lu[mi[0]];best=None
                for f in LU.get(l,[l]):
                    S=np.array([[q[1],q[2]] for q in slots(f)])
                    A=(mean-mean.mean(0))/mean.std(0);C=(S-S.mean(0))/S.std(0)
                    cost=((A[:,None]-C[None])**2).sum(-1);r,cc=linear_sum_assignment(cost)
                    if best is None or cost[r,cc].sum()<best[0]: best=(cost[r,cc].sum(),f,cc)
                sl=[slots(best[1])[j] for j in best[2]]
                out.append(dict(match=m,half=h,team=t,P=P.astype(np.float32),O=O.astype(np.float32),K=K,B=B,live=live,att=poss[s]==t,slots=sl,shape=best[1],fit=best[0]))
    return out
def matches(): return [p[-10:-4] for p in sorted(glob.glob(f'{NPZ}/*.npz'))]

# --- the model
gi={g:i for i,g in enumerate(G)}
def prepare(s):
    k=np.arange(0,len(s['P']),5)          # 1 Hz, positions smoothed over .6 s
    sm=lambda a:(np.roll(a,1,0)+a+np.roll(a,-1,0))/3
    s['p']=sm(s['P'])[k][1:-1].astype(float);s['o']=sm(s['O'])[k][1:-1].astype(float);s['kx']=s['K'][k,0][1:-1];s['b']=s['B'][k][1:-1];s['a']=s['att'][k][1:-1];s['l']=s['live'][k][1:-1]
    s['sx']=np.array([q[1] for q in s['slots']]);s['sy']=np.array([q[2] for q in s['slots']]);s['g']=np.array([gi[group(q[0],q[2])] for q in s['slots']])
    ch=np.r_[True,np.diff(s['a'].astype(int))!=0];st=np.maximum.accumulate(np.where(ch,np.arange(len(ch)),0));s['age']=(np.arange(len(ch))-st).astype(float)
def feat(p,v,b,att,age,sx,sy,o,kx,use=('mark','mate','line')):
    """p,v: (N,10,2) now; b (N,2) ball a second later; o (N,10,2) opponents now. -> X (N,10,Fx), Y (N,10,Fy)"""
    n=len(p);bx=((b[:,0]-52.5)/52.5)[:,None]*np.ones(10);by=((b[:,1]-34)/34)[:,None]*np.ones(10);w=((sy-34)/34)[None]*np.ones((n,1));one=np.ones((n,10));q=np.exp(-age/4)[:,None]*one
    dx=(p[...,0]-sx)/10;dy=(p[...,1]-sy)/10
    X=[one,bx,bx**2,bx**3,by**2,w*by,w*by*bx,w*w,dx,v[...,0],q,q*bx]
    Y=[w,by,w*bx,by*bx,w*by*by,by**3,w*bx**2,by*bx*bx,dy,v[...,1],q*w,q*by]
    # the ball close by draws a player to it
    ex,ey=b[:,None,0]-p[...,0],b[:,None,1]-p[...,1];d=np.sqrt(ex**2+ey**2);k=np.exp(-d/8);X.append(k*ex/5);Y.append(k*ey/5)
    def pull(q,skip):
        r=q[:,None]-p[:,:,None];d=np.sqrt((r**2).sum(-1))
        if skip: d=d+np.eye(10)*1e3
        j=d.argmin(2);dd=np.take_along_axis(d,j[...,None],2)[...,0];rr=np.take_along_axis(r,j[...,None,None],2)[:,:,0];return rr*np.exp(-dd/6)[...,None]/3
    if 'mark' in use: r=pull(o,False);X+=[r[...,0],np.exp(-0*q)*0+np.sqrt((r**2).sum(-1))];Y.append(r[...,1])
    if 'mate' in use: r=pull(p,True);X.append(r[...,0]);Y.append(r[...,1])
    if 'line' in use:
        line=np.maximum(np.maximum(52.5,b[:,0]),np.sort(np.c_[o[:,:,0],kx],1)[:,-2])[:,None]-p[...,0]
        X+=[np.clip(line,0,15)/15,np.clip(-line,0,8)/8]
    return np.stack(X,-1),np.stack(Y,-1)
def data(ms,use):
    out=[]
    for s in D:
        if s['match'] not in ms: continue
        p,l=s['p'],s['l'];t=np.arange(1,len(p)-1);t=t[l[t-1]&l[t]&l[t+1]&(s['a'][t]==s['a'][t+1])]
        v=p[t]-p[t-1];X,Y=feat(p[t],v,s['b'][t+1],s['a'][t],s['age'][t],s['sx'],s['sy'],s['o'][t],s['kx'][t],use)
        nv=p[t+1]-p[t];out.append((X,Y,nv,np.repeat(s['a'][t][:,None],10,1),np.repeat(s['g'][None],len(t),0)))
    return out
def ols(A,y,l=3e-4):
    sc=A.std(0);sc[sc<1e-6]=1;R=l*len(y)*np.diag(sc**2);R[0,0]*=.01 if A[:,0].std()<1e-9 else 1;return np.linalg.solve(A.T@A+R+1e-9*np.eye(len(R)),A.T@y)
def fit(ms,use):
    d=data(ms,use);X,Y,nv,a,g=[np.concatenate([q[i].reshape(-1,*q[i].shape[2:]) for q in d]) for i in range(5)];M={}
    for ph in (1,0):
        for i in range(6):
            k=(a==(ph==1))&(g==i);cx,cy=ols(X[k],nv[k,0]),ols(Y[k],nv[k,1]);M[ph,i]=(cx,cy,(nv[k,0]-X[k]@cx).std(),(nv[k,1]-Y[k]@cy).std())
    return M
def step(M,s,p,v,t,use):
    X,Y=feat(p,v,s['b'][t+1],s['a'][t],s['age'][t],s['sx'],s['sy'],s['o'][t],s['kx'][t],use);nv=np.empty_like(p)
    for ph in (1,0):
        r=s['a'][t]==(ph==1)
        for j in range(10): m=M[ph,s['g'][j]];nv[r,j,0]=X[r,j]@m[0];nv[r,j,1]=Y[r,j]@m[1]
    sp=np.sqrt((nv**2).sum(-1,keepdims=True));return nv*np.minimum(1,8.5/np.maximum(sp,1e-6))
def roll(M,ms,use,hs=(1,3,5,10,20,40)):
    E={h:[] for h in hs};Z={h:[] for h in hs}
    for s in D:
        if s['match'] not in ms: continue
        T=len(s['p']);t0=np.arange(1,T-max(hs)-1,7);t0=t0[[s['l'][a-1:a+max(hs)+1].mean()>.97 for a in t0]] if 1 else t0
        if not len(t0): continue
        p=s['p'][t0];v=p-s['p'][t0-1]
        for h in range(1,max(hs)+1):
            v=step(M,s,p,v,t0+h-1,use);p=np.clip(p+v,[.5,.5],[104.5,67.5])
            if h in hs: E[h].append(((p-s['p'][t0+h])**2).sum(-1).ravel());Z[h].append(((s['p'][t0]-s['p'][t0+h])**2).sum(-1).ravel())
    return E,Z
USE = ('mark', 'mate', 'line')
if __name__ == '__main__':
    os.makedirs(NPZ, exist_ok=True)
    todo = [p for p in glob.glob(f'{XML}/DFL_04*.xml') if not os.path.exists(f"{NPZ}/{p.split('MAT-')[1][:6]}.npz")]
    with Pool(4) as pool:
        for m in pool.imap_unordered(one, todo): print('read', m, flush=True)
    MS = matches(); D = [s for m in MS for s in load(m)]
    for s in D: prepare(s)
    err = {}
    for m in MS:
        moved, still = roll(fit([q for q in MS if q != m], USE), [m], USE)
        for h in moved: err.setdefault(h, ([], [])); err[h][0].extend(moved[h]); err[h][1].extend(still[h])
    rms = lambda v: round(float(np.sqrt(np.concatenate(v).mean())), 2)
    check = {str(h): [rms(a), rms(b)] for h, (a, b) in err.items()}
    print('held-out error in metres after h seconds [model, standing still]:', check)
    M = fit(MS, USE); r = lambda v: [float(f'{x:.4g}') for x in v]
    rows = {('attack' if ph else 'defence'): {G[g]: {'x': r(M[ph, g][0]), 'y': r(M[ph, g][1]), 'sd': r(M[ph, g][2:4])} for g in range(6)} for ph in (1, 0)}
    model = json.load(open(MODEL)); old = model.get('movementModel', {})
    model['movementModel'] = {'version': 1, 'variation': old.get('variation', {'scale': .8, 'shared': .6, 'persist': .42}), **rows,
        'heldOut': check, 'source': 'DFL/Sportec tracking via IDSSE (Bassek et al. 2025), CC BY 4.0'}
    if '--write' in sys.argv: json.dump(model, open(MODEL, 'w'), separators=(',', ':'), ensure_ascii=False)
