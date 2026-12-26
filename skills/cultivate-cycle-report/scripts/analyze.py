#!/usr/bin/env python3
"""Work out the figures for one cycle and the cycle before it.

usage: analyze.py dataset.json --start YYYY-MM-DD --end YYYY-MM-DD [--prev-start YYYY-MM-DD]
                  [--today YYYY-MM-DD] [--out metrics.json]
       analyze.py dataset.json --suggest-cycles

Counting rules are explained in references/definitions.md.
"""
import argparse, collections, json, sys
from datetime import date, timedelta

STAGES = ["cc", "jy", "sc"]
KINDS = STAGES + ["dm"]
D1 = timedelta(days=1)
iso = date.fromisoformat


def months_back(d, n):
    y, m = divmod(d.year * 12 + d.month - 1 - n, 12)
    m += 1
    for dd in range(d.day, 27, -1):
        try:
            return date(y, m, dd)
        except ValueError:
            pass
    return date(y, m, min(d.day, 28))


def main():
    p = argparse.ArgumentParser()
    p.add_argument("dataset"); p.add_argument("--start"); p.add_argument("--end"); p.add_argument("--prev-start")
    p.add_argument("--today", default=date.today().isoformat()); p.add_argument("--out", default="metrics.json")
    p.add_argument("--suggest-cycles", action="store_true")
    a = p.parse_args()
    d = json.load(open(a.dataset))
    acts, rows, people = d["activities"], d["rows"], d["people"]
    starts = collections.Counter(x["start"] for x in acts if x["start"])
    today = iso(a.today)

    if a.suggest_cycles:
        common = sorted(k for k, n in starts.items() if n >= 3 and k <= a.today)[-6:]
        print("dates on which three or more activities began (likely cycle starts):", ", ".join(common) or "none")
        return
    if not (a.start and a.end):
        sys.exit("--start and --end are required")
    s, e = iso(a.start), iso(a.end)
    if e < s:
        sys.exit("The end date is before the start date.")
    if s > today:
        sys.exit("That cycle has not started yet.")
    to_date = e > today
    planned_end, e = e, min(e, today)

    def ran(x):  # planned activities, and ones cancelled the day they were entered, never took place
        return x["status"] != "PLANNED" and x["start"] and not (x["end"] and x["end"] <= x["start"])

    acts = [dict(x, ok=ran(x)) for x in acts]

    def active(x, on):
        on = on.isoformat()
        return x["ok"] and x["start"] <= on and (not x["end"] or x["end"] > on)

    def snap(guess):  # line an estimated boundary up with the date activities actually began
        near = [(starts.get((guess + D1 * k).isoformat(), 0), -abs(k), guess + D1 * k) for k in range(-7, 8)]
        best = max(near)
        return best[2] if best[0] >= 2 else guess

    length = (planned_end - s).days + 1
    step = round(length / 30.44)
    quarterly = step >= 1 and abs(length - step * 30.44) <= 8

    def before(b):
        return snap(months_back(b, step)) if quarterly else b - D1 * length

    ps = iso(a.prev_start) if a.prev_start else before(s)
    if ps >= s:
        sys.exit("The previous cycle must start before this one.")

    for r in rows:
        x = acts[r["a"]]
        r["x"] = x
        r["f"] = max(filter(None, [r["frm"], x["start"]]), default=None)
        r["learn"] = r["role"] == "Participant"

    def present(r, on):
        o = on.isoformat()
        dod = people[r["p"]]["dod"]
        return active(r["x"], on) and r["f"] <= o and (not r["to"] or r["to"] > o) and not (dod and dod <= o)

    def snapshot(on):
        out = {}
        for k in KINDS + ["edu", "all"]:
            sel = [k] if k in KINDS else STAGES if k == "edu" else KINDS
            xs = [x for x in acts if x["kind"] in sel and active(x, on)]
            rs = [r for r in rows if r["x"]["kind"] in sel and present(r, on)]
            out[k] = dict(activities=len(xs), people=len({r["p"] for r in rs}),
                          participants=len({r["p"] for r in rs if r["learn"]}),
                          serving=len({r["p"] for r in rs if not r["learn"]}),
                          unnamed=sum(x["extra"] for x in xs),
                          without_participants=sum(not x["extra"] and not any(r["learn"] and r["x"] is x for r in rs) for x in xs))
            out[k]["attending"] = out[k]["participants"] + out[k]["unnamed"]
        return out

    def flow(b0, b1):
        lo, hi = b0.isoformat(), b1.isoformat()
        inside = lambda v: bool(v) and lo <= v <= hi
        out = {k: dict(started=sum(x["kind"] == k and x["ok"] and inside(x["start"]) for x in acts),
                       ended=sum(x["kind"] == k and x["ok"] and inside(x["end"]) for x in acts),
                       completed=sum(x["kind"] == k and x["ok"] and inside(x["end"]) and x["status"] == "COMPLETED" for x in acts))
               for k in KINDS}
        hist = collections.defaultdict(list)
        for r in rows:
            if r["x"]["kind"] in STAGES and r["x"]["ok"]:
                hist[r["p"]].append(r)
        ent, serve = set(), set()
        adv = {"cc_jy": set(), "jy_sc": set(), "cc_sc": set(), "book": set()}
        new_in = {k: set() for k in STAGES}
        for q, rs in hist.items():
            L = [r for r in rs if r["learn"]]
            S = [r for r in rs if not r["learn"]]
            if L and inside(min(r["f"] for r in L)):
                ent.add(q)
            if S and inside(min(r["f"] for r in S)):
                serve.add(q)
            for r in L:
                if not inside(r["f"]):
                    continue
                k = r["x"]["kind"]
                old = [o for o in L if o["f"] < r["f"]]
                kinds = {o["x"]["kind"] for o in old}
                if k not in kinds:
                    new_in[k].add(q)
                    if k == "jy" and "cc" in kinds: adv["cc_jy"].add(q)
                    if k == "sc" and "jy" in kinds: adv["jy_sc"].add(q)
                    elif k == "sc" and "cc" in kinds: adv["cc_sc"].add(q)
                bk = [o["x"]["book"] for o in old if o["x"]["kind"] == "sc" and o["x"]["book"]]
                if k == "sc" and r["x"]["book"] and bk and r["x"]["book"] > max(bk):
                    adv["book"].add(q)
        out["movement"] = dict(entered=len(ent), began_serving=len(serve),
                               advanced=len(set().union(*adv.values())),
                               **{k: len(v) for k, v in adv.items()},
                               **{"new_in_" + k: len(v) for k, v in new_in.items()})
        return out

    def age(q, on):
        b = people[q]["dob"]
        if not b:
            return None
        b = iso(b)
        return on.year - b.year - ((on.month, on.day) < (b.month, b.day))

    def readiness(on):
        out = {}
        for k, limit in (("cc", 11), ("jy", 14)):
            ps_ = {r["p"] for r in rows if r["x"]["kind"] == k and r["learn"] and present(r, on)}
            ages = [age(q, on) for q in ps_]
            known = [g for g in ages if g is not None]
            out[k] = dict(limit=limit, known=len(known), of=len(ages), near=sum(g >= limit for g in known),
                          age_11_to_14=sum(11 <= g <= 14 for g in known), age_15_plus=sum(g >= 15 for g in known))
        return out

    def books(on):
        c = collections.Counter(x["book"] for x in acts if x["kind"] == "sc" and active(x, on))
        return [dict(book=b, circles=n) for b, n in sorted(c.items(), key=lambda t: t[0] or 99)]

    def overlap(on):
        g = {k: {r["p"] for r in rows if r["x"]["kind"] == k and present(r, on) and r["learn"]} for k in STAGES}
        sv = {r["p"] for r in rows if r["x"]["kind"] in ("cc", "jy") and present(r, on) and not r["learn"]}
        everyone_sc = {r["p"] for r in rows if r["x"]["kind"] == "sc" and present(r, on)}
        edu = {r["p"] for r in rows if r["x"]["kind"] in STAGES and present(r, on)}
        dm = {r["p"] for r in rows if r["x"]["kind"] == "dm" and present(r, on)}
        return dict(cc_and_jy=len(g["cc"] & g["jy"]), jy_and_sc=len(g["jy"] & g["sc"]),
                    teachers_animators=len(sv), teachers_animators_in_study_circles=len(sv & everyone_sc),
                    devotional_people=len(dm), devotional_people_in_education=len(dm & edu))

    def places(on):
        c = collections.defaultdict(lambda: dict(edu=0, dm=0, who=set()))
        for x in acts:
            if x["kind"] in KINDS and active(x, on):
                c[x["place"]]["edu" if x["kind"] in STAGES else "dm"] += 1
        for r in rows:
            if r["x"]["kind"] in KINDS and present(r, on):
                c[r["x"]["place"]]["who"].add(r["p"])
        big, small = [], []
        for n, v in c.items():
            (big if len(v["who"]) >= 5 else small).append((n, v))
        out = [dict(name=n, edu=v["edu"], dm=v["dm"]) for n, v in sorted(big, key=lambda t: -(t[1]["edu"] + t[1]["dm"]))]
        if len(small) == 1 and len(big) > 1:  # a group of one would not hide anything
            low = min(big, key=lambda t: len(t[1]["who"]))
            small.append(low)
            out = [o for o in out if o["name"] != low[0]]
        if small:  # places with fewer than five people are combined, so no family stands out
            out.append(dict(name="Other areas", edu=sum(v["edu"] for _, v in small), dm=sum(v["dm"] for _, v in small), combined=len(small)))
        return out

    # history of cycle-end snapshots, oldest first
    hist, b = [], s
    bounds = [e]
    prev = ps
    while len(bounds) < 5:
        bounds.append(b - D1)
        b = prev
        prev = before(b)
    first = min((x["start"] for x in acts if x["ok"]), default=a.today)
    for q in reversed(bounds):
        if q.isoformat() >= first:
            v = snapshot(q)
            hist.append(dict(end=q.isoformat(), **{k: v[k] for k in KINDS + ["edu"]}))

    n0, n1, n2 = snapshot(ps - D1), snapshot(s - D1), snapshot(e)
    in_scope = [r for r in rows if r["x"]["ok"] and r["f"] and r["f"] <= e.isoformat()]
    m = dict(area=d["area"], start=s.isoformat(), end=e.isoformat(), planned_end=planned_end.isoformat(), to_date=to_date,
             prev_start=ps.isoformat(), prev_end=(s - D1).isoformat(),
             now=n2, opening=n1, prev_opening=n0, cycle=flow(s, e), previous=flow(ps, s - D1),
             readiness=readiness(e), books=books(e), overlap=overlap(e), places=places(e), history=hist,
             quality=dict(rows=len(in_scope), with_join_date=sum(bool(r["frm"]) for r in in_scope),
                          people=len(people), with_birthdate=sum(bool(v["dob"]) for v in people.values()),
                          reclassified_study_circles_now=sum(x["reclassified"] and active(x, e) for x in acts),
                          reclassified_study_circles_all=sum(x["reclassified"] for x in acts),
                          ended_without_date=sum(x["status"] in ("COMPLETED", "CANCELLED") and not x["end"] for x in acts)),
             small_area=n2["all"]["people"] < 25)
    for k in KINDS:  # opening + started - ended must equal closing, or the dates are inconsistent
        c = m["cycle"][k]
        assert n1[k]["activities"] + c["started"] - c["ended"] == n2[k]["activities"], k
    json.dump(m, open(a.out, "w"), indent=1)
    print(json.dumps(m, indent=1))


if __name__ == "__main__":
    main()
