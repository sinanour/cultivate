# How the figures are counted

**Dates.** The opening position is the close of the day before the cycle starts, so activities beginning on the first day count as developments of that cycle. An activity whose end date falls in the cycle has ended in it. Opening + started - ended = now. Planned activities, and those cancelled on the day they began, are left out.

**Study circles.** Activities with a book number or "study circle" in their name count as study circles even when recorded as devotional gatherings, which is how they are often entered. They are then not counted as devotional gatherings. Cultivate's own dashboard will therefore show more devotional gatherings and fewer study circles; the total is the same. `quality.reclassified_study_circles_now` says how many are affected.

**People.** Each person is counted once per category, so categories can add up to more than the total.
- `participants`: people with the role Participant. `unnamed`: extra participants entered only as a number. `attending`: both together.
- `serving`: people with any other role (teacher, animator, tutor, host). Someone can be both.
- `people`: everyone, in any role.
- `without_participants`: activities with nobody recorded as a participant. A high share means the headcount is too low.

**Movement** (`cycle.movement`, and `previous.movement` for the cycle before). Each counts people, using all earlier history:
- `entered`: first ever time as a participant in an educational activity.
- `cc_jy`, `jy_sc`, `cc_sc`: first time in a later stage after having been in an earlier one. The second arrow in the visual adds the last two.
- `book`: began a higher book than any studied before.
- `advanced`: anyone in the previous two groups, counted once.
- `began_serving`: first ever serving role in an educational activity.
- `new_in_*`: first time in that stage, whatever came before.

When a person's joining date is blank, the activity's start date is used. Anyone who joined an existing activity later is then dated too early, so movement is undercounted. Compare `quality.with_join_date` with `quality.rows` before drawing conclusions: if few rows have a date, zero movement means "not recorded", not "none".

**Readiness.** Ages at the close of the cycle, for participants with a known birthdate. `near` is 11 or older in children's classes and 14 or older in junior youth groups. `age_11_to_14` are of junior youth age and `age_15_plus` are youth or older. Always give the number of known ages with it.

**Privacy.** Places where fewer than five people take part are combined as "Other areas". In an area with fewer than 25 people, counts of people from 1 to 4 appear as "<5".

**Previous cycles.** For a cycle of about three months, earlier boundaries are three months back, moved by up to a week to a date on which several activities began.
