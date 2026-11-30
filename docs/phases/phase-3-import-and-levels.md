# Phase 3: Import and levels

Goal: the admin can bulk import cleaned data, and levels move up automatically each session or by hand.

## Deliverables
P3-01 Templates
- GET /imports/templates/:type (students or staff): an XLSX with the exact column headers the importer reads, one header row, an instructions sheet, and data-validation dropdowns for enum columns. Generated with exceljs.

P3-02 Upload, parse, clean, validate, preview
- POST /imports/upload-url returns a presigned URL for an XLSX or CSV (max 10 MB, type checked).
- POST /imports (body fileKey, type, duplicatePolicy SKIP or UPDATE) creates an IMPORT job. The worker reads the file in chunks (streaming, no whole-file load), writes one ImportRow per source row with raw and normalized data, status and messages, and sets the stage to PREVIEW_READY.
- Cleaning follows BRIEF rule 10 exactly: Excel serial dates and day/month/year text with stray spaces; phone numbers that lost the leading 0 (store +234); state abbreviations (AKS and others, via a lookup table in code that is easy to extend); rank alias mapping; stripping trailing full stops and padding from names and values; splitting a single SURNAME, FIRSTNAME column; ignoring a sheet that duplicates people already on another sheet in the same file (the sample has a TECHNOOGIST sheet that repeats NON_TEACHING people); never deriving the department from a matric number; faculty, department, campus and programme matched against the lists (unmatched rows get an ERROR with the unmatched value); qualification cells kept as text.
- Row status: READY, WARNING (auto-fixed, with a message per fix), ERROR (cannot import, with reasons).
- GET /imports/:id (stage, counts), GET /imports/:id/rows (filter by status, paginated).

P3-03 Commit, report, idempotency
- POST /imports/:id/commit starts a commit job: inserts or updates in batches inside transactions, creates students and staff with status APPROVED, sets student level from the rule or from the row if valid, writes LevelHistory (source IMPORT), and never saves half a batch. Re-running the same file creates no duplicates (unique numbers decide). With UPDATE policy only the provided non-empty columns change.
- GET /imports/:id/report returns a signed link to a result XLSX listing created, updated, skipped and rejected rows with reasons.
- Imports only allowed for ADMIN. The commit refuses if there are unresolved ERROR rows unless the request sets skipErrors true.

P3-04 Manual level controls
- PATCH /students/:id/level (action increment, decrement or set; reason required): stays inside [startLevel, finalLevel], writes LevelHistory (source MANUAL).
- POST /students/level/bulk-increment (body filter or ids, action increment or decrement, reason, preview): with preview true returns counts, a sample, and who would be skipped and why; with preview false executes as a LEVEL_BULK job (chunked) and writes LevelHistory.
- POST and DELETE /students/:id/hold-back. GET /students/:id/level-history.

P3-05 Automatic yearly progression
- POST /progression/preview (dry run for the current session), GET /progression/runs, POST /progression/runs (run now for the current session), POST /progression/runs/:id/undo, and the nightly scheduler task and internal endpoint from Phase 1 (replace the stub), all implementing BRIEF rule 4 exactly, including chunking, resume, one run per session, skip reasons, holdBack reset, extraYears recompute and the undo rule.

P3-06 Extra year
- Compute extraYears per BRIEF rule 3 on progression, import and manual level changes. Filter extraYear on the student list works. Students past maxExtraYears are returned by a filter exceedsMax=true on GET /students. Nobody is withdrawn automatically.

## Endpoints in this phase
GET /imports/templates/:type, POST /imports/upload-url, POST /imports, GET /imports/:id, GET /imports/:id/rows, POST /imports/:id/commit, GET /imports/:id/report; PATCH /students/:id/level, POST /students/level/bulk-increment, POST and DELETE /students/:id/hold-back, GET /students/:id/level-history; POST /progression/preview, GET and POST /progression/runs, POST /progression/runs/:id/undo; internal nightly trigger.

## Tests required
- Cleaning unit tests, one per rule, using the sample problems: serial 34151 and 23195, text dates with spaces, 8064087437 becomes a +234 number, AKS becomes Akwa Ibom, padded values, SNR LECTURER and SNR. LECTURER map to SENIOR LECTURER, ABRAHAM. loses the dot, SURNAME, FIRSTNAME splits, duplicate sheet ignored.
- A fixture workbook test: test/fixtures/SAMPLE_DATA.xlsx (or a generated equivalent) imports end to end through the worker, producing the expected counts of READY, WARNING and ERROR rows.
- Idempotency: importing the same file twice creates no duplicates; SKIP and UPDATE policies behave as specified; a failure in the middle of a batch leaves no partial batch.
- Chunking and resume: a large generated file (for example 5,000 rows) completes across several chunks; stopping the worker midway (simulated crash) and restarting it gives the same final result; memory stays flat (the import streams).
- Validation: unmatched campus, faculty, department or programme gives ERROR with the value; a level outside the rule gives ERROR; only ADMIN can import (403 for others).
- Manual level: increment, decrement, set, bounds, reason required, history rows, bulk preview versus execute, skipped students reported.
- Progression with an injectable clock: runs only when the current session's start date has arrived; one run per session (second call changes nothing, including when the scheduler, the boot catch-up and the QStash endpoint all fire); held-back students skipped and flag cleared; final-level students skipped and counted; students without a rule skipped and listed; non-APPROVED students skipped; chunk boundary correctness with more than 1000 students; resume after interruption; undo reverts only students whose latest history row belongs to the run; undo refused after undoWindowDays.
- Extra year: formula cases (inside duration, exactly one year over, deferred years subtracted, held back mid-programme), exceedsMax filter, never withdrawn.

## Done when
The gate passes and an import of the sample workbook shows its preview, commits, and the same file imported again creates nothing new; a manual progression run moves a test cohort up one level.
