import numpy as np, pandas as pd, json, sys
from math import exp, lgamma, log
sys.path.insert(0,'/tmp/exp')
WY='/tmp/wy'; LG=['Italy','England','Spain','Germany','France']
# xG model: logistic on dist, angle, header across all leagues
S=pd.concat([pd.read_pickle(f'/tmp/exp/S_{l}.pkl') for l in LG])
X=np.c_[np.ones(len(S)),S.dist,np.log(S.dist+1),S.ang,S['head'].astype(float)];y=S.goal.astype(float).values
b=np.zeros(X.shape[1])
for _ in range(30):
    p=1/(1+np.exp(-X@b));H=X.T@(X*(p*(1-p))[:,None])+1e-6*np.eye(len(b));b+=np.linalg.solve(H,X.T@(y-p))
def xg(D):return 1/(1+np.exp(-(np.c_[np.ones(len(D)),D.dist,np.log(D.dist+1),D.ang,D['head'].astype(float)]@b)))
def forecasts(ml):
    teams=sorted(set(ml.home)|set(ml.away));ix={t:i for i,t in enumerate(teams)};n=len(teams);X,y=[],[]
    for r in ml.itertuples():
        for att,dfn,home,goals in ((r.home,r.away,1,r.homeScore),(r.away,r.home,0,r.awayScore)):
            x=np.zeros(2*n+2);x[0]=1;x[1]=home;x[2+ix[att]]=1;x[2+n+ix[dfn]]=1;X.append(x);y.append(goals)
    X,y=np.array(X),np.array(y,float);R=np.eye(X.shape[1]);R[0,0]=R[1,1]=0
    def fit(mask,b):
        b=b.copy()
        for _ in range(8):
            mu=np.exp(X[mask]@b);b+=np.linalg.solve(X[mask].T@(X[mask]*mu[:,None])+R,X[mask].T@(y[mask]-mu)-R@b)
        return b
    full=fit(np.ones(len(y),bool),np.zeros(X.shape[1]));out={}
    for k,r in enumerate(ml.itertuples()):
        mask=np.ones(len(y),bool);mask[2*k:2*k+2]=False;bb=fit(mask,full);out[r.match]=(exp(X[2*k]@bb),exp(X[2*k+1]@bb))
    return out
DEC=[1,.9,.8,.7,.6,.5]
rows=[]
for lg in LG:
    m=pd.read_csv(f'{WY}/matches_{lg}.csv.gz').sort_values(['date','match']);P=pd.read_pickle(f'/tmp/exp/P_{lg}.pkl')
    Sx=pd.read_pickle(f'/tmp/exp/S_{lg}.pkl');Sx['xg']=xg(Sx);K=pd.read_pickle(f'/tmp/exp/K_{lg}.pkl')
    G=P.merge(Sx.groupby(['match','team','player']).xg.sum().reset_index(),how='left').merge(K,how='left').fillna({'xg':0,'assist':0,'key':0})
    G['xgi']=G.xg+.12*G.key
    G=G.merge(Sx.groupby(['match','team','player']).goal.sum().reset_index(),how='left').fillna({'goal':0});G['ga']=G.goal+G.assist
    fc=forecasts(m)
    state={}  # team -> dict player -> [mins by decay..., xgi, mins_total, recent list]
    def side(t,mt):
        st=state.setdefault(t,{'p':{},'n':0})
        d=G[(G.match==mt)&(G.team==t)];xi=set(d[d.start].player)
        f={}
        if st['n']>=3:
            for j,dc in enumerate(DEC):
                mins={p:v['m'][j] for p,v in st['p'].items()};tot=sum(mins.values())
                reg=sorted(mins,key=mins.get,reverse=True)[:11]
                f[f'miss{dc}']=sum(11*mins[p]/tot for p in reg if p not in xi)
            # attacking share of missing regulars (season, decay 1): xGI share x 11 among regulars by minutes
            mins={p:v['m'][0] for p,v in st['p'].items()};reg=sorted(mins,key=mins.get,reverse=True)[:11]
            xt=sum(v['x'] for v in st['p'].values())+1e-9
            f['missAtt']=sum(11*st['p'][p]['x']/xt for p in reg if p not in xi)
            # XI quality: shrunk xGI/90 of the eleven vs the regular eleven
            q=lambda p:(st['p'][p]['x']+.15*5)/(st['p'][p]['m'][0]/90+5) if p in st['p'] else .15
            qg=lambda p:(st['p'][p]['g']+.12*5)/(st['p'][p]['m'][0]/90+5) if p in st['p'] else .12
            f['xiG']=sum(qg(p) for p in xi)-sum(qg(p) for p in reg)
            tr=lambda p:st['p'][p]['m'][0] if p in st['p'] else 0
            f['xiT']=(sum(tr(p) for p in xi)-sum(tr(p) for p in reg))/max(1,sum(tr(p) for p in reg))*11
            f['xiQ']=sum(q(p) for p in xi)-sum(q(p) for p in reg)
            # recent form of the XI: last-3 xGI/90 minus season xGI/90 (players with recent mins)
            fs=[]
            for p in xi:
                v=st['p'].get(p)
                if v and len(v['r'])>=3:
                    rx=sum(a for a,_ in v['r'][-3:]);rm=sum(b for _,b in v['r'][-3:])
                    if rm>90: fs.append(rx/rm*90-(v['x']+.75)/(v['m'][0]/90+5))
            f['form']=sum(fs)
            f['rust']=sum(1 for p in xi if p in st['p'] and (len(st['p'][p]['last'])==0 or st['n']-st['p'][p]['last'][-1]>3))
        return f,d
    def update(t,d):
        st=state[t];st['n']+=1
        for p,v in st['p'].items():
            v['m']=[x*dc for x,dc in zip(v['m'],DEC)]
        for r in d.itertuples():
            v=st['p'].setdefault(r.player,{'m':[0]*len(DEC),'x':0,'g':0,'r':[],'last':[]})
            v['m']=[x+r.mins for x in v['m']];v['x']+=r.xgi;v['g']+=r.ga;v['r'].append((r.xgi,r.mins));v['last'].append(st['n'])
    for r in m.itertuples():
        fh,dh=side(r.home,r.match);fa,da=side(r.away,r.match)
        if fh and fa and len(dh) and len(da):rows.append(dict(lg=lg,eh=fc[r.match][0],ea=fc[r.match][1],hg=r.homeScore,ag=r.awayScore,**{k+'_h':v for k,v in fh.items()},**{k+'_a':v for k,v in fa.items()}))
        update(r.home,dh);update(r.away,da)
D=pd.DataFrame(rows);D.to_pickle('/tmp/exp/wf.pkl');print(len(D))
