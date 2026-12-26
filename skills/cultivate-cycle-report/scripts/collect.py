#!/usr/bin/env python3
"""Merge raw Cultivate results into one anonymous dataset and report any gaps.

usage: collect.py --area-id ID --area-name NAME --activities F [F..] --participation F [F..]
                  [--areas F] [--expected-activities N] [--expected-rows N] --out DIR

Activities files: list_activities results, or a JSON list of slim rows
{id, name, type, status, start, end, extra, areaId, areaName, parentId}. Participation files: export_participation_csv
text, list_activity_participants results, or a JSON list of slim rows
{activityId, participantId, role, from, to, dob, name}. Files may be raw text, or wrapped as
[{"type":"text","text":...}]. Truncated exports are fine: the last, possibly partial,
activity is dropped and reported as a gap to fetch.

Writes DIR/dataset.json (no names) and DIR/private_names.json (only for the name scan).
Exit code 2 means there are gaps to fill.
"""
import argparse, collections, csv, io, json, os, re, sys

CATS = {"Children's Classes": "cc", "Junior Youth Groups": "jy", "Study Circles": "sc", "Devotional Gatherings": "dm"}
TYPES = {"Children's Class": "cc", "Junior Youth Group": "jy", "Devotional Gathering": "dm"}
# Study circles are often recorded as devotional gatherings with the book in the name.
BOOK = re.compile(r"\b(?:ruhi(?:\s+book)?|book)\s*#?\s*0*(\d{1,2})\s*([a-d])?\b", re.I)
CIRCLE = re.compile(r"\bstudy circle\b", re.I)
TRUNC = "\n\n[Truncated"


def load(path):
    text = open(path, encoding="utf-8-sig").read()
    if text.lstrip().startswith("["):
        j = json.loads(text)
        if j and isinstance(j[0], dict) and "text" in j[0]:
            text = "".join(p.get("text", "") for p in j)
    return text


def day(v):
    return v[:10] if v else None


def classify(name, typ, cat):
    kind = CATS.get(cat) or TYPES.get(typ) or ("sc" if typ.lower().startswith("ruhi") else "other")
    m = BOOK.search(typ) if kind == "sc" else BOOK.search(name)
    if kind == "sc":
        return kind, int(m.group(1)) if m else None, False
    if kind == "dm" and (m or CIRCLE.search(name)):
        return "sc", int(m.group(1)) if m else None, True
    return kind, None, False


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--area-id", required=True); p.add_argument("--area-name", required=True)
    p.add_argument("--activities", nargs="+", required=True)
    p.add_argument("--participation", nargs="*", default=[])
    p.add_argument("--areas"); p.add_argument("--out", required=True)
    p.add_argument("--expected-activities", type=int); p.add_argument("--expected-rows", type=int)
    a = p.parse_args()

    areas, names, acts, total = {}, set(), {}, None
    if a.areas:
        for g in json.loads(load(a.areas))["data"]:
            areas[g["id"]] = (g["name"], g.get("parentGeographicAreaId"))
    for f in a.activities:
        text = load(f)
        if TRUNC in text:
            sys.exit(f"{f} was cut off. Fetch that page again with a smaller limit (25 or 50).")
        j = json.loads(text)
        if isinstance(j, list):  # slim rows
            for x in j:
                kind, book, re_cls = classify(x["name"], x["type"], None)
                names.add(x["name"])
                if x.get("areaId"):
                    areas.setdefault(x["areaId"], (x.get("areaName"), x.get("parentId")))
                acts[x["id"]] = dict(kind=kind, book=book, reclassified=re_cls, status=x["status"], start=day(x["start"]),
                                     end=day(x.get("end")), extra=x.get("extra") or 0, venueArea=x.get("areaId"))
            continue
        total = (j.get("pagination") or {}).get("total", total)
        for x in j["data"]:
            v = x.get("currentVenue") or {}
            g = v.get("geographicArea") or {}
            if g:
                areas.setdefault(g["id"], (g["name"], g.get("parentGeographicAreaId")))
            t = x["activityType"]
            kind, book, re_cls = classify(x["name"], t["name"], (t.get("activityCategory") or {}).get("name"))
            names.update(n for n in (x["name"], v.get("name"), v.get("address")) if n)
            acts[x["id"]] = dict(kind=kind, book=book, reclassified=re_cls, status=x["status"],
                                 start=day(x["startDate"]), end=day(x["endDate"]),
                                 extra=x.get("additionalParticipantCount") or 0, venueArea=g.get("id"))

    def child(gid):
        """Name of the area directly within the report area that holds this venue."""
        seen, last = set(), None
        while gid and gid not in seen:
            if gid == a.area_id:
                return last or a.area_name
            seen.add(gid)
            last, parent = areas.get(gid, (None, None))
            if parent is None:
                return last
            gid = parent
        return last

    for x in acts.values():
        x["place"] = child(x.pop("venueArea")) or "Not recorded"

    rows, covered, people = {}, set(), {}

    def add(act, pid, role, frm, to, dob, dod, pname):
        covered.add(act)
        if act not in acts:
            return
        q = people.setdefault(pid, {"dob": None, "dod": None})
        # 1900-01-01 and the like are placeholders, not birthdates
        if dob and dob > "1915":
            q["dob"] = q["dob"] or day(dob)
        q["dod"] = q["dod"] or day(dod)
        if pname:
            names.add(pname)
        key = (act, pid, role)
        rows[key] = (day(frm) or rows.get(key, (None, None))[0], day(to) or rows.get(key, (None, None))[1])

    for f in a.participation:
        text = load(f)
        cut = TRUNC in text
        text = text.split(TRUNC)[0]
        if text.lstrip()[:1] in "{[":
            j = json.loads(text)
            for r in (j["data"] if isinstance(j, dict) else j):
                q = r.get("participant") or {}
                role = r["role"]["name"] if isinstance(r["role"], dict) else r["role"]
                add(r["activityId"], r["participantId"], role, r.get("effectiveFrom") or r.get("from"),
                    r.get("effectiveTo") or r.get("to"), q.get("dateOfBirth") or r.get("dob"),
                    q.get("dateOfDeath"), q.get("name") or r.get("name"))
            continue
        recs = list(csv.DictReader(io.StringIO(text)))
        if cut and recs:
            partial = recs[-1]["Activity ID"]
            recs = [r for r in recs if r["Activity ID"] != partial]
        for r in recs:
            add(r["Activity ID"], r["Participant ID"], r["Role"], r["Joined"], r["Left"],
                r["Date of birth"], r["Date of death"], r["Participant name"])
            names.update(r[c] for c in ("Nickname", "Home venue name", "Activity venue name") if r.get(c))

    alias = {pid: f"p{i}" for i, pid in enumerate(sorted(people), 1)}
    data = dict(area=a.area_name, activities=list(acts.values()), rows=[], people={alias[k]: v for k, v in people.items()})
    index = {k: i for i, k in enumerate(acts)}
    for (act, pid, role), (frm, to) in sorted(rows.items()):
        data["rows"].append(dict(a=index[act], p=alias[pid], role=role, frm=frm, to=to))
    os.makedirs(a.out, exist_ok=True)
    json.dump(data, open(os.path.join(a.out, "dataset.json"), "w"), indent=1)
    json.dump(sorted(names), open(os.path.join(a.out, "private_names.json"), "w"), ensure_ascii=False)

    want = a.expected_activities or total
    print(f"activities: {len(acts)}" + (f" of {want}" if want else ""))
    print(f"participation rows: {len(rows)}" + (f" of {a.expected_rows}" if a.expected_rows else ""))
    n = collections.Counter(x["kind"] for x in acts.values())
    print("by kind:", dict(n), "| recorded as devotional gatherings but counted as study circles:",
          sum(x["reclassified"] for x in acts.values()))
    gaps = [k for k in acts if k not in covered]
    if gaps:
        print(f"no participation found yet for {len(gaps)} activities (fetch each, or confirm it is empty):")
        for k in sorted(gaps, key=lambda k: (acts[k]["kind"] == "dm", k)):
            print("  ", k, acts[k]["kind"], acts[k]["status"], acts[k]["place"])
    short = (want and len(acts) < want) or (a.expected_rows and len(rows) < a.expected_rows)
    if gaps and (short or not a.expected_rows) or short:
        sys.exit(2)
    print("complete")


if __name__ == "__main__":
    main()
