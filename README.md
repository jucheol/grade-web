# grade-web

A static page for end-of-term grading: load a Canvas gradebook CSV, apply a flat curve,
set letter cutoffs on a distribution chart, check class GPA, and export the result.

Open it at https://jucheol.github.io/grade-web/

## Privacy

- No server. Parsing, grading and file generation all happen in the browser.
- The page's Content-Security-Policy sets `connect-src 'none'`, so the page cannot send data anywhere.
  No external scripts, fonts, CDNs or analytics.
- Only settings (base column, curve, cutoffs, borderline, target GPA) are saved, in `localStorage`,
  per course and term. Student data is never stored; reload the page and load the CSV again.
- This repository contains no student data. Test fixtures are synthetic (invented names and IDs).

## Use

1. Canvas → Grades → Export → CSV. Drop the file on the page.
2. Pick a course tab (a CSV with several course numbers in `Section`, e.g. CECS 458/558, becomes several tabs).
3. Set the curve (number or slider) and cutoffs (inputs, or drag the lines on the chart; click a gap
   marker to move the nearest cutoff to the middle of that gap). Everything redraws immediately.
4. Optional: enter a target class GPA to get the minimal curve that reaches it, then Apply.
5. Mark exclusions (e.g. withdrawals) and letter overrides with a reason.
6. Export the grades CSV (name order, for Faculty Center) and the decision JSON. Keep both in a private folder.
   Loading a decision JSON later restores its settings and marks (it warns if the CSV's SHA-256 differs).

Rules: `curved = base + curve` (not capped at 100); letter is A if `curved ≥ A`, and so on, with no rounding;
GPA points A 4, B 3, C 2, D 1, F 0 (no +/−); excluded students are left out of GPA and distribution.
Defaults: base column `Unposted Final Score`, curve 0, cutoffs A 90 / B 80 / C 70 / D 50.

The **Canvas** column shows the letter Canvas's default scheme (A 90 / B 80 / C 70 / D 60, also the
CSULB Faculty Center grade-pull table) gives the base score, before the curve: the grade Canvas itself
would show. Students whose letter here differs are marked in the table (red edge, `≠` chip), counted in
the summary, and listed alone with **Canvas ≠ only**. These are the students whose grade changes from
Canvas's because of the curve, the cutoffs or a letter override. The grades CSV includes this letter as
`Canvas Default Letter`.

## Checking the Faculty Center grade roster

After entering (or importing) grades in Faculty Center, open the class's **Grade Roster** (click
**View All** if it is split into pages, and **Save** if you changed grades), then save the page from the
browser as a single file (Chrome: *Save page as… → Webpage, Single File*, `.mhtml`). Drop that file on
this page, together with or after the Canvas CSV. Several rosters (e.g. CECS 458 and CECS 558) can be
dropped at once.

- The roster goes to the course tab with the same course number (otherwise the tab sharing the most
  students). Students are matched by ID (Faculty Center ID = Canvas `SIS User ID` without leading zeros).
- A box under the summary shows the class, term, roster type and approval status, and counts students
  whose roster grade is the **same** as the letter here, **different**, **not entered**, Canvas students
  **not on the roster**, and students **only on the roster** (listed by name, with official grade and
  grading basis, e.g. a withdrawal `W`).
- The **Roster** column shows each student's roster grade (`≠` chip when it differs, `none`, `missing`);
  **Roster ≠ only** lists just those students. The grades CSV includes `Roster Grade`.
- The roster is read only in this browser tab, like the CSV, and is not stored. It is read from the
  page's PeopleSoft field ids (`GRADE_ROSTER_EMPLID$n`, `DERIVED_SR_RSTR_CRSE_GRADE_INPUT$n`, …); if
  Faculty Center changes its page, the file will be reported as unreadable.

## Layout

```
index.html, style.css
src/csv.js       RFC 4180 parser (quotes, commas, BOM)
src/canvas.js    Canvas CSV -> students, cohorts, assignments, warnings
src/grading.js   curve, letters, GPA, gaps, target-GPA search (pure functions)
src/chart.js     SVG distribution chart with draggable cutoffs
src/export.js    grades CSV, decision JSON, SHA-256
src/roster.js    Faculty Center grade roster (.mhtml) reader and comparison
src/app.js       state, page wiring, localStorage settings
tests/           node --test; fixtures/generate.js builds the synthetic CSVs,
                 fixtures/roster.js the synthetic roster (.mhtml)
```

No build step and no dependencies. Run tests with `node --test`; serve locally with
`python3 -m http.server` and open http://localhost:8000/.

Hosted on GitHub Pages at https://jucheol.github.io/grade-web/
