# Marksheet

Marksheet is a local-first web app for creating printable multiple-choice answer sheets and storing scanned scores in a subject gradebook.

## Start the app

On this computer, double-click **`Start-Marksheet.cmd`**. Keep its terminal window open, then use the browser page it opens at:

`http://127.0.0.1:4173`

The app has no package dependencies. If the bundled Codex Node.js runtime is unavailable, install Node.js 22.5 or newer and run `npm start`.

## Workflow

1. Create a subject.
2. Paste roster rows as `student number, student name, section`.
3. Create a test, choose 1–100 items and 2–5 choices, then complete its answer key.
4. Use **Print / PDF**. Marksheet creates a personalized A4 sheet for every student.
5. Print the browser page or choose **Save as PDF** in the print dialog.
6. Open **Scan sheets**, photograph one completed sheet, align the orange handles over the black registration squares, and review the detected answers.
7. Save the score. It appears under that test's gradebook column.

## Identification and storage

- Student ID is always derived from the last six digits found in the student number.
- Every answer sheet has a database UUID plus a unique 24-bit optical code with a checksum.
- The optical code identifies the exact student/test sheet even if the written name is blank.
- Scores are stored in `data/scanner.db`, a SQLite database created on first launch.
- **Export CSV** downloads the visible subject gradebook with one score column per test.

## Scanning tips

- Keep the sheet upright and include all four black corner squares.
- Use even lighting and avoid shadows over bubbles.
- Fill one bubble completely with dark pen or pencil.
- If the optical block is damaged, enter the numeric sheet code printed below it.
- Orange answers in the review panel are blank or ambiguous and should be checked before saving.

