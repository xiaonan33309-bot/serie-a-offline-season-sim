# per player-match table: minutes, start, shots xG, goals, assists, key passes (walk-forward features built later)
import numpy as np, pandas as pd, sys
WY='/tmp/wy'
for lg in ['Italy','England','Spain','Germany','France']:
    e=pd.read_csv(f'{WY}/events_{lg}.csv.gz',dtype={'role':str,'tags':str})
    e=e[e.player>0].copy()
    e['t']=e.sec+np.where(e.period=='2H',2700,0)
    g=e.groupby(['match','team','player']).agg(first=('t','min'),last=('t','max'),role=('role','first')).reset_index()
    rows=[]
    for (mt,tm),d in g.groupby(['match','team']):
        d=d.sort_values('first'); gk=list(d[d.role=='GK'].player[:1])
        xi=set(gk+[p for p in d.player if p not in gk][:11-len(gk)])
        for r in d.itertuples():
            st=r.player in xi
            rows.append((mt,tm,r.player,r.role,st,max(1,(min(r.last,5700)-(0 if st else r.first))/60)))
    P=pd.DataFrame(rows,columns=['match','team','player','role','start','mins'])
    tags=e.tags.fillna('')
    shot=(e.event==10)
    e['goal']=shot & tags.str.contains(r'(^| )101( |$)')
    e['assist']=tags.str.contains(r'(^| )301( |$)')
    e['key']=tags.str.contains(r'(^| )302( |$)')
    # shot geometry (x1,y1 0-100 attacking)
    x=(100-e.x1)*1.05; y=(e.y1-50)*.68
    e['dist']=np.hypot(x,y); e['ang']=np.arctan2(7.32*x,(x**2+y**2-(7.32/2)**2).clip(lower=1e-6))
    e['head']=tags.str.contains(r'(^| )403( |$)')
    S=e[shot][['match','team','player','dist','ang','head','goal']]
    K=e[(e.event==8)][['match','team','player','assist','key']]
    S.to_pickle(f'/tmp/exp/S_{lg}.pkl'); K.groupby(['match','team','player'])[['assist','key']].sum().reset_index().to_pickle(f'/tmp/exp/K_{lg}.pkl'); P.to_pickle(f'/tmp/exp/P_{lg}.pkl')
    print(lg,len(P),len(S),flush=True)
