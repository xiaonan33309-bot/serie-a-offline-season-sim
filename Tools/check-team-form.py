"""Replay a frozen early-season Dixon–Coles fit against the same fit plus the production iOS feed update."""
from pathlib import Path
from datetime import date, datetime, time, timedelta, timezone
import hashlib
import json
import math
import runpy
import subprocess


ROOT = Path(__file__).resolve().parents[1]
SOURCE = runpy.run_path(str(ROOT / "Tools/serie-a-reference.py"))
FIT = runpy.run_path(str(ROOT / "Tools/fit_models.py"))
DAY = 86400
NODE_REPLAY = """
require('./Touchline/Resources/feeds.js');
const fold=JSON.parse(require('fs').readFileSync(0,'utf8'));
Feeds.configureTeamForm(fold.prior, fold.training);
const history=[];
const byFixture={};
for(const fixture of fold.fixtures){
  byFixture[fixture.id]=Feeds.teamForm(fixture,history,fold.clubs,fixture.kickoff,fold.training.season);
  history.push(fixture);
}
process.stdout.write(JSON.stringify(byFixture));
"""


def read_games():
    ref=json.loads((ROOT/"docs/serie-a-calibration-reference.json").read_bytes())
    older=[
        {"season":"2019/20","csv":"https://www.football-data.co.uk/mmz4281/1920/I1.csv",
         "csvSha256":"f33233e0c428ebe4f7cb854c4a504e0b59c4e009ee8b679269486e26afdc575b"},
        {"season":"2020/21","csv":"https://www.football-data.co.uk/mmz4281/2021/I1.csv",
         "csvSha256":"c09196fa18877547442807d375317299947abdd6d51a5e0df044cc6026e13f36"}]
    result={}
    for part in older+ref["seasons"]:
        year=int(part["season"][:4])
        data=SOURCE["download"](part["csv"],f"calibration-i1-{year}.csv",False)
        assert hashlib.sha256(data).hexdigest()==part["csvSha256"]
        rows=SOURCE["read_rows"](data)
        def parse_day(r):
            return date.fromisoformat("-".join(reversed(r["Date"].split("/"))))
        result[year]=sorted((parse_day(r),r["HomeTeam"],r["AwayTeam"],r["FTHG"],r["FTAG"]) for r in rows)
    return result


def replay(year,history,games):
    # Fit through the day before match 129; all matches on any given date stay together.
    cut=games[128][0]
    fitted=[g for g in games if g[0]<cut]
    prior=FIT["fit_dc"](history+fitted)
    teams=sorted({g[1] for g in games})
    def timestamp(day):
        return int(datetime.combine(day,time(),timezone.utc).timestamp())
    fixtures=[]
    for i,(d,h,a,hg,ag) in enumerate(games):
        fixtures.append({"id":h+"|"+a,"status":"final","home":h,"away":a,"providerID":i+1,
                         "kickoff":timestamp(d)+DAY//2,"formVerifiedAt":timestamp(d+timedelta(days=1)),
                         "seasonID":year,"score":[hg,ag]})
    training={"season":str(year),"throughUTC":timestamp(cut),"fixtureIDs":[h+"|"+a for _,h,a,_,_ in fitted]}
    data={"prior":prior,"training":training,"fixtures":fixtures,"clubs":[{"id":c,"official":c} for c in teams]}
    run=subprocess.run(["node","-e",NODE_REPLAY],input=json.dumps(data),capture_output=True,text=True,cwd=ROOT,check=True)
    rates=json.loads(run.stdout)
    sums={k:[0.0,0.0] for k in ["fixed","updated"]}
    updated=0
    for d,h,a,hg,ag in games:
        if d<cut:continue
        hp,ap=prior["teams"][h],prior["teams"][a]
        l=math.exp(prior["base"]+prior["home"]+hp[0]+ap[1])
        m=math.exp(prior["base"]+ap[0]+hp[1])
        left,right=rates[h+"|"+a]
        updated+=int(left["games"]+right["games"]>0)
        def factor(attack,defence):
            return math.exp(max(-.18,min(.18,attack+defence)))
        adjusted=(l*factor(left["attack"],right["defence"]),m*factor(right["attack"],left["defence"]))
        for title,(x,y) in (("fixed",(l,m)),("updated",adjusted)):
            q=FIT["outcome"](x,y,prior["rho"])
            sums[title][0]+=-math.log(q[0 if hg>ag else 2 if hg<ag else 1])
            sums[title][1]+=x-hg*math.log(x)+math.lgamma(hg+1)+y-ag*math.log(y)+math.lgamma(ag+1)
    size=len(games)-len(fitted)
    return {"season":year,"frozenOn":cut.isoformat(),"earlierTrainingGames":len(history),
            "gamesInSeasonFit":len(fitted),"heldOut":size,
            "heldOutWithPostFitSignal":updated,**{k:{"outcomeLogLoss":round(v[0]/size,6),"independentGoalNLL":round(v[1]/size,6)}
                                                 for k,v in sums.items()}}


if __name__=="__main__":
    games=read_games()
    folds=[replay(year,[g for y,rows in games.items() if year-4<=y<year for g in rows],games[year])
           for year in (2023,2024,2025)]
    size=sum(f["heldOut"] for f in folds)
    mean={mode:{key:round(sum(f["heldOut"]*f[mode][key] for f in folds)/size,6)
                for key in folds[0][mode]} for mode in ("fixed","updated")}
    report={"method":"Each frozen fit uses four preceding full Serie A seasons and the current season through the day before its 129th fixture. Past full-time results become available the next UTC day. Same-date scores, training fixtures and target outcomes are excluded. Proxy historical predictions use the production Feeds.teamForm signals against the frozen expected-goal baseline; no live provider account is used.",
            "parameters":{"maxGames":10,"halfLifeDays":56,"priorGoals":12,"maxLogChangePerComponent":0.10,"maxCombinedLogChange":0.18},
            "sources":"Football-Data CSV, SHA-256 per season in serie-a-calibration-reference.json and Tools/check-team-form.py",
            "folds":folds,"totalHeldOut":size,"pooled":mean}
    (ROOT/"docs/recent-team-form-validation.json").write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(json.dumps(report,indent=2))
