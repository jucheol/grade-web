# grade.daonio.com

A static page for end-of-term grading: load a Canvas gradebook CSV, apply a flat curve,
set letter cutoffs on a distribution chart, check class GPA, and export the result.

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
Defaults: base column `Unposted Final Score`, curve 0, cutoffs A 90 / B 77 / C 70 / D 60.

`?demo=451` or `?demo=458` loads synthetic sample data.

## Layout

```
index.html, style.css
src/csv.js       RFC 4180 parser (quotes, commas, BOM)
src/canvas.js    Canvas CSV -> students, cohorts, assignments, warnings
src/grading.js   curve, letters, GPA, gaps, target-GPA search (pure functions)
src/chart.js     SVG distribution chart with draggable cutoffs
src/export.js    grades CSV, decision JSON, SHA-256
src/app.js       state, page wiring, localStorage settings
src/demo-data.js synthetic sample data (generated)
tests/           node --test; fixtures/generate.js builds the synthetic CSVs
```

No build step and no dependencies. Run tests with `node --test`; serve locally with
`python3 -m http.server` and open http://localhost:8000/.

Hosted on GitHub Pages at https://grade.daonio.com (DNS: CNAME `grade` → `jucheol.github.io`).
