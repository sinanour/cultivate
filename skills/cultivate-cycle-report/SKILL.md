---
name: cultivate-cycle-report
description: Creates a two-page Word report (narrative on one page, visuals on the other) on a cycle of growth (a "quarter") for a cluster, city, neighbourhood or any other geographic area recorded in Cultivate, focused on movement through children's classes, junior youth groups and study circles. Use it whenever someone asks for a quarterly report, cycle report, cluster report, reflection gathering summary, or an overview of community-building developments in an area over a period, even if they do not mention Cultivate or Word. Not for looking up single records or editing Cultivate data.
---

# Cultivate cycle report

Produce a two-page Word report on one cycle of growth in one geographic area: the narrative fills page one, and the visuals and tables fill page two. Readers know the core activities, so do not explain them. What they lack is a clear picture of what moved, what did not, and what that suggests for the next cycle.

Work in a new private folder (called WORK below). S is this skill's `scripts` folder. Needs Python with `python-docx` and `matplotlib` (`pip install --break-system-packages python-docx matplotlib` if missing); LibreOffice and `pdftoppm` for the page check.

## 1. Settle the inputs

Two inputs are required: a **geographic area** and a **start and end date**. If either is missing, ask before collecting data, in one message. Do not guess: a report on the wrong area or period looks just as convincing as the right one.

- **Area:** find it with `list_geographic_areas` and `filter[name]`. It may be of any type (a cluster is often recorded as a city or region). If several match, or none does, show the choices and ask.
- **Dates:** a cycle often does not match a calendar quarter. If only the area is known, first do the activities part of step 2, run `analyze.py dataset.json --suggest-cycles`, and offer the last complete cycle and the current one as choices, alongside entering other dates. A cycle ends the day before the next one starts. "Last quarter" or "this cycle" is not a date range: propose exact dates and have the person confirm.
- A cycle still in progress is fine. The report then covers it to date and says so.

## 2. Collect the data (read only)

Only use Cultivate's `list_*`, `get_*` and `export_*` tools. Never change records, even to fix a mistake you notice.

Results over 100,000 characters are cut off, with a note at the very end that is easy to miss. Exports ignore paging and activity filters. So collect, look for gaps, and fill only the gaps:

1. `list_activities` with `geographicAreaId`, `limit` 50, and every `page`.
2. `export_participation_csv` for the whole area, once.
3. `get_engagement_metrics` for the area with the cycle's dates, ungrouped. Add up the counts in `roleDistribution`: this is the expected number of participation rows.
4. For an area with areas inside it, `list_geographic_areas` with `geographicAreaId`.
5. Run:
   ```
   python3 S/collect.py --area-id ID --area-name "NAME" --activities F... --participation F... --areas F --expected-rows N --out WORK
   ```
   It lists activities still missing. If many are missing, export the areas inside this one, largest first. If few, call `list_activity_participants` for each. Pass all files again, old and new. Repeat until it prints `complete`. If it cannot be completed, tell the person what is missing before going on.

Large results are normally saved to a file whose path you are given: pass that path. Results shown to you directly are small: write them to a file as the slim rows described at the top of `collect.py`, including names so the privacy check can look for them.

`dataset.json` contains no names. Work from it, not from the raw results.

## 3. Work out the figures

```
python3 S/analyze.py WORK/dataset.json --start YYYY-MM-DD --end YYYY-MM-DD --out WORK/metrics.json
```

It compares with the previous cycle, whose start it estimates from the dates activities began. Check `prev_start` looks right, and use `--prev-start` if not. Read `references/definitions.md` before interpreting the figures. As a check, `now.all.activities` and `now.all.people` should equal `uniqueActivities` and `uniqueParticipants` from `get_growth_metrics` with period DAY on the cycle's last day, when every activity belongs to one of the four core categories.

## 4. Read the messages, every time

Follow `references/messages.md`. Read the current messages afresh for each report, even if you read them recently, because new ones are published and guidance develops.

## 5. Write the narrative

Write `WORK/narrative.json`:

```json
{"summary": "One sentence: the main development of the cycle.",
 "sections": [
  {"heading": "Movement", "text": "..."},
  {"heading": "Where things stand", "text": "..."},
  {"heading": "Looking ahead", "text": "..."}],
 "sources": ["31 December 2025", "Riḍván 2026"]}
```

The narrative has page one to itself, under the title and the summary. The figures, tables and charts follow on page two, so the text must make sense without them beside it. Keep these three sections; their headings may vary. A blank line (`\n\n`) in `text` starts a new paragraph: use it to keep paragraphs short.

- **Length:** aim for 350 to 440 words in the sections, which fills most of page one. It must not run past that page. Use the space to interpret more fully, not to list more figures. When there is little to report, stop short and leave the space rather than pad.
- **Lead with movement:** people entering, advancing to the next stage or book, and beginning to serve, set against the previous cycle. Then those ready for a next step. Growth in numbers comes second.
- **Interpret, do not recite.** Page two already carries the figures. Say what a figure means and connect figures to each other.
- **Be truthful about gaps.** Say "none was recorded" rather than "no one moved", and mention a gap in the records when it changes how a figure should be read (see `quality` and `without_participants`). Do not attribute causes the data cannot show, and do not overstate small changes.
- **No individuals.** No names of people, families, homes or activities, and no description that points to one person, such as "a 14-year-old in" a named neighbourhood. In a small area (`small_area` true) write "a few" for any count of people from 1 to 4.
- **Style:** plain, warm and direct. No em dashes, and no other dash used in place of one. "Looking ahead" offers one or two possibilities for the friends to consult on, not instructions. Avoid the language of campaigns, targets and recruitment.

## 6. Build and look

```
python3 S/build_report.py --metrics WORK/metrics.json --narrative WORK/narrative.json --names WORK/private_names.json --out "WORK/AREA cycle report START to END.docx"
```

Follow every `CHECK` line. Then open the preview images and look at both pages: the narrative alone on page one, the visuals alone on page two, and nothing clipped, overlapping or stranded. The build fails unless the report is exactly two pages. To fit, cut words; never shrink the type. `--charts none` leaves out the lower charts when they add nothing.

## 7. Deliver

Send the Word file. In the reply, give the headline in a sentence or two, then briefly list anything the person may want to correct in Cultivate, such as study circles recorded as devotional gatherings, groups with no participants, or missing joining dates and birthdates. Give counts, and keep these notes out of the report except where the narrative needs them. Link the messages used. Finally delete WORK apart from the report, since it holds personal information.
