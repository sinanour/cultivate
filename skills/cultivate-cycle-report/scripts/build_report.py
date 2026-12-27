#!/usr/bin/env python3
"""Build the Word report from metrics.json and narrative.json, then check and render it.

usage: build_report.py --metrics metrics.json --narrative narrative.json --names private_names.json
                       --out REPORT.docx [--charts auto|both|none] [--allow-name WORD ...]

narrative.json: {"summary": "one sentence", "sections": [{"heading": "...", "text": "..."}],
                 "sources": ["31 December 2025", "Riḍván 2026"]}
Page one holds the narrative, page two the visuals and tables. A blank line in "text" starts a new paragraph.
Fails on em dashes, on names, and unless each part fits its own page. Prints numbers in the text that are not in metrics.json.
"""
import argparse, io, json, os, re, shutil, subprocess, sys, tempfile, uuid, zipfile
from datetime import date

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib import font_manager as fm
from matplotlib.patches import FancyBboxPatch, FancyArrowPatch
from PIL import Image
from docx import Document
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Inches, Pt, RGBColor

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = os.path.join(HERE, "..", "assets", "fonts")
FONT = "Fira Sans"
FACES = {"embedRegular": "FiraSans-Regular.ttf", "embedBold": "FiraSans-Bold.ttf",
         "embedItalic": "FiraSans-Italic.ttf", "embedBoldItalic": "FiraSans-BoldItalic.ttf"}
INK, SOFT, RULE, PALE = "#1d2b36", "#56646f", "#d5dce1", "#f3f6f7"
COL = {"cc": "#c96a12", "jy": "#0a8f6c", "sc": "#2a62c4"}
TINT = {"cc": "#fcf3ea", "jy": "#e9f6f2", "sc": "#ecf1fb"}
EDU, DM = "#21506b", "#a9b8c1"
LABEL = {"cc": "Children’s classes", "jy": "Junior youth groups", "sc": "Study circles", "dm": "Devotional gatherings"}
VISUALS = "The cycle in figures"  # heading that opens page two
WORDS = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen "
                                    "fifteen sixteen seventeen eighteen nineteen twenty".split())}


def nice(d):
    d = date.fromisoformat(d)
    return f"{d.day} {d:%B %Y}"


def period(a, b):
    x, y = date.fromisoformat(a), date.fromisoformat(b)
    return (f"{x.day} {x:%B} to " if x.year == y.year else nice(a) + " to ") + nice(b)


def rgb(h):
    return RGBColor.from_string(h.lstrip("#").upper())


def png(fig):
    b = io.BytesIO()
    fig.savefig(b, dpi=260, facecolor="white")
    plt.close(fig)
    b.seek(0)
    return b


# ---------- figures ----------
def pathway(m, ppl):
    W, H = 7.0, 1.72
    fig = plt.figure(figsize=(W, H)); ax = fig.add_axes([0, 0, 1, 1]); ax.set_xlim(0, W); ax.set_ylim(0, H); ax.axis("off")
    mv, now, rd = m["cycle"]["movement"], m["now"], m["readiness"]
    bw, gap = 1.86, 0.70
    notes = {}
    for k, nxt in (("cc", "junior youth groups"), ("jy", "study circles")):
        r = rd[k]
        notes[k] = (f"{ppl(r['near'])} of {ppl(r['known'])} with known ages\nare {r['limit']} or older"
                    if r["known"] >= 5 or (r["known"] and r["known"] == r["of"] and not m["small_area"]) else "" if m["small_area"] or r["known"] * 2 >= r["of"] else "Ages mostly not recorded")
        if not now[k]["activities"]:
            notes[k] = "None at present"
        blank = now[k]["without_participants"]
        if now[k]["activities"] and blank * 3 >= now[k]["activities"]:  # say so when the headcount is clearly partial
            notes[k] = "No participants recorded" if blank == now[k]["activities"] else f"Participants recorded for\nonly {now[k]['activities'] - blank} of the {now[k]['activities']} {'classes' if k == 'cc' else 'groups'}"
    bk = [str(b["book"]) for b in m["books"] if b["book"]]
    notes["sc"] = ("Studying " + ("Book " if len(bk) == 1 else "Books ") + (", ".join(bk[:-1]) + " and " + bk[-1] if len(bk) > 1 else bk[0])) if bk else (
        "None at present" if not now["sc"]["activities"] else "Books not recorded")
    for i, k in enumerate(("cc", "jy", "sc")):
        x = i * (bw + gap)
        ax.add_patch(FancyBboxPatch((x + .03, .03), bw - .06, H - .06, boxstyle="round,pad=0,rounding_size=.08", fc=TINT[k], ec="none"))
        ax.add_patch(plt.Rectangle((x + .16, H - .19), .34, .035, fc=COL[k], ec="none"))
        ax.text(x + .16, H - .36, LABEL[k], fontsize=10.5, weight="bold", color=INK, va="center")
        n = ppl(now[k]["attending"])
        ax.text(x + .16, H - .76, n, fontsize=25, weight="bold", color=INK, va="center")
        a = now[k]["activities"]
        unit = {"cc": ("class", "classes"), "jy": ("group", "groups"), "sc": ("circle", "circles")}[k][a != 1]
        ax.text(x + .16 + .2 * len(n) + .16, H - .75, f"participants\nin {a} {unit}", fontsize=9, color=SOFT, va="center", linespacing=1.15)
        if k == "sc" and len(notes[k]) > 26:
            head_, _, tail = notes[k].partition(" Books ")
            notes[k] = "Studying Books\n" + tail if tail else notes[k]
        ax.text(x + .16, .33, notes[k], fontsize=8.8, color=INK, va="center", linespacing=1.2)
    moves = [mv["cc_jy"], mv["jy_sc"] + mv["cc_sc"]]
    for i, n in enumerate(moves):
        x = (i + 1) * bw + i * gap
        ax.add_patch(FancyArrowPatch((x + .06, H * .5), (x + gap - .06, H * .5), arrowstyle="-|>,head_width=4,head_length=6", lw=2, color=INK if n else "#9aa7b0"))
        ax.text(x + gap / 2, H * .5 + .20, ppl(n) if n else "0", ha="center", va="center", fontsize=14, weight="bold", color=INK if n else SOFT)
        ax.text(x + gap / 2, H * .5 - .24, "recorded as\nmoving on", ha="center", va="center", fontsize=8.2, color=SOFT, linespacing=1.1)
    alt = "; ".join(f"{LABEL[k]}: {ppl(now[k]['attending'])} participants in {now[k]['activities']} activities, {notes[k]}".replace("\n", " ") for k in COL)
    return png(fig), alt + f". Recorded movement this cycle: {ppl(moves[0])} to junior youth groups, {ppl(moves[1])} to study circles."


def small_charts(m):
    hist, places = m["history"], [p for p in m["places"] if p["edu"] + p["dm"]]
    want = [c for c, ok in (("trend", len(hist) >= 3), ("place", len(places) >= 3)) if ok]
    out = []
    for c in want:
        rows = min(len(places), 7)
        w, h = 7.0, (2.2 if len(want) == 2 else 3.0) if c == "trend" else .55 + .22 * rows
        up_ = lambda inches: 1 - inches / h  # a distance from the top edge, as a fraction of the figure
        fig, ax = plt.subplots(figsize=(w, h))
        for sp in ax.spines.values():
            sp.set_visible(False)
        ax.tick_params(length=0, labelsize=8.6, colors=SOFT)
        if c == "trend":
            fig.subplots_adjust(.06, .36 / h, .82, up_(.30))
            xs = range(len(hist))
            series = [("Educational activities", [h["edu"]["activities"] for h in hist], EDU),
                      ("Devotional gatherings", [h["dm"]["activities"] for h in hist], "#7f929e")]
            top = max(max(s[1]) for s in series) or 1
            ends = sorted(((s[1][-1], i) for i, s in enumerate(series)))
            ypos = {i: v for v, i in ends}
            if abs(ends[1][0] - ends[0][0]) < top * .30:
                mid = (ends[0][0] + ends[1][0]) / 2
                ypos[ends[0][1]], ypos[ends[1][1]] = mid - top * .15, mid + top * .15
            for i, (n, v, col) in enumerate(series):
                ax.plot(xs, v, color=col, lw=2, solid_capstyle="round", clip_on=False)
                ax.plot(xs[-1], v[-1], "o", ms=6.5, color=col, mec="white", mew=1.3, clip_on=False)
                ax.annotate(f"{v[-1]}  {n.split()[0]}", (xs[-1], ypos[i]), xytext=(9, 0), textcoords="offset points", va="center",
                            fontsize=9, color=INK, annotation_clip=False)
                other = series[1 - i][1][0]
                close = abs(v[0] - other) < top * .2
                up = v[0] > other or (v[0] == other and i == 0)
                ax.annotate(str(v[0]), (0, v[0]), xytext=(-6, (5 if up else -3) if close else 0), textcoords="offset points", ha="right", va="center", fontsize=9, color=INK, annotation_clip=False)
            ax.set_ylim(0, top * 1.12); ax.set_yticks([])
            ax.axhline(0, color=RULE, lw=1)
            ax.set_xticks(list(xs)); ax.set_xticklabels([f"{date.fromisoformat(h['end']):%b}\n{h['end'][:4]}" if i in (0, len(hist) - 1) or h["end"][:4] != hist[i-1]["end"][:4] else f"{date.fromisoformat(h['end']):%b}\n" for i, h in enumerate(hist)])
            title = "Activities at the close of each cycle"
            alt = title + ". " + " ".join(f"{n}: " + ", ".join(map(str, v)) + "." for n, v, _ in series)
        else:
            if len(places) > 7:
                rest = places[6:]
                places = places[:6] + [dict(name="Other areas", edu=sum(p["edu"] for p in rest), dm=sum(p["dm"] for p in rest))]
            fig.subplots_adjust(.18, .03 / h, .93, up_(.45))
            ys = list(range(len(places)))[::-1]
            peak = max(p["edu"] + p["dm"] for p in places)
            for y, p in zip(ys, places):
                ax.barh(y, p["edu"], height=.62, color=EDU, ec="white", lw=1)
                ax.barh(y, p["dm"], left=p["edu"], height=.62, color=DM, ec="white", lw=1)
                ax.text(p["edu"] + p["dm"] + peak * .02, y, str(p["edu"] + p["dm"]), va="center", fontsize=8.8, color=INK)
            ax.set_yticks(ys); ax.set_yticklabels([p["name"] for p in places], color=INK); ax.set_xticks([])
            ax.set_xlim(0, peak * 1.08)
            title = "Where activities take place"
            for x, col, n in ((.02, EDU, "Educational"), (.18, DM, "Devotional")):
                fig.add_artist(plt.Rectangle((x, up_(.35)), .012, .085 / h, fc=col, ec="none", transform=fig.transFigure)); fig.text(x + .022, up_(.31), n, color=SOFT, fontsize=8.6, va="center")
            alt = title + ". " + " ".join(f"{p['name']}: {p['edu']} educational, {p['dm']} devotional." for p in places)
        fig.text(.02, up_(.11), title, fontsize=10, weight="bold", color=INK, va="center")
        out.append((png(fig), alt, w))
    return out


# ---------- document helpers ----------
def shade(cell, fill):
    e = OxmlElement("w:shd"); e.set(qn("w:val"), "clear"); e.set(qn("w:color"), "auto"); e.set(qn("w:fill"), fill.lstrip("#"))
    pr = cell._tc.get_or_add_tcPr(); v = pr.find(qn("w:vAlign"))
    v.addprevious(e) if v is not None else pr.append(e)


def table(doc, nrows, widths, margins=(40, 90, 40, 90), borders=None):
    t = doc.add_table(rows=nrows, cols=len(widths)); t.alignment = WD_TABLE_ALIGNMENT.CENTER; t.autofit = False
    pr = t._tbl.tblPr
    b = OxmlElement("w:tblBorders")
    for side in ("top", "left", "bottom", "right", "insideH", "insideV"):
        e = OxmlElement("w:" + side); on = borders and side in borders
        e.set(qn("w:val"), "single" if on else "nil")
        if on:
            e.set(qn("w:sz"), "4"); e.set(qn("w:color"), RULE.lstrip("#"))
        b.append(e)
    mar = OxmlElement("w:tblCellMar")
    for side, v in zip(("top", "left", "bottom", "right"), margins):
        e = OxmlElement("w:" + side); e.set(qn("w:w"), str(v)); e.set(qn("w:type"), "dxa"); mar.append(e)
    look, lay = pr.find(qn("w:tblLook")), pr.find(qn("w:tblLayout"))
    look.addprevious(mar) if look is not None else pr.append(mar)
    (lay if lay is not None else mar).addprevious(b)  # the schema fixes the order of these
    for g, w in zip(t._tbl.tblGrid.findall(qn("w:gridCol")), widths):
        g.set(qn("w:w"), str(int(w * 1440)))
    for r in t.rows:
        cs = OxmlElement("w:cantSplit"); r._tr.get_or_add_trPr().append(cs)
        for c, w in zip(r.cells, widths):
            c.width = Inches(w); c.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
    return t


def put(par, text, size=None, bold=None, color=None, italic=None):
    r = par.add_run(text)
    if size: r.font.size = Pt(size)
    if bold is not None: r.bold = bold
    if italic is not None: r.italic = italic
    if color: r.font.color.rgb = rgb(color)
    return r


def tight(par, before=0, after=0, line=1.0, align=None):
    f = par.paragraph_format; f.space_before, f.space_after, f.line_spacing = Pt(before), Pt(after), line
    if align is not None: par.alignment = align
    return par


def picture(par, data, width, alt):
    s = par.add_run().add_picture(data, width=Inches(width))
    for side in ("distT", "distB", "distL", "distR"): s._inline.set(side, "0")
    s._inline.docPr.set("descr", alt); s._inline.docPr.set("title", alt.split(".")[0][:60])


def embed_fonts(path):
    """Embed the four faces so the report looks the same where Fira Sans is not installed."""
    tmp = path + ".tmp"; rels, tags = [], []
    with zipfile.ZipFile(path) as zi, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zo:
        for i, (tag, f) in enumerate(FACES.items(), 1):
            raw = bytearray(open(os.path.join(FONTS, f), "rb").read()); g = str(uuid.uuid4()).upper()
            key = bytes.fromhex(g.replace("-", ""))[::-1]
            for j in range(32):
                raw[j] ^= key[j % 16]
            zo.writestr(f"word/fonts/font{i}.odttf", bytes(raw))
            rels.append(f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="fonts/font{i}.odttf"/>')
            tags.append(f'<w:{tag} r:id="rId{i}" w:fontKey="{{{g}}}"/>')
        for it in zi.infolist():
            if it.filename.endswith("/"):
                continue
            b = zi.read(it.filename)
            if it.filename == "word/fontTable.xml":
                x = b.decode()
                x = re.sub(r'<w:font w:name="Fira Sans".*?</w:font>', "", x, flags=re.S)
                if "xmlns:r=" not in x.split(">", 2)[1]:
                    x = x.replace("<w:fonts ", '<w:fonts xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ', 1)
                x = x.replace("</w:fonts>", f'<w:font w:name="{FONT}"><w:altName w:val="Segoe UI"/><w:charset w:val="00"/><w:family w:val="swiss"/><w:pitch w:val="variable"/>' + "".join(tags) + "</w:font></w:fonts>")
                b = x.encode()
            elif it.filename == "[Content_Types].xml":
                b = b.decode().replace("<Default ", '<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/><Default ', 1).encode()
            elif it.filename == "word/settings.xml" and b"embedTrueTypeFonts" not in b:
                x = re.sub(r"<w:zoom(?![^>]*w:percent)([^>]*)/>", r'<w:zoom w:percent="100"\1/>', b.decode()); z = re.search(r"<w:zoom[^>]*/>", x)
                at = z.end() if z else re.search(r"<w:settings[^>]*>", x).end()
                b = (x[:at] + "<w:embedTrueTypeFonts/>" + x[at:]).encode()
            zo.writestr(it.filename, b)
        zo.writestr("word/_rels/fontTable.xml.rels", '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + "".join(rels) + "</Relationships>")
    os.replace(tmp, path)


# ---------- checks ----------
def check_text(m, nar, names, allow):
    texts = [nar["summary"]] + [s["heading"] + ". " + s["text"] for s in nar["sections"]] + list(nar.get("sources", []))
    full = "\n".join(texts); bad = []
    if re.search(r"[—―]|\s–\s|--", full):
        bad.append("The narrative contains an em dash (or a dash used as one). Rewrite with a comma, a full stop or 'to'.")
    area_words = {w.lower() for p in [m["area"]] + [q["name"] for q in m["places"]] for w in re.findall(r"\w+", p)}
    common = set("""and the of with for home family devotional devotionals children child class classes book group groups junior youth study circle circles
        gathering gatherings monthly sunday neighbourhood community centre center education house room road drive street avenue unit court crescent planning
        visit english club builders team core parents grade spiritual life prayer oneness humanity musical farsi chinese persian holy days committee
        in on at to before after from hold till may lunch topics participant animator animators tutor teacher host school library park west north south east city""".split()) | area_words | {w.lower() for w in allow}
    toks = {w for n in names for w in re.findall(r"[^\W\d_]{3,}", n) if w[0].isupper() and w.lower() not in common}
    hits = sorted({w for w in re.findall(r"[^\W\d_]{3,}", re.sub(r"(^|[.!?:]\s+|\n)(\w)", lambda k: k[0].lower(), full)) if w in toks})
    if hits:
        bad.append("Possible personal or venue names in the narrative: " + ", ".join(hits) + ". Remove them, or pass --allow-name if the word is not a name.")
    known = set()

    def walk(v):
        if isinstance(v, bool) or v is None: return
        if isinstance(v, (int, float)): known.add(int(v))
        elif isinstance(v, dict): [walk(q) for q in v.values()]
        elif isinstance(v, list): [walk(q) for q in v]
        elif isinstance(v, str): known.update(int(q) for q in re.findall(r"\d+", v))
    walk(m)
    body = "\n".join([nar["summary"]] + [s["text"] for s in nar["sections"]])
    used = {int(x) for x in re.findall(r"\b\d+\b", body)} | {WORDS[w] for w in re.findall(r"[a-z]+", body.lower()) if w in WORDS}
    odd = sorted(used - known)
    if odd:
        print("CHECK: these numbers in the narrative are not direct figures in metrics.json; confirm each is a correct sum or difference:", odd)
    if m["small_area"] and any(0 < x < 5 for x in used):
        print("CHECK: this is a small area. Make sure no count of people from 1 to 4 appears in the narrative.")
    return bad


def main():
    p = argparse.ArgumentParser()
    for f in ("metrics", "narrative", "names", "out"): p.add_argument("--" + f, required=True)
    p.add_argument("--charts", choices=["auto", "both", "none"], default="auto"); p.add_argument("--allow-name", nargs="*", default=[])
    a = p.parse_args()
    m, nar, names = (json.load(open(f, encoding="utf-8")) for f in (a.metrics, a.narrative, a.names))
    bad = check_text(m, nar, names, a.allow_name)
    if bad:
        sys.exit("NOT BUILT\n- " + "\n- ".join(bad))
    for f in FACES.values(): fm.fontManager.addfont(os.path.join(FONTS, f))
    plt.rcParams["font.family"] = FONT

    def ppl(n):  # in a small area, one to four people could be recognised
        return "<5" if m["small_area"] and 0 < n < 5 else str(n)

    def change(new, old, people=False):
        d = new - old
        if people and m["small_area"] and (0 < new < 5 or 0 < old < 5 or 0 < abs(d) < 5) and d: return "changed since last cycle"
        return "same as last cycle" if d == 0 else f"{'up' if d > 0 else 'down'} {abs(d)} from {old}"

    doc = Document()
    for q in list(doc.element.body)[:-1]: doc.element.body.remove(q)
    sec = doc.sections[0]; sec.page_width, sec.page_height = Inches(8.5), Inches(11)
    sec.left_margin = sec.right_margin = Inches(.75); sec.top_margin = Inches(.6); sec.bottom_margin = Inches(.65); sec.footer_distance = Inches(.35)
    for name, size, color, b, before, after in (("Normal", 11, INK, False, 0, 5), ("Title", 25, INK, True, 0, 0), ("Heading 1", 12.5, EDU, True, 7, 2)):
        st = doc.styles[name]; st.font.name = FONT; st.font.size = Pt(size); st.font.bold = b; st.font.color.rgb = rgb(color)
        rp = st.element.get_or_add_rPr(); rf = rp.find(qn("w:rFonts"))
        for at in list(rf.attrib): del rf.attrib[at]
        for at in ("ascii", "hAnsi", "cs", "eastAsia"): rf.set(qn("w:" + at), FONT)
        for tag in ("w:spacing", "w:kern"):
            for x in rp.findall(qn(tag)): rp.remove(x)
        pp = st.element.find(qn("w:pPr"))
        if pp is not None:
            for x in pp.findall(qn("w:pBdr")): pp.remove(x)
        st.paragraph_format.space_before, st.paragraph_format.space_after = Pt(before), Pt(after)
        st.paragraph_format.line_spacing = 1.08 if name == "Normal" else 1.0
        st.paragraph_format.keep_with_next = name != "Normal"
    title = f"{m['area']}: cycle of growth"
    doc.core_properties.title = title; doc.core_properties.author = ""; doc.core_properties.comments = ""
    doc.add_paragraph(title, style="Title")
    put(tight(doc.add_paragraph(), 1, 5), period(m["start"], m["end"]) + (" (cycle still in progress)" if m["to_date"] else ""), 11.5, color=SOFT)
    # page one: the narrative
    put(tight(doc.add_paragraph(), 4, 6, 1.15), nar["summary"], 13, color=EDU)
    for sn in nar["sections"]:
        doc.add_paragraph(sn["heading"], style="Heading 1")
        for text in re.split(r"\n\s*\n", sn["text"].strip()):
            put(tight(doc.add_paragraph(), 0, 6, 1.2), text, 11.5)

    # page two: the visuals and tables
    q = doc.add_paragraph(VISUALS, style="Heading 1"); q.paragraph_format.page_break_before = True
    q.paragraph_format.space_before, q.paragraph_format.space_after = Pt(0), Pt(5)
    now, op = m["now"], m["opening"]
    tiles = [(str(now["edu"]["activities"]), "educational activities", change(now["edu"]["activities"], op["edu"]["activities"])),
             (ppl(now["edu"]["attending"]), "participants in them", change(now["edu"]["attending"], op["edu"]["attending"], True)),
             (ppl(now["edu"]["serving"]), "people serving in them", change(now["edu"]["serving"], op["edu"]["serving"], True)),
             (str(now["dm"]["activities"]), "devotional gatherings", change(now["dm"]["activities"], op["dm"]["activities"]))]
    t = table(doc, 1, [1.75] * 4, (70, 130, 70, 60), ("top", "bottom", "insideV"))
    for c, (n, lab, ch) in zip(t.rows[0].cells, tiles):
        put(tight(c.paragraphs[0], 0, 0, .95), n, 23, True, EDU)
        put(tight(c.add_paragraph()), lab, 10, color=INK)
        put(tight(c.add_paragraph()), ch, 9, color=SOFT)

    doc.add_paragraph("Movement through the educational activities", style="Heading 1").paragraph_format.space_before = Pt(9)
    img, alt = pathway(m, ppl)
    picture(tight(doc.add_paragraph(), 1, 8), img, 7.0, alt)

    head = ["Core activity", "Last cycle", "Started", "Ended", "Now", "Participants", "Serving"]
    t = table(doc, 5, [2.2, .8, .75, .7, .7, 1.0, .85], (35, 80, 35, 80), ("top", "bottom", "insideH"))
    h = OxmlElement("w:tblHeader"); t.rows[0]._tr.get_or_add_trPr().append(h)
    for i, (c, x) in enumerate(zip(t.rows[0].cells, head)):
        shade(c, PALE); put(tight(c.paragraphs[0], align=None if i == 0 else WD_ALIGN_PARAGRAPH.RIGHT), x, 9.5, True, SOFT)
    for r, k in zip(t.rows[1:], ("cc", "jy", "sc", "dm")):
        cy = m["cycle"][k]
        vals = [LABEL[k], op[k]["activities"], cy["started"], cy["ended"], now[k]["activities"], ppl(now[k]["attending"]), ppl(now[k]["serving"])]
        for i, (c, v) in enumerate(zip(r.cells, vals)):
            put(tight(c.paragraphs[0], align=None if i == 0 else WD_ALIGN_PARAGRAPH.RIGHT), str(v), 10, i in (0, 4))
    for r in t.rows[:-1]:
        for c in r.cells:
            for q in c.paragraphs: q.paragraph_format.keep_with_next = True

    for img, alt, w in [] if a.charts == "none" else small_charts(m):
        picture(tight(doc.add_paragraph(), 9, 0), img, w, alt)
    f = tight(sec.footer.paragraphs[0])
    put(f, f"Figures from Cultivate as recorded, at the close of {nice(m['end'])}. Serving includes teachers, animators, tutors and hosts.", 8.5, color=SOFT)
    if nar.get("sources"):
        put(tight(sec.footer.add_paragraph()), "Context drawn from messages of the Universal House of Justice: " + "; ".join(nar["sources"]) + ".", 8.5, color=SOFT)
    doc.save(a.out); embed_fonts(a.out)

    whole = "\n".join(x.text or "" for x in Document(a.out).element.body.iter(qn("w:t")))
    if "—" in whole: sys.exit("The document contains an em dash.")
    office = shutil.which("soffice") or shutil.which("libreoffice")
    if not office:
        print("LibreOffice is not available, so the page count was not checked."); return
    folder = os.path.dirname(os.path.abspath(a.out)); stem = os.path.splitext(os.path.basename(a.out))[0]
    prev = os.path.join(folder, "preview"); os.makedirs(prev, exist_ok=True)
    for old in os.listdir(prev):
        if old.startswith(stem): os.remove(os.path.join(prev, old))
    with tempfile.TemporaryDirectory() as prof:
        subprocess.run([office, f"-env:UserInstallation=file://{prof}", "--headless", "--convert-to", "pdf", "--outdir", prev, a.out], check=True, capture_output=True)
    subprocess.run(["pdftoppm", "-png", "-r", "110", os.path.join(prev, stem + ".pdf"), os.path.join(prev, stem)], check=True)
    pages = sorted(x for x in os.listdir(prev) if x.startswith(stem) and x.endswith(".png"))
    print(f"{a.out}: {len(pages)} page(s). Look at: " + ", ".join(os.path.join(prev, x) for x in pages))
    if len(pages) != 2: sys.exit("The narrative or the visuals run past their own page. Cut words from the narrative, not type size; if the visuals are too long, use --charts none.")
    for n, part in ((1, "narrative"), (2, "visuals")):
        box = subprocess.run(["pdftotext", "-bbox", "-f", str(n), "-l", str(n), os.path.join(prev, stem + ".pdf"), "-"], check=True, capture_output=True, text=True).stdout
        ws = [(float(y0), float(y1), w) for y0, y1, w in re.findall(r'yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">(.*?)</word>', box)]
        foot = max(y0 for y0, _, w in ws if w == "Figures")
        dark = Image.open(os.path.join(prev, pages[n - 1])).convert("L").point(lambda v: 255 * (v < 235))  # counts pictures as well as text
        low = dark.crop((0, 0, dark.width, int((foot - 2) / 72 * 110))).getbbox()
        room = foot / 72 - low[3] / 110 - .08
        print(f"Room left on page {n} ({part}): {room:.2f} in.")
        if n == 1 and room < .3: print("CHECK: page one is very tight. Cut a line or two so that Word does not push text onto another page.")
        if n == 1 and room > 3.5: print("CHECK: page one is more than a third empty. Develop the interpretation if the data supports it, but do not pad.")
        if n == 2 and room < .2: print("CHECK: page two is very tight, and Word may push a chart onto a third page.")

if __name__ == "__main__":
    main()
