# Phase 2: Sign-up and records

Goal: students and staff can fill in and submit their details with photo; the admin can see, filter, edit, approve or return records; exports work.

## Deliverables
P2-01 Sign-up options and ID check
- GET /signup/options (STUDENT or STAFF): everything the form needs in one response, filtered to the caller's type: campuses, faculties, departments (with facultyId), programmes (with departmentId and their entry rules: entry mode, startLevel, durationYears, finalLevel), entry modes, sessions, states with their LGAs, ranks (with track, salaryStructure, gradeLevel), staff categories, and the enum lists (sex, marital status, blood group, guardian relationship, degrees, staff types). Retired items are excluded. Cache headers allow short caching.
- GET /signup/check-id?type=&value= : tells whether a matric number, JAMB number or computer number is free, taken by another registration, or belongs to an imported record that can be claimed. Rate limited. Never returns any personal data about the existing record.

P2-02 My profile
- GET /me/profile returns the caller's record (including guardians, and qualifications for staff) and status.
- PUT /me/profile saves the form as a draft: partial data allowed, but any field that is provided is validated (formats, enums, dependent lists, uniqueness of matric, JAMB and computer numbers, dates). Student guardian and staff qualification rows are replaced as a set. Only allowed while the record is DRAFT or RETURNED.
- POST /me/profile/submit: full validation of every required field for the type, including blood group, a photo, dependent lists, date sanity, and the level rule (new students get the rule's startLevel automatically; continuing students must pick a level inside the allowed range). Sets PENDING and submittedAt. Returns the list of problems if validation fails.
- PATCH /me/contact: phone and address only, only when APPROVED.

P2-03 Photo pipeline
- POST /me/photo/upload-url (body contentType, sizeBytes) returns a presigned upload URL and key, rejecting wrong types and sizes over 2 MB before issuing the URL.
- POST /me/photo/confirm (body key): verifies the object belongs to the caller, checks the real file type by content, checks at least 600 x 750 px, strips EXIF, re-encodes, stores the processed image under a stable key, deletes the temporary upload, and saves photoKey.
- DELETE /me/photo. The owner rules from BRIEF section 3 apply.
- Admin versions: POST /students/:id/photo/upload-url, POST /students/:id/photo/confirm, and the same for /staff/:id. Admin can replace a photo at any status.
- Photo URLs in responses are short-lived signed URLs.

P2-04 Claim an imported record
- POST /me/claim (body idNumber): if the number belongs to an imported record with no linked user, sends a CLAIM code to the email on that record; otherwise returns a generic response.
- POST /me/claim/verify (body idNumber, code): links the user to the record and discards the empty draft. The record keeps its APPROVED status.

P2-05 Admin records
- GET /students with filters: q (name, matric number, phone), campusId, facultyId, departmentId, programmeId, level, entrySessionId, entryMode, sex, state, status, extraYear. GET /staff with filters: q, campusId, facultyId, departmentId, staffType, rankId, category, sex, state, status. Sorting and pagination. Faculty and department filters work through the programme or org unit hierarchy.
- POST /students and POST /staff (create by hand, status APPROVED), GET /students/:id and /staff/:id, PATCH /students/:id and /staff/:id (all fields, with the same validation as the form), PATCH /students/:id/status and /staff/:id/status (INACTIVE or back to APPROVED, with a reason).

P2-06 Approval workflow
- POST /students/:id/approve and /staff/:id/approve (only PENDING; sets approvedAt and approvedBy; emits a record.approved event that Phase 4 listens to), POST /students/:id/return and /staff/:id/return (only PENDING; reason required; sets RETURNED), POST /students/bulk-approve and /staff/bulk-approve (body ids; returns a result per id; only PENDING ones change).

P2-07 Export and job status
- GET /students/export and GET /staff/export take the same filters as the lists, create an EXPORT job, and return the job id. The worker writes an XLSX to the bucket in chunks.
- GET /jobs/:id (Admin, or the creator) returns status, progress and, when done, a short-lived signed result URL.

P2-08 Email notifications
- Through MailService: approval notice, return notice with the reason, claim code. Templates in one place.

## Endpoints in this phase
GET /signup/options, GET /signup/check-id, GET and PUT /me/profile, POST /me/profile/submit, PATCH /me/contact, POST /me/photo/upload-url, POST /me/photo/confirm, DELETE /me/photo, POST /me/claim, POST /me/claim/verify.
Admin: GET, POST /students and /staff; GET, PATCH /students/:id and /staff/:id; PATCH status; POST approve, return; POST bulk-approve; GET export; POST /students/:id/photo/upload-url and /confirm, and the same for /staff/:id; GET /jobs/:id.

## Tests required
- Options: response contents per type, retired items excluded, LGAs belong to their state.
- Draft: partial save, validation of provided fields only, replacing guardian and qualification sets, a draft cannot use another person's matric number, editing refused when PENDING or APPROVED.
- Submit: every required-field failure (including missing blood group and missing photo), dependent list mismatches (department not in faculty, programme not in department, LGA not in state, rank track mismatch), date sanity failures, level rules for new and continuing students, success sets PENDING.
- Photo: wrong type, over 2 MB, under 600 x 750, a non-image renamed .jpg is rejected, EXIF removed (assert on the stored file), only the owner can confirm their own key, owner rules for each status, admin replace.
- Claim: success, wrong code, already claimed, unknown number gives the generic response and the same timing class.
- Admin lists: each filter alone and combined, search, sort, pagination totals, 403 for STUDENT and STAFF, a student cannot read another student (404 or 403 as defined).
- Approval: only PENDING can be approved or returned, return needs a reason, RETURNED user can resubmit, bulk approve returns per-id results, the record.approved event is emitted, approvals write audit rows, emails are produced.
- Status: deactivate and reactivate.
- Export: the job runs through the worker with chunking, the file has the filtered rows only, the signed link works, a non-owner cannot read the job.
- /me/contact only when APPROVED and only phone and address.

## Done when
The gate passes and a student can register, verify email, fill the form with dropdown data, upload a photo and submit, and an admin can approve them (shown by an end-to-end test, and on the deployed URL if I have supplied it).
