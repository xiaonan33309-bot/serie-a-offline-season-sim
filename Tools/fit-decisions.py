#!/usr/bin/env python3
"""Learn when real players shoot, whom they pass to and who runs at defenders (model.decisionModel).

Data
  IDSSE (Bassek et al. 2025, CC BY 4.0): events and full tracking of seven German matches,
    https://huggingface.co/datasets/pysport/idsse-data ; run Tools/fit-movement.py first, it fills CACHE_DIR.
  SkillCorner Open Data (MIT): dynamic events of 20 A-League matches, github.com/SkillCorner/opendata.

shot: the chance that a player on the ball shoots rather than passes, from the engine's own location xG,
  the nearest opponent and whether he is in the box (both sources, headers left out).
pass: a choice among all ten team-mates. The location terms (what the engine's pass network already
  knows) are fitted alongside but not used; only the terms that need opponents' positions are kept:
  the receiver's room, an opponent in the lane and very short passes. engine.js passOpenness mirrors them.
dribble: how much more often wide players carry the ball past an opponent, and how far players differ.

shift, outside, role, context, pass.scale, pass.risk and dribble.contested are calibration settings, not
fitted here: they were chosen on Tools/calibration-card.mjs so shots, goals and passes match Serie A.

  python3 Tools/fit-decisions.py XML_DIR CACHE_DIR SKILLCORNER_REPO [--write]    needs numpy, scipy, pandas
"""
import datetime as dt, glob, json, os, re, subprocess, sys, warnings
from multiprocessing import Pool
import numpy as np, pandas as pd
from scipy.optimize import minimize
warnings.filterwarnings('ignore')
XML, NPZ, SC = sys.argv[1:4]
MODEL = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'Touchline', 'Resources', 'model.json')
model = json.load(open(MODEL)); xgc = model['xg']

# --- every open-play pass and shot of the tracked matches, with all positions at the kick
clock=lambda s:dt.datetime.fromisoformat(s).timestamp()
def decisions(m):
    out=[]
    z=dict(np.load(f'{NPZ}/{m}.npz'))
    raw=glob.glob(f'{XML}/DFL_04*{m}.xml')[0]
    # start times of halves
    t0={}
    cur=None
    for g in subprocess.run(['grep','-A1','TeamId="BALL"',raw],capture_output=True,text=True).stdout.splitlines():
        a=re.search(r'GameSection="(\w+)"',g)
        if a: cur=a[1][0]
        b=re.search(r'N="(\d+)" T="([^"]+)"',g)
        if b: t0[cur]=clock(b[2])
    ev=open(glob.glob(f'{XML}/DFL_03*{m}.xml')[0]).read()
    for e in re.finditer(r'<Event (.*?)>(.*?)</Event>',ev,re.S):
        body=e[2];a=dict(re.findall(r'([\w-]+)="([^"]*)"',e[1]))
        k=re.search(r'<(Play|ShotAtGoal) ([^>]*)>',body)
        if not k: continue
        b=dict(re.findall(r'(\w+)="([^"]*)"',k[2]))
        if any(q in body or q in ev[max(0,e.start()-0):e.start()] for q in ('<CornerKick','<FreeKick','<GoalKick','<ThrowIn','<KickOff','<Penalty')): continue
        if k[1]=='ShotAtGoal' and (b.get('TakerSetup','').lower().find('penalty')>=0 or b.get('BuildUp','') in('directFreeKick',) ): continue
        t=clock(a['EventTime']);h='s' if t>=t0['s']-5 else 'f'
        ids=list(z[h+'_ids']);i0=int(round((t-t0[h])*5))
        who=b['Player']
        if who not in ids: continue
        j=ids.index(who);X,Y,B=z[h+'_X'],z[h+'_Y'],z[h+'_ball']
        # event clocks are loose: the kick is the last moment within -2..+2 s when the ball is at his feet
        r=np.arange(max(0,i0-12),min(len(B)-1,i0+12));d=np.hypot(X[r,j]-B[r,0],Y[r,j]-B[r,1])
        if not len(r) or not np.nanmin(d)<1.6: continue
        near=r[d<max(1.5,np.nanmin(d)+.3)];i=near[np.argmin(abs(near-i0))]
        while i+1<len(B) and np.hypot(X[i+1,j]-B[i+1,0],Y[i+1,j]-B[i+1,1])<1.5 and i-i0<15: i+=1
        team=z[h+'_team'];gk=z[h+'_gk'];tm=team[j];on=~np.isnan(X[i])
        kg=[q for q in range(len(ids)) if gk[q] and team[q]==tm];fl=np.nanmean(X[:,kg])>0
        f=(lambda x,y:np.array([52.5-x,34-y])) if fl else (lambda x,y:np.array([52.5+x,34+y]))
        me=f(X[i,j],Y[i,j]);mates=[q for q in range(len(ids)) if on[q] and team[q]==tm and q!=j];opp=[q for q in range(len(ids)) if on[q] and team[q]!=tm]
        out.append(dict(m=m,kind='shot' if k[1]!='Play' else 'pass',me=me,ball=f(*B[i]),head=b.get('TypeOfShot')=='head',mates=np.array([f(X[i,q],Y[i,q]) for q in mates]),mgk=[bool(gk[q]) for q in mates],opp=np.array([f(X[i,q],Y[i,q]) for q in opp]),ogk=[bool(gk[q]) for q in opp],
          to=mates.index(ids.index(b['Recipient'])) if b.get('Recipient') in ids and ids.index(b['Recipient']) in mates else -1,ok=b.get('Evaluation','').startswith('succ'),cross='<Cross' in body,high=b.get('Height')=='high',goal='SuccessfulShot' in body,xg=float(b.get('xG',0) or 0)))
    return out

def xg(x,y):
    dx=np.maximum(.15,105-x);dy=abs(y-34);z=xgc[0]+xgc[1]*np.hypot(dx,dy)/15+xgc[2]*np.arctan2(7.32*dx,dx*dx+dy*dy-3.66**2);return 1/(1+np.exp(-z))
def lane(a,b,o):
    # smallest distance of an opponent to the lane, relative to how far along it is
    d=b-a;L=np.hypot(*d)+1e-6;u=d/L;r=o-a;t=np.clip(r@u,0,L);q=np.hypot(*(r-t[:,None]*u).T);return (q/(1+.25*t))[t>1].min() if (t>1).any() else 5

def option_features(o,m,opp,gk):
    d=m-o;L=np.hypot(*d.T);oc=abs(o[1]-34);dc=abs(m[:,1]-34);ox=o[0]/105
    loc=np.c_[d[:,0]/10,d[:,0]/10*ox,abs(d[:,1])/10,L/10,(L/10)**2,L/10*ox,((m[:,0]>=88.5)&(dc<=20.16)),((o[0]>=65)&(oc>=18)&(m[:,0]>=88.5)&(dc<=14)),dc/34,np.maximum(0,-d[:,0])/10,np.maximum(0,-d[:,0])/10*ox,gk]
    sp=np.sqrt(((m[:,None]-opp[None])**2).sum(-1)).min(1);la=np.array([lane(o,q,opp) for q in m])
    near=np.exp(-L/5)
    opn=np.c_[np.minimum(sp,8)/8,np.exp(-sp/1.5),np.minimum(la,4)/4,np.exp(-la/.5),near]
    return loc.astype(float),opn
def choice_fit(Z,y,l=1.):
    def f(b):
        u=Z@b;m=u.max(1,keepdims=True);e=np.exp(u-m);p=e/e.sum(1,keepdims=True);n=len(y);g=(Z*p[...,None]).sum((0,1))-Z[np.arange(n),y].sum(0)
        return -(np.log(p[np.arange(n),y]+1e-12)).sum()+.5*l*(b@b),g+l*b
    return minimize(f,np.zeros(Z.shape[2]),jac=True,method='BFGS').x
def choice_test(Z,y,fold):
    s=0;t=0
    for k in np.unique(fold):
        b=choice_fit(Z[fold!=k],y[fold!=k]);u=Z[fold==k]@b;p=np.exp(u-u.max(1,keepdims=True));p/=p.sum(1,keepdims=True);yy=y[fold==k];s-=np.log(p[np.arange(len(yy)),yy]).sum();t+=(u.argmax(1)==yy).sum()
    return round(float(s/len(y)),4),round(float(t/len(y)),3)

def shot_features(a):
    L = np.log(a.xg.values/.12)
    return np.c_[np.ones(len(a)), L, L*L, np.exp(-np.minimum(a.sep.values, 6)/2), a.box.values.astype(float)]
def shot_fit(a):
    Z, y = shot_features(a), a.shot.values.astype(float)
    return minimize(lambda b: (np.logaddexp(0, Z@b)-y*(Z@b)).sum()+.1*(b[1:]**2).sum(), np.zeros(5), method='BFGS').x
if __name__ == '__main__':
    MS = [p[-10:-4] for p in sorted(glob.glob(f'{NPZ}/*.npz'))]
    with Pool(4) as pool: E = [e for q in pool.map(decisions, MS) for e in q if not e['head']]
    for e in E: e['opp'], e['ogk'], e['mgk'] = np.array(e['opp']), np.array(e['ogk'], bool), np.array(e['mgk'], bool)
    d = pd.concat([pd.read_csv(f, low_memory=False).assign(m=os.path.basename(f)[:7]) for f in sorted(glob.glob(f'{SC}/data/matches/*/*_dynamic_events.csv'))])
    # shots
    p = d[(d.event_type=='player_possession')&d.end_type.isin(['shot','pass'])&(d.is_header!=True)&d.separation_end.notna()]
    A = pd.concat([pd.DataFrame(dict(x=p.x_end+52.5, y=p.y_end+34, sep=p.separation_end, shot=p.end_type=='shot', m=p.m)),
        pd.DataFrame([dict(x=e['me'][0], y=e['me'][1], sep=np.hypot(*(e['opp'][~e['ogk']]-e['me']).T).min(), shot=e['kind']=='shot', m=e['m']) for e in E])]).reset_index(drop=True)
    A['xg'] = xg(A.x.values, A.y.values); A['box'] = (A.x>=88.5)&(abs(A.y-34)<=20.16); A = A[A.x>70]
    names = sorted(A.m.unique()); part = A.m.map({m: i%5 for i, m in enumerate(names)}).values; ours = base = 0
    for g in range(5):
        k = part==g; z = shot_features(A[k])@shot_fit(A[~k]); y = A[k].shot.values; q = A[~k].shot.mean()
        ours += (np.logaddexp(0, z)-y*z).sum(); base -= (y*np.log(q)+(1-y)*np.log(1-q)).sum()
    shot = shot_fit(A); print(f'shots: {len(A)} decisions, {A.shot.sum()} shots, held-out log loss {ours/len(A):.3f} (constant rate {base/len(A):.3f})', shot.round(3))
    # passes
    R = [e for e in E if e['kind']=='pass' and e['to']>=0 and len(e['mates'])==10]
    L, O = map(np.array, zip(*[option_features(e['me'], e['mates'], e['opp'], e['mgk']) for e in R])); y = np.array([e['to'] for e in R])
    fold = np.array([MS.index(e['m']) for e in R]); Z = np.concatenate([L, O], -1)
    print('passes', len(R), 'held-out [log loss, exact receiver]: location', choice_test(L, y, fold), 'with openness', choice_test(Z, y, fold))
    opened = choice_fit(Z, y)[12:]; print(opened.round(2))
    # take-ons
    q = d[(d.event_type=='player_possession')&(d.x_end>0)&(d.player_position!='GK')].copy(); q['ot'] = (q.n_opponents_overtaken.fillna(0)>0)&(q.carry==True); q['w'] = q.y_end.abs()>14
    wide = float(np.log(q[q.w].ot.mean()/q[~q.w].ot.mean())); q['e'] = q.groupby(['w','third_start']).ot.transform('mean')
    g = q.groupby('player_name').agg(n=('ot','size'), k=('ot','sum'), e=('e','sum')); g = g[g.e>=3]
    skill = float(np.sqrt(max(0, ((g.k-g.e)**2-g.e*(1-g.e/g.n)).sum()/(g.e**2).sum()))); print('take-ons: wide', round(wide, 2), 'between players', round(skill, 2))
    if '--write' in sys.argv:
        D = model['decisionModel']; D['shot']['coef'] = [round(float(v), 3) for v in shot]; D['pass']['coef'] = [round(float(v), 2) for v in opened]
        D['dribble'].update(wide=round(wide, 2), skill=round(skill, 2)); json.dump(model, open(MODEL, 'w'), separators=(',', ':'), ensure_ascii=False)
