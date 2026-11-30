"""Evaluate historical Serie A pre-closing market probabilities and score projections."""
from collections import Counter
import json
import math
from pathlib import Path
import runpy


ROOT = Path(__file__).resolve().parents[1]
LOAD_SEASONS = runpy.run_path(str(ROOT / "Tools" / "scoreline-reference.py"))["load_seasons"]
HDA = ("AvgH", "AvgD", "AvgA")
OU = ("Avg>2.5", "Avg<2.5")


def normalized_market(row, fields):
    inverse = [1 / float(row[k]) for k in fields]
    if any(not (0 < q < 1) for q in inverse):
        raise ValueError("Invalid decimal quote in archived market")
    total = sum(inverse)
    return [q / total for q in inverse], total - 1


def bisect_increasing(func, target, lo, hi):
    if not func(lo) <= target <= func(hi):
        raise ValueError("Probability outside model inversion range")
    for _ in range(38):
        mid = (lo + hi) / 2
        if func(mid) < target:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


def poisson_marginal(mean):
    values = [math.exp(-mean)]
    for n in range(1, 36):
        values.append(values[-1] * mean / n)
    if 1 - sum(values) > 1e-11:
        raise ValueError("Poisson tail exceeds tolerance")
    return values


def poisson_outcomes(home_mean, away_mean):
    home = poisson_marginal(home_mean)
    away = poisson_marginal(away_mean)
    win = draw = lower_away = 0
    for h, a in zip(home, away):
        win += h * lower_away
        draw += h * a
        lower_away += a
    return win, draw, 1 - win - draw


def goal_model(hda, over):
    # The four Dixon-Coles corrections preserve P(over 2.5) and P(H) - P(A).
    def p_over(s):
        return 1 - math.exp(-s) * (1 + s + s * s / 2)

    total = bisect_increasing(p_over, over, 0, 10)

    def edge(h):
        win, _, loss = poisson_outcomes(h, total - h)
        return win - loss

    h = bisect_increasing(edge, hda[0] - hda[2], 0, total)
    a = total - h
    _, draw, _ = poisson_outcomes(h, a)
    p11 = h * a * math.exp(-total)
    rho = (draw - hda[1]) / (2 * p11)
    tau = {(0, 0): 1 - h * a * rho, (1, 0): 1 + a * rho,
           (0, 1): 1 + h * rho, (1, 1): 1 - rho}
    if any(t < 0 for t in tau.values()):
        raise ValueError("A quoted fixture has no valid Dixon-Coles solution")
    return h, a, tau


def poisson_score(h, a, x, y):
    return math.exp(-h-a) * h**x * a**y / (math.factorial(x) * math.factorial(y))


def evaluate(rows, training_hda):
    total = Counter()
    score_metrics = {"poisson": Counter(), "dixonColes": Counter()}
    missing = []
    for r in rows:
        if any(not r[k] for k in HDA + OU):
            missing.append(f"{r['Date']} {r['HomeTeam']} - {r['AwayTeam']}")
            continue
        hda, margin = normalized_market(r, HDA)
        ou, ou_margin = normalized_market(r, OU)
        x, y = r["FTHG"], r["FTAG"]
        idx = ("H", "D", "A").index(r["FTR"])
        total["fixtures"] += 1
        total["hdaOverround"] += margin
        total["overUnderOverround"] += ou_margin
        for label, forecast in (("market", hda), ("trainingFrequency", training_hda)):
            total[label + "HdaLogLoss"] -= math.log(forecast[idx])
            total[label + "HdaBrierSumThree"] += sum((q - (i == idx))**2 for i, q in enumerate(forecast))
        for i, label in enumerate(("Home", "Draw", "Away")):
            total["predicted" + label] += hda[i]
            total["actual" + label] += int(i == idx)
        total["predictedOver25"] += ou[0]
        total["actualOver25"] += int(x + y > 2)
        total["over25Brier"] += (ou[0] - (x + y > 2))**2
        h, a, tau = goal_model(hda, ou[0])
        total["impliedHomeGoals"] += h
        total["impliedAwayGoals"] += a
        total["actualHomeGoals"] += x
        total["actualAwayGoals"] += y
        for i in (0, 2):
            total[f"actual{i}-{i}"] += int(x == y == i)
        for kind, values in score_metrics.items():
            adjustment = tau if kind == "dixonColes" else {}
            p_observed = poisson_score(h, a, x, y) * adjustment.get((x, y), 1)
            values["exactScoreLogLoss"] -= math.log(p_observed)
            for i in (0, 2):
                p = poisson_score(h, a, i, i) * adjustment.get((i, i), 1)
                values[f"p{i}-{i}"] += p
                values[f"brier{i}-{i}"] += (p - (x == y == i))**2
    n = total.pop("fixtures")
    return {
        "fixtures": n, "missingQuotes": missing,
        "mean": {k: round(v / n, 6) for k, v in total.items()},
        "scoreModels": {
            label: {k: round(v / n, 6) for k, v in values.items()}
            for label, values in score_metrics.items()
        },
    }


def main():
    samples = LOAD_SEASONS()
    train = samples["calibration"]
    training_hda = [sum(r["FTR"] == k for r in train) / len(train) for k in ("H", "D", "A")]
    doc = {
        "scope": "Historical external probability benchmark. The game can operate completely offline; only aggregate evaluation is exported here.",
        "inputs": list(HDA + OU),
        "timestamp": "Football-Data's first snapshot after markets open. No per-fixture quote timestamps are provided. These files cannot establish first tick or availability exactly 24 hours before kickoff. Closing columns, bookmaker-specific Pinnacle columns and final results are excluded from probability reconstruction.",
        "split": "2021/22-2024/25 calibration and 2025/26 temporal comparison. Market models use no learned parameters. The no-market H/D/A baseline is frozen to the four calibration seasons.",
        "method": "Normalize inverse decimal quotes separately within 1X2 and O/U 2.5. Average prices across books form a synthetic market, and normalization is an estimate of fair probabilities. Multi-class Brier is the sum across three outcomes per match; the binary Brier is the standard single-probability square error. Logarithms are natural.",
        "scoreMethod": "Infer the Poisson sum of goal intensities from P(over 2.5); split the intensities to reproduce P(home win)-P(away win). For Dixon-Coles infer each match's rho from quoted draw probability, with positivity checks on its four low-score multipliers. The correction preserves each goal marginal and P(over 2.5), touches 0-0/0-1/1-0/1-1 only, and leaves 2-2 unchanged. The resulting score probabilities depend on the model; the source publishes no exact-score quotes in these files.",
        "sources": {
            "snapshotTiming": "https://football-data.co.uk/data.php",
            "fieldDefinitions": "https://football-data.co.uk/notes.txt",
            "historicalCsvsAndHashes": "serie-a-calibration-reference.json",
            "overroundMethods": "https://researchbank.swinburne.edu.au/file/9986d69f-f5a0-4b32-8e5f-35d9ca1fb275/1/2017-clarke-adjusting_bookmakers_odds.pdf",
            "scoreModel": "https://doi.org/10.1111/1467-9876.00065",
        },
        "trainingHdaPrior": dict(zip(("home", "draw", "away"), (round(v, 6) for v in training_hda))),
        "results": {name: evaluate(rows, training_hda) for name, rows in samples.items()},
    }
    path = ROOT / "docs" / "market-reference.json"
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(path)


if __name__ == "__main__":
    main()
