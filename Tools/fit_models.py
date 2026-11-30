"""Fit the on-device Italian xG, expected-threat and team-strength priors. Requires numpy."""
from pathlib import Path
import datetime as dt
import hashlib
import io
import json
import math
import sys
import urllib.request
import zipfile
from zoneinfo import ZoneInfo
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".cache" / "training"
CACHE.mkdir(parents=True, exist_ok=True)
def download(url, name):
    path = CACHE / name
    if not path.exists():
        req = urllib.request.Request(url, headers={"User-Agent":"Touchline-Model-Research/0.1"})
        with urllib.request.urlopen(req,timeout=65) as response:
            data=response.read()
        path.write_bytes(data)
    return path
def figfile(article, prefix):
    meta=json.loads(download("https://api.figshare.com/v2/articles/"+str(article),prefix+"-meta.json").read_bytes())
    doc=meta["files"][0]
    path=download(doc["downloadUrl"] if "downloadUrl" in doc else doc["download_url"],doc["name"])
    if hashlib.md5(path.read_bytes()).hexdigest()!=doc["computed_md5"]:
        raise ValueError("Figshare checksum mismatch: "+doc["name"])
    with zipfile.ZipFile(path) as z:
        name=next(x for x in z.namelist() if x.lower().endswith(prefix.lower()+"_italy.json") and not x.startswith("__MACOSX"))
        with z.open(name) as fp:return json.load(fp)
def cell(loc):return min(7,int(loc["y"]*8/100))*12+min(11,int(loc["x"]*12/100))
def features(x,y,header):
    dx=max(.15,105-x); dy=abs(y-34)
    return [1, math.hypot(dx,dy)/15,math.atan2(7.32*dx,dx*dx+dy*dy-3.66**2),float(header)]
def sig(x):return 1/(1+np.exp(-np.clip(x,-35,35)))
def fit_actions():
    matches=figfile(7770422,"matches")
    order=sorted(matches,key=lambda m:m["dateutc"]);training={m["wyId"] for m in order[:300]}
    events=figfile(7770599,"events")
    xs=[[],[]];ys=[[],[]]; shots=np.zeros(96); goals=np.zeros(96); moves=np.zeros(96); transitions=np.zeros((96,96))
    for e in events:
        if not e["positions"]:continue
        p=e["positions"][0]; idx=cell(p); typ=e["eventName"]; tags={v["id"] for v in e["tags"]}
        hold=int(e["matchId"] not in training)
        if typ=="Shot":
            goal=int(101 in tags);xs[hold].append(features(p["x"]*1.05,p["y"]*.68,403 in tags));ys[hold].append(goal)
            if not hold:shots[idx]+=1;goals[idx]+=goal
        elif not hold and typ=="Pass":
            moves[idx]+=1
            if 1801 in tags and len(e["positions"])>1:transitions[idx,cell(e["positions"][-1])]+=1
    x,y=np.array(xs[0]),np.array(ys[0]);w=np.zeros(x.shape[1])
    for _ in range(24):
        p=sig(x@w);reg=np.array([.001,.1,.1,.1]);deriv=x.T@(y-p)-reg*w
        step=np.linalg.solve(x.T@((p*(1-p))[:,None]*x)+np.diag(reg),deriv);w+=step
        if max(abs(step))<1e-8:break
    v=sig(np.array(xs[1])@w);test=np.array(ys[1]);brier=lambda a:float(np.mean((a-test)**2))
    # socceraction's successful move transition is divided by all moves, including failures.
    base=(goals+0.5*y.mean())/(shots+moves+.5)
    transition=transitions/np.maximum(1,(shots+moves)[:,None]);xt=base.copy()
    for _ in range(200):
        val=base+transition@xt
        if np.max(abs(val-xt))<1e-9:break
        xt=val
    return {"xg":w.round(7).tolist(),"xt":xt.round(7).tolist(),"xTColumns":12,"xTRows":8,
            "actionValidation":{"competition":"Serie A 2017/18","trainingMatches":300,"testMatches":len(order)-300,"trainingShots":len(y),"testShots":len(test),"testGoals":int(test.sum()),"xgBrier":round(brier(v),6),"constantBrier":round(brier(y.mean()),6)}}
def fit_dc(matches):
    names=sorted({x for m in matches for x in m[1:3]});index={n:i for i,n in enumerate(names)};n=len(names)
    h=np.array([index[m[1]] for m in matches]);a=np.array([index[m[2]] for m in matches]);x=np.array([m[3] for m in matches]);y=np.array([m[4] for m in matches]);last=max(m[0] for m in matches)
    weights=np.array([2**(-(last-m[0]).days/450) for m in matches])
    theta=np.zeros(n*2+3);first=np.zeros_like(theta);second=np.zeros_like(theta)
    for it in range(1,481):
        at,de=theta[:n],theta[n:n*2];base,home,rho=theta[-3:];u=np.exp(base+home+at[h]+de[a]);v=np.exp(base+at[a]+de[h])
        d=np.zeros(len(x));du=d.copy();dv=d.copy()
        for xx,yy,val,uu,vv in [(0,0,-u*v,-u*v,-u*v),(0,1,u,u,0),(1,0,v,0,v),(1,1,-1,0,0)]:
            mask=(x==xx)&(y==yy);d[mask]=np.broadcast_to(val,d.shape)[mask];du[mask]=np.broadcast_to(uu,d.shape)[mask];dv[mask]=np.broadcast_to(vv,d.shape)[mask]
        tau=np.maximum(.1,1+rho*d);gx=weights*(x-u+rho*du/tau);gy=weights*(y-v+rho*dv/tau)
        grad=np.r_[np.bincount(h,gx,n)+np.bincount(a,gy,n)-2.4*at,np.bincount(a,gx,n)+np.bincount(h,gy,n)-2.4*de,(gx+gy).sum(),gx.sum(),(weights*d/tau).sum()]
        first=.9*first+.1*grad;second=.999*second+.001*grad**2
        theta+=.018*(first/(1-.9**it))/(np.sqrt(second/(1-.999**it))+1e-7)
        theta[-1]=np.clip(theta[-1],-.14,.12)
    return {"base":round(float(theta[-3]),6),"home":round(float(theta[-2]),6),"rho":round(float(theta[-1]),6),
            "teams":{name:[round(float(theta[i]),5),round(float(theta[n+i]),5)] for name,i in index.items()}}
def outcome(l,m,rho):
    p=np.array([[math.exp(-l-m)*l**x*m**y/(math.factorial(x)*math.factorial(y)) for y in range(12)] for x in range(12)])
    p[0,0]*=1-l*m*rho;p[0,1]*=1+l*rho;p[1,0]*=1+m*rho;p[1,1]*=1-rho
    q=np.maximum(.00001,[np.tril(p,-1).sum(),np.trace(p),np.triu(p,1).sum()]);return q/q.sum()
TEAM_FIT_END = dt.date(2026,11,30)  # Exclusive local fixture date in Italy.
def team_models():
    games=[];test=[];cut=dt.date(2025,7,1)
    for yr in range(2020,2027):
        season=f"{yr}-{str(yr+1)[2:]}";src="https://raw.githubusercontent.com/openfootball/football.json/master/"+season+"/it.1.json"
        js=json.loads(download(src,"it-"+season+".json").read_bytes())
        for g in js["matches"]:
            raw=g.get("score")
            score=raw if isinstance(raw,list) else (raw or {}).get("ft")
            if not isinstance(score,list) or len(score)!=2 or not all(isinstance(n,int) and n>=0 for n in score):continue
            day=dt.date.fromisoformat(g["date"])
            if day>=TEAM_FIT_END:continue
            z=(day,g["team1"],g["team2"],*score);games.append(z)
            if yr==2025:test.append(z)
    snapshot=ROOT/"Touchline/Resources/season.json"
    if snapshot.exists():
        league=json.loads(snapshot.read_text(encoding="utf-8"));official={c["id"]:c["official"] for c in league["clubs"]}
        old=[m for m in games if m[0]<dt.date(2026,7,1)]
        current={(m[1],m[2]):m for m in games if m[0]>=dt.date(2026,7,1)}
        for f in league["fixtures"]:
            if f["status"]!="final" or f.get("score") is None:continue
            day=dt.date.fromisoformat(f["day"])
            if day>=TEAM_FIT_END:continue
            h,a=official[f["home"]],official[f["away"]]
            current[h,a]=(current.get((h,a),(day,))[0],h,a,*f["score"])
        games=old+list(current.values())
        ids={(official[f["home"]],official[f["away"]]):f["id"] for f in league["fixtures"]}
        training={"season":league["season"],
                  "throughUTC":int(dt.datetime.combine(TEAM_FIT_END,dt.time(),ZoneInfo("Europe/Rome")).timestamp()),
                  "fixtureIDs":sorted(ids[pair] for pair in current)}
    else:
        raise ValueError("The fitted season schedule is required to identify training fixtures.")
    train=[m for m in games if m[0]<cut];prior=fit_dc(train)
    base=outcome(np.mean([m[3] for m in train]),np.mean([m[4] for m in train]),0);ll=[[],[]];br=[[],[]]
    for _,h,a,x,y in test:
        hh,aa=[prior["teams"].get(name,[0,0]) for name in (h,a)];l=math.exp(prior["base"]+prior["home"]+hh[0]+aa[1]);m=math.exp(prior["base"]+aa[0]+hh[1])
        result=0 if x>y else 2 if y>x else 1; truth=np.eye(3)[result]
        for i,v in enumerate([outcome(l,m,prior["rho"]),base]):ll[i].append(-math.log(v[result]));br[i].append(sum((v-truth)**2))
    return {"teamModel":fit_dc(games),"teamFormTraining":training,"teamValidation":{"heldOut":"2025/26","matches":len(test),"trainingMatches":len(train),"refitMatches":len(games),"dcLogLoss":round(float(np.mean(ll[0])),5),"baselineLogLoss":round(float(np.mean(ll[1])),5),"dcBrier":round(float(np.mean(br[0])),5),"baselineBrier":round(float(np.mean(br[1])),5)}}
def match_balance():
    reference = json.loads((ROOT / "docs/serie-a-calibration-reference.json").read_text(encoding="utf-8"))
    shots = reference["totals"]["calibration"]["shots"]
    return {
        "homeShotLogRatio": math.log(shots["home"] / shots["away"]),
        "venueResponse": 1.28,
        "matchupResponse": 0.30,
        "lateRisk": 0.12,
    }

def shot_profile():
    ref=json.loads((ROOT/"docs/serie-a-calibration-reference.json").read_text(encoding="utf-8"))["totals"]["calibration"]
    attempts=sum(ref["shots"].values())
    on_target=sum(ref["shotsOnTarget"].values())
    goals=ref["homeGoals"]+ref["awayGoals"]
    # FT goals include own goals. This season-level proxy sets the non-goal
    # on-target frequency. Penalties keep their independently fitted probability.
    return {"attemptRate":1.045,"openPlayOdds":1.09,"clearLookBonus":.12,"deflectionRate":.0035,"chaseShare":.12,
            "savedMissRate":round((on_target-goals)/(attempts-goals),6)}

def match_context():
    refs=ROOT/"docs"
    delivery=json.loads((refs/"shot-context-reference.json").read_bytes())["parameters"]
    states=json.loads((refs/"manpower-reference.json").read_bytes())["states"]
    # Existing passing lanes and vacant positions already account for part of the red-card effect.
    neutral=states["equal"]["shotsPer90"]
    manpower={key:round((states[key]["shotsPer90"]/neutral)**.45,6) for key in ("oneMore","oneFewer")}
    return {"version":1,"manpower":manpower,"shotDelivery":delivery}

if __name__=="__main__":
    out=ROOT/"Touchline/Resources/model.json";out.parent.mkdir(parents=True,exist_ok=True)
    if sys.argv[1:] in (["--refresh-balance"],["--refresh-shot-profile"],["--refresh-fitness"],["--refresh-traits"],["--refresh-context"]):
        result=json.loads(out.read_text(encoding="utf-8"))
    elif not sys.argv[1:]:
        result={"version":"ita-2026.1",**fit_actions(),**team_models()}
    else:
        raise SystemExit("Usage: python Tools/fit_models.py [--refresh-balance|--refresh-shot-profile|--refresh-fitness|--refresh-traits|--refresh-context]")
    # When migrating an already fitted release, prove the ledger belongs to the same coefficients.
    if "teamFormTraining" not in result:
        refit=team_models()
        if refit["teamModel"]!=result["teamModel"]:
            raise ValueError("Training scores changed; run a full fit before attaching the new ledger.")
        result["teamFormTraining"]=refit["teamFormTraining"]
    # The fitted xG/xT/team priors retain their version. New games separately freeze venuePlan.
    result["matchBalance"]=match_balance()
    result["shotProfile"]=shot_profile()
    result["fitnessVersion"]=1
    result["traitPriors"]=json.loads((ROOT/"docs/player-trait-priors.json").read_bytes())["roleBaselines"]
    result["matchContext"]=match_context()
    out.write_text(json.dumps(result,ensure_ascii=False,separators=(",",":")),encoding="utf-8")
    print(result["actionValidation"],result["teamValidation"])

