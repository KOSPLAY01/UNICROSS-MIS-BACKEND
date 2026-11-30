# UNICROSS MIS Portal: Product Requirements Document

Draft v0.2, simplified | 16 November 2026 | Next.js, NestJS, Prisma, Neon Postgres, object storage

## 1. Overview

A web portal where students and staff of the university sign up and fill in their own details, and an admin manages everything: filtering records, approving sign-ups, bulk importing from Excel, printing ID cards and moving students up a level each year. Students and staff log in to see their details and a virtual ID card that they can view but not print.

**Goals**

- One clean record per person, with predefined lists so the data is consistent.
- Two ways in: people sign up and fill their own details, or the admin bulk imports an Excel sheet.
- The admin prints ID cards, one at a time or in bulk, and each card has a QR code anyone can scan to verify it.
- Levels move up automatically every session, and the admin can also move them by hand.

**Not in this version:** results, fees, course registration, payroll, hostel allocation.

### How it works at a glance

&#91;embedded content: flow · two ways in, one active record, three ways to use it\]

Both paths end in one active record. An approved record gets an ID card automatically: students and staff only view theirs, the admin prints, and anyone can verify a card with its QR code. Levels move up every session.

## 2. Who does what

| Role | Can do |
| --- | --- |
| Admin | See, filter, edit and export every record; approve sign-ups; bulk import; manage the lists; print ID cards; revoke and reissue cards; increment levels automatically or by hand; view the audit log |
| Student | Sign up, fill details and upload a passport photo; see own details; edit own phone and address; view the virtual ID card. Cannot print |
| Staff | Sign up, fill details and upload a passport photo; see own details; edit own phone and address; view the virtual ID card. Cannot print |

**Scenario:** The admin filters Campus = Calabar, Faculty = Computing, Level = 200, selects all, and clicks Print ID cards. One PDF comes out with a front and back page for every student.

## 3. Sign-up

1. **Create an account.** Choose student or staff, enter email, phone and a password. An email code verifies the account (no SMS).
2. **Fill in the details.** A form in steps, saved automatically so the person can stop and continue later. Most fields are picked from predefined lists (tables below).
3. **Upload a passport photo.** Required. The page shows a circle guide, because the card crops the photo to a circle, and resizes phone photos before upload.
4. **Submit.** The record is marked Pending.
5. **Admin approves.** One by one or in bulk. The admin can also return a record with a reason, and the person fixes it and resubmits.
6. **Approved.** The person can see their details and virtual ID card, and the admin can print the card.

### What is predefined and what is typed

**Students**

| Field | How it is filled |
| --- | --- |
| First, middle and last name | Typed |
| Matric number, JAMB registration number | Typed, checked for duplicates as they type |
| Phone, email | Typed; the email is verified by a code |
| Address | Typed |
| Guardian name, phone, address | Typed (the address has a same-as-mine tick box) |
| Sex, marital status, blood group (required), guardian relationship | Dropdown |
| Campus | Dropdown |
| Faculty, then department, then programme | Linked dropdowns: each list shows only what belongs to the choice above it |
| Entry mode, entry session | Dropdown |
| Level | New student: set automatically from the programme and entry mode. Continuing student: dropdown of the levels that programme has |
| State of origin, then LGA | Linked dropdowns |
| Passport photo | Upload, required |

**Staff**

| Field | How it is filled |
| --- | --- |
| First, other and surname | Typed |
| Computer number | Typed, checked for duplicates |
| Phone, email | Typed; the email is verified by a code |
| Staff type | Dropdown: Academic, Library, Non-teaching. Decides which fields and ranks show |
| Sex, blood group (required), staff category | Dropdown |
| Campus | Dropdown |
| Faculty, then department | Linked dropdowns |
| Rank | Dropdown filtered by staff type |
| Salary structure, grade level | Filled in automatically from the rank |
| State of origin, then LGA | Linked dropdowns |
| Date of birth, first appointment, confirmation, present rank | Date picker, checked against each other |
| Area of specialization | Typed (academic and library staff) |
| Qualifications | Rows added one at a time: degree (dropdown), field, institution, year |
| Passport photo | Upload, required |

The admin manages these lists: campuses, faculties, departments, programmes, ranks, staff categories, entry modes, academic sessions. These are built in: sex, marital status, blood group, guardian relationship, degrees, states and LGAs. All lists must be loaded before sign-up opens, because the dropdowns depend on them.

The sample sheet shows why lists matter: a state typed as AKS, the same rank spelled three ways, and a department repeated in the course column.

## 4. Admin side

- **Dashboard:** counts by campus, faculty, level and staff type.
- **Student list** with search by name, matric number or phone, and filters for campus, faculty, department, programme, level, entry session, entry mode, sex, state, status and extra year.
- **Staff list** with search and filters for campus, faculty, department, staff type, rank, staff category, sex, state and status.
- **Edit or deactivate** any record. Deactivated records are hidden, not deleted.
- **Approve sign-ups** (single or bulk) and return them with a reason.
- **Bulk import** from Excel (section 8).
- **Export** any filtered list to Excel.
- **ID cards:** select one person, a filtered list or a hand-picked set, and print; revoke or reissue lost cards (section 6).
- **Level increment:** automatic each session, plus by hand (section 7).
- **Lists:** add and edit campuses, faculties, departments, programmes (with start level and duration per entry mode), ranks and sessions, and set the maximum number of extra years.
- **Audit log** of every create, edit, import, print and login.

## 5. Student and staff side

- **My details:** everything they filled in, with status (Pending, Approved or Returned). After approval they can edit only their phone and address.
- **Virtual ID card:** shown on screen with a flip between front and back, laid out like the printed card (which shows no level) and always current. There is no print or download button, the page hides itself when printed, and the photo is served through a short-lived link. Screenshots cannot be prevented, but a screenshot of a card is harmless because the QR code always checks the live status.

## 6. ID card and QR verification

- **Printed by the admin only,** as a PDF in portrait card size (54 x 85.6 mm), single or in bulk. The design follows the card you shared: blue and white checker pattern, the UNICROSS crest at the top, a round photo, and the campus on a tag at the bottom right.
- **Front of the student card:** crest, University of Cross River State, STUDENT ID CARD, round photo, full name, programme, matric number, phone number, blood group, expiry year, QR code and the campus name. The card shows no level, so the yearly level increment never makes a printed card out of date.
- **Staff card:** the same design with STAFF ID CARD. The lines under the name are assumed to be department, computer number, phone number and blood group, and no expiry line; to confirm with a staff card sample.
- **Back of the card:** not seen yet. Assumed to carry the university address and return-if-found text.
- **Expiry** is printed as a year only. Student rule: entry session start year plus the programme duration, so a student who entered in 2023 on a 4-year programme gets 2027. An extra-year student keeps the same card: the live expiry on the QR page moves forward each year, so no reprint is needed. Staff cards have no expiry; a staff card stays valid until the admin deactivates the staff record.
- **Blood group** is required at sign-up for both students and staff, so every card can carry it.
- **Photo** is cropped to a circle on the card, so the sign-up screen shows a circle guide and asks for the head centred with some space around it.
- **QR code** holds only a web address with a random token, no personal data. On your card it is about 12 mm square, so the address and token are kept short to keep the code simple, with a clear border and a high error-correction level. Test it on common phones before the first big print.
- **Scanning** opens a public page that shows Valid, Expired or Revoked. When Valid it shows the photo, name, programme or department, campus, ID number and, for students, the expiry year. Nothing else (no phone, blood group, address or date of birth). Expired and Revoked show no personal details.
- **Cards are created automatically on approval,** each with a card number and token. A lost card is revoked at once, so its QR shows Revoked, and a reissue creates a new card number and token.
- Every print is logged with who printed and when.

**Scenario:** A security officer scans a student's card at the gate. The page shows a green Valid banner with the photo. If the card had been reported lost, the page shows Revoked and nothing else.

## 7. Yearly level increment

**Rules.** For each programme and entry mode the admin sets a start level and a duration in years. For example, a UTME student on a 4-year programme starts at 100 and finishes at 400; a Direct Entry student starts at 200 and finishes at 400. A new student gets the start level automatically.

**Automatic.** Each academic session has a start date. On that date, a scheduled job moves every approved, active student up one level, never above the final level, and records the change. The virtual ID card and the QR page update immediately, because they read the live level.

**By hand.** The admin can:

- Increment or decrement one student, or set a level, with a reason.
- Increment a whole filtered group in one action (for example all 100-level Computing students), with a preview first.
- Hold a student back so they stay at their level at the next automatic run (repeat year).
- Undo the last automatic run within 7 days (to confirm). Students changed by hand since are left alone.

**Extra year.** A student still active after the normal duration stays at their final level and is marked Extra year 1, 2 and so on. The admin can filter by it. Deferred sessions are not counted. The admin sets the maximum number of extra years; a student past it is flagged for review, and nobody is withdrawn automatically.

**Staff.** No yearly job. Years of service and due dates are worked out from the dates already stored, and rank changes are entered by the admin.

Without a results module, the system cannot tell who failed, so everyone advances unless the admin holds them back.

## 8. Bulk import

The admin uploads an XLSX or CSV for staff or students, using a template. The system reads it, cleans it, and shows a preview of rows that are ready, rows with warnings (fixed automatically) and rows with errors. Nothing is saved until the admin confirms, a failed import never saves half the rows, and uploading the same file twice never duplicates records. A result file lists what was created, updated, skipped or rejected.

What the sample data needs cleaning for:

- Dates arrive as Excel serial numbers (34151) or day/month/year text with stray spaces.
- Phone numbers lose their leading 0.
- State names are abbreviated (AKS) or padded with spaces.
- Rank spellings vary (SNR LECTURER, SNR. LECTURER, SENIOR LECTURER), so a rank alias list maps them.
- Names carry trailing full stops, and the non-teaching sheet has one name column in SURNAME, FIRSTNAME order.
- The TECHNOOGIST sheet repeats people already on the NON\_TEACHING sheet.
- Matric numbers do not always match the department code, so the department is never guessed from them.
- Every student shows entry session 2025/2026, though matric numbers start with 19 and 24. This must be fixed, because the level increment depends on the entry session.
- Qualifications are one text cell, such as Ph.D Parasitology 1999, and are kept as text on import.

Imported people can claim their record later by signing up with their matric or computer number and a code sent to the email on record.

## 9. Data model (Prisma)

| Table | Key fields |
| --- | --- |
| users | email, password hash, role (admin, student, staff), email verified, linked student or staff |
| campuses | name |
| org\_units | name, type (faculty or department), parent, campus |
| programmes | name, department |
| programme\_entry\_rules | programme, entry mode, start level, duration in years |
| ranks, rank\_aliases | name, type (academic, library, non-teaching), salary structure, grade level; alias to rank |
| academic\_sessions | label (2026/2027), start year, is current, start date for the yearly increment |
| students | matric number, JAMB number, names, contact, sex, marital status, blood group, programme, entry mode, entry session, level, hold back, extra years, deferred years, state, LGA, campus, status, photo |
| guardians | student, name, phone, address, relationship |
| staff | computer number, names, contact, sex, blood group, staff type, category, campus, org unit, rank, dates (birth, first appointment, confirmation, present rank), specialization, state, LGA, status, photo |
| staff\_qualifications | staff, degree, field, institution, year |
| level\_history | student, from level, to level, session, source (auto, manual, undo, import), reason, by whom, when |
| id\_cards | holder, card number, token, status (active, revoked, expired, replaced), issued, expires |
| id\_card\_prints | card, printed by, printed at |
| jobs, import\_jobs, import\_rows | jobs: type, status, progress, result file, attempts, lock time (background work runs from this table); import\_jobs: type, file, stage, counts, report file; import\_rows: one row per imported row with its cleaned values, status and messages |
| audit\_logs | user, action, record, before and after, time |
| settings | maximum extra years, undo window for the yearly increment |

Record status is one of Draft, Pending, Approved, Returned or Inactive. Matric number, JAMB number and computer number are unique. Fixed lists (sex, marital status, blood group, relationship) are Prisma enums; lists that change are tables the admin manages.

## 10. Tech stack

- **Frontend:** Next.js with TypeScript.
- **Backend:** NestJS with TypeScript, validating every request and checking the user's role on every route. Deployed on Render as a normal Node web service, with Swagger docs at /api/docs.
- **Database:** Neon Postgres, with Prisma for the schema and migrations. Use the pooled connection for the running API and the direct connection for migrations; check the current Prisma and Neon guides for the exact setup. Neon branches serve staging and import testing.
- **Object storage:** an S3-compatible bucket (private) for passport photos, import files and print PDFs, with short-lived signed links.
- **Background jobs:** imports, bulk ID card PDFs and the yearly level increment, each job is a row in a Postgres jobs table that a worker inside the API works through in small, resumable steps, with a scheduled task for the nightly level increment; an Upstash QStash schedule pings the health endpoint to keep a free Render instance awake.
- **PDF and QR:** QR codes generated on the server as SVG; card PDFs drawn from the card artwork with a pure JavaScript PDF library (a headless browser is too heavy for a small server), so they look the same on every machine.

## 11. API endpoints

Paths are under `/api/v1`. Lists return a page of results with a total, and errors use one consistent shape. Admin = admin only, Me = a logged-in student or staff member on their own record.

**Account and sign-up**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| POST | `/auth/register` | Create an account (student or staff); if the matric or computer number belongs to an imported record, the email code claims that record | Public |
| POST | `/auth/verify-email` | Check the email code | Public |
| POST | `/auth/login` | Log in | Public |
| POST | `/auth/refresh` | New access token | Public |
| POST | `/auth/logout` | Log out | Any |
| POST | `/auth/forgot-password` | Send a reset link | Public |
| POST | `/auth/reset-password` | Set a new password | Public |
| POST | `/auth/change-password` | Change own password | Any |
| GET | `/auth/me` | Current user and role | Any |
| GET | `/signup/options` | All predefined lists the form needs | Me |
| GET | `/signup/check-id` | Is this matric, JAMB or computer number free, or already on an imported record to claim | Me |

**My record (student or staff)**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| GET | `/me/profile` | Own details and status | Me |
| PUT | `/me/profile` | Save the form (draft, auto-save) | Me |
| POST | `/me/photo/upload-url` | Pre-signed URL for the passport photo | Me |
| POST | `/me/photo/confirm` | Attach the uploaded photo | Me |
| DELETE | `/me/photo` | Remove it to upload another | Me |
| POST | `/me/profile/submit` | Validate and submit for approval | Me |
| PATCH | `/me/contact` | Edit phone and address after approval | Me |
| GET | `/me/id-card` | Virtual card data with the QR; view only | Me (approved) |

**Lists**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| GET | `/lists/:type` | Read campuses, faculties, departments, programmes, ranks, staff-categories, entry-modes or sessions | Any |
| POST | `/lists/:type` | Add an item | Admin |
| PATCH | `/lists/:type/:id` | Edit or retire an item | Admin |
| GET | `/programmes/:id/entry-rules` | Start level and duration per entry mode | Any |
| PUT | `/programmes/:id/entry-rules/:entryModeId` | Set start level and duration | Admin |
| POST | `/sessions/:id/set-current` | Make a session the current one | Admin |
| GET | `/ranks/:id/aliases` | List spelling variants of a rank | Admin |
| POST | `/ranks/:id/aliases` | Add a variant | Admin |

**Students (admin)**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| GET | `/students` | Search and filter: `q`, `campusId`, `facultyId`, `departmentId`, `programmeId`, `level`, `entrySessionId`, `entryMode`, `sex`, `state`, `status`, `extraYear` | Admin |
| POST | `/students` | Create a student by hand | Admin |
| GET | `/students/:id` | View one student | Admin |
| PATCH | `/students/:id` | Edit | Admin |
| PATCH | `/students/:id/status` | Deactivate or reactivate | Admin |
| POST | `/students/:id/approve` | Approve a pending sign-up | Admin |
| POST | `/students/:id/return` | Send back with a reason | Admin |
| POST | `/students/bulk-approve` | Approve many | Admin |
| GET | `/students/export` | Export the filtered list to Excel | Admin |

**Staff (admin)**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| GET | `/staff` | Search and filter: `q`, `campusId`, `facultyId`, `departmentId`, `staffType`, `rankId`, `category`, `sex`, `state`, `status` | Admin |
| POST | `/staff` | Create a staff member by hand | Admin |
| GET | `/staff/:id` | View one staff member | Admin |
| PATCH | `/staff/:id` | Edit | Admin |
| PATCH | `/staff/:id/status` | Deactivate or reactivate | Admin |
| POST | `/staff/:id/approve` | Approve a pending sign-up | Admin |
| POST | `/staff/:id/return` | Send back with a reason | Admin |
| POST | `/staff/bulk-approve` | Approve many | Admin |
| GET | `/staff/export` | Export the filtered list to Excel | Admin |

**Level increment (admin)**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| PATCH | `/students/:id/level` | Increment, decrement or set a level, with a reason | Admin |
| POST | `/students/level/bulk-increment` | Increment a filtered group or a list of IDs; `preview: true` shows the result first | Admin |
| POST | `/students/:id/hold-back` | Hold back at the next automatic run | Admin |
| DELETE | `/students/:id/hold-back` | Remove the hold | Admin |
| GET | `/students/:id/level-history` | Every level change | Admin |
| GET | `/settings/progression` | Read the maximum extra years and the undo window | Admin |
| PUT | `/settings/progression` | Change them | Admin |
| POST | `/progression/preview` | Dry run of the next automatic run | Admin |
| GET | `/progression/runs` | Past runs with counts | Admin |
| POST | `/progression/runs` | Run now for the current session | Admin |
| POST | `/progression/runs/:id/undo` | Undo within the undo window | Admin |

**Bulk import (admin)**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| GET | `/imports/templates/:type` | Download the template for staff or students | Admin |
| POST | `/imports/upload-url` | Get a pre-signed URL and upload the file straight to storage, which keeps the API light | Admin |
| POST | `/imports` | Start an import from the uploaded file; starts cleaning and validation | Admin |
| GET | `/imports/:id` | Status and counts | Admin |
| GET | `/imports/:id/rows` | Preview rows; filter by ready, warning, error | Admin |
| POST | `/imports/:id/commit` | Confirm and save | Admin |
| GET | `/imports/:id/report` | Signed link to the result file | Admin |

**ID cards and verification**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| GET | `/id-cards` | List cards; filter by holder type, campus, status | Admin |
| GET | `/id-cards/:id/pdf` | Print-ready PDF of one card; logged as a print | Admin |
| POST | `/id-cards/print` | Print a filtered group or a list of IDs as one PDF (background job) | Admin |
| GET | `/id-cards/batches/:id` | Batch status | Admin |
| GET | `/id-cards/batches/:id/download` | Download the batch PDF | Admin |
| POST | `/id-cards/:id/revoke` | Revoke a lost card | Admin |
| POST | `/id-cards/:id/reissue` | Revoke and create a new card | Admin |
| GET | `/verify/:token` | What the QR scan shows | Public, rate limited |

**Dashboard and audit**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| GET | `/dashboard/summary` | Counts by campus, faculty, level and staff type | Admin |
| GET | `/audit-logs` | Filter by user, action, record and date | Admin |

**Claiming a record, admin photos and background jobs**

| Method | Path | What it does | Access |
| --- | --- | --- | --- |
| POST | `/me/claim` | Claim an imported record: sends an email code to the email on that record | Me |
| POST | `/me/claim/verify` | Check the code and link the record to this account | Me |
| POST | `/students/:id/photo/upload-url` and `/students/:id/photo/confirm` | Upload or replace a student's passport photo | Admin |
| POST | `/staff/:id/photo/upload-url` and `/staff/:id/photo/confirm` | Upload or replace a staff member's passport photo | Admin |
| GET | `/jobs/:id` | Status and progress of a background job (export, import, bulk print), with a signed link to the result when it is done | Admin |
| GET | `/records/:entity/:id/history` | Change history of one student, staff or card record | Admin |

## 12. Build phases (indicative)

| Phase | What | Rough time |
| --- | --- | --- |
| 1. Foundation | Repo, Neon, Prisma, bucket, login, roles, lists and their seed data | 2 days&#32; |
| 2. Sign-up and records | Sign-up form with linked dropdowns and photo upload, approvals, admin lists and filters, edit | 2 days |
| 3. Import and levels | Excel import, automatic yearly increment, manual increment, extra year | 2 days&#32; |
| 4. ID cards | Virtual card, PDF printing (single and bulk), QR, verify page, revoke and reissue | 2 days&#32; |
| 5. Hardening | Security review, load test, testing with real users, training | 1 to 2 days |

## 13. Security and privacy

This system holds personal data (contact details, date of birth, blood group, guardian details), so the Nigeria Data Protection Act 2023 applies.

- HTTPS everywhere; passwords hashed; login attempts rate limited.
- Role checks on the server for every request; students and staff can reach only their own record.
- The public verify page shows the minimum and never any contact details.
- Photos are private and served through short-lived links.
- Daily database backups with a tested restore.
- A named data protection officer, a data protection notice accepted at sign-up, and a retention rule for inactive records (university to define).

## 14. Decisions and open questions

**Decided**

- People type their own matric number (students) or computer number (staff) at sign-up, and bulk import takes the same numbers from the Excel sheet. Both are checked for duplicates.
- The admin approves every sign-up before the record becomes active and a card can be printed.
- The printed ID card shows no level. It shows the photo, name, programme, matric number, phone number, blood group, expiry year, QR code and campus.
- Blood group is required when a student or staff member signs up, because the card prints it.
- A student card expires in the year of the entry session start plus the programme duration. Staff cards have no expiry and stay valid until the admin deactivates the staff record.
- Extra-year students keep the same card; the live expiry on the QR page is enough, with no reprint.
- The university supplies the programme durations and start levels, and the admin enters them once per programme and entry mode.
- The maximum number of extra years is supplied by the university and set by the admin as a setting.
- The university supplies the lists of campuses, faculties, departments, programmes, ranks and staff categories, and the admin loads them before sign-up opens.
- An email code is enough to verify sign-ups. There is no SMS.
