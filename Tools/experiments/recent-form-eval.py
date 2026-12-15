import numpy as np, pandas as pd
from math import exp,lgamma,log
D=pd.read_pickle('/tmp/exp/wf.pkl');LG=['Italy','England','Spain','Germany','France']
def poisson(Z,y,off):
    A=np.c_[np.ones(len(Z)),Z];b=np.zeros(A.shape[1]);R=np.eye(len(b))*1;R[0,0]=0
    for _ in range(25):
        mu=np.exp(off+A@b);H=A.T@(A*mu[:,None])+R;b+=np.linalg.solve(H,A.T@(y-mu)-R@b)
    return b,np.sqrt(np.diag(np.linalg.inv(H)))
fac=np.array([exp(lgamma(k+1)) for k in range(11)])
def outcome(lh,la):
    ph=np.exp(-lh)*lh**np.arange(11)/fac;pa=np.exp(-la)*la**np.arange(11)/fac;M=np.outer(ph,pa)
    h=np.tril(M,-1).sum();d=np.trace(M);return [h,d,1-h-d]
def rps(p,r):return sum((sum(p[:k+1])-(1 if r<=k else 0))**2 for k in range(2))/2
y=np.r_[D.hg,D.ag].astype(float);off=np.log(np.r_[D.eh,D.ea]);L=np.r_[D.lg,D.lg];n=len(D)
res=np.where(D.hg>D.ag,0,np.where(D.hg==D.ag,1,2))
def run(feats):
    if feats: Z=np.c_[tuple(np.r_[D[f+'_h'],D[f+'_a']] for f in feats)+tuple(np.r_[D[f+'_a'],D[f+'_h']] for f in feats)]
    else: Z=np.zeros((2*n,0))
    Z=Z-Z.mean(0) if Z.shape[1] else Z
    pred=np.zeros(2*n);out={}
    for lg in LG+([] ):
        tr,te=L!=lg,L==lg;b,_=poisson(Z[tr],y[tr],off[tr]);pred[te]=np.exp(off[te]+b[0]+Z[te]@b[1:])
    ll=np.zeros(n);rp=np.zeros(n)
    for i in range(n):
        p=outcome(pred[i],pred[i+n]);ll[i]=-log(p[res[i]]);rp[i]=rps(p,res[i])
    b,se=poisson(Z,y,off)
    return ll,rp,b[1:],se[1:],D.lg.values
base=run([])
print('base',base[0].mean().round(4),base[1].mean().round(4))
for feats in [['xiQ'],['xiG'],['xiT'],['xiQ','xiG'],['xiQ','xiT'],['miss0.7','xiQ']]:
    ll,rp,b,se,lgs=run(feats);d=ll-base[0];it=(lgs=='Italy')
    print(feats,'LL',ll.mean().round(4),'d',d.mean().round(4),'se',(d.std()/np.sqrt(n)).round(4),'RPS',rp.mean().round(4),'Ita dLL',d[it].mean().round(4),'coef',np.round(b,3),'se',np.round(se,3))
