# Phase 4: ID cards

Goal: cards are created on approval, students and staff see a virtual card, the admin prints cards (single and bulk), and the QR code verifies a card publicly.

## Deliverables
P4-01 Issuing
- Listener for the record.approved event (Phase 2) that creates the IdCard: sequential cardNumber (UCS- or UCT- prefix, six digits, generated safely under concurrency), token = nanoid(21), status ACTIVE, expiryYear per BRIEF rule 5.
- A backfill (admin-only internal job or script) that creates cards for APPROVED records without one, including imported and admin-created records.

P4-02 Virtual card
- GET /me/id-card (STUDENT or STAFF, APPROVED only): returns the card data for display, laid out like the printed card: holder type, name, programme (students) or department (staff), ID number, phone, blood group, campus, expiry year (students only), card number, status, a QR as SVG, and a short-lived signed photo URL. There is no PDF and no download for these roles.

P4-03 QR
- QR as SVG from the qrcode library, error correction level Q, quiet zone of 4 modules, encoding only VERIFY_BASE_URL/token. The URL and token are kept short so the code stays simple (the printed QR is about 12 mm square).

P4-04 Card PDF
- pdf-lib with embedded fonts. Portrait card size 54 x 85.6 mm. Front: crest, "UNIVERSITY OF CROSS RIVER STATE", "STUDENT ID CARD" (or "STAFF ID CARD"), circular photo (cropped to a circle with sharp before embedding), full name, programme (staff: department), ID number (matric or computer number), phone number, blood group, "Expires: <year>" (students only), QR at the bottom right, campus name on a tag at the bottom, on the blue and white checker design. Back: placeholder university address and return-if-found text from config. All layout numbers live in one config file so they are easy to tune against the real artwork. If the artwork files are missing from /assets, use clearly marked placeholders and note it in the report.

P4-05 Printing (ADMIN only)
- GET /id-cards (filters: holderType, campusId, status, q), GET /id-cards/:id/pdf (signed link; logs a print), POST /id-cards/print (body filter or ids, at most 500 cards; creates an IdCardBatch and a CARD_BATCH job that renders cards in small chunks of about 25, writes partial files to the bucket, merges them into one PDF with front and back pages alternating, and logs a print per card), GET /id-cards/batches/:id (status and progress), GET /id-cards/batches/:id/download (signed link).
- A card whose record has no photo is not printed: single print returns 409 with the reason; batch print skips it and lists it in the batch result.

P4-06 Revoke, reissue, deactivation
- POST /id-cards/:id/revoke (reason), POST /id-cards/:id/reissue (revokes the old card, creates a new number and token, old card becomes REPLACED). Deactivating a record makes its card show REVOKED on the verify page; reactivating restores it.

P4-07 Public verify
- GET /verify/:token (Public, rate limited, never cached, security headers): returns status VALID, EXPIRED, REVOKED or NOT_FOUND. Only when VALID it also returns a signed photo URL (short-lived), name, programme or department, campus, ID number and expiryYear (students only). Never phone, blood group, address or date of birth. EXPIRED, REVOKED and NOT_FOUND return no personal data. Response shape and timing for NOT_FOUND do not reveal whether a token ever existed.

## Endpoints in this phase
GET /me/id-card; GET /id-cards; GET /id-cards/:id/pdf; POST /id-cards/print; GET /id-cards/batches/:id; GET /id-cards/batches/:id/download; POST /id-cards/:id/revoke; POST /id-cards/:id/reissue; GET /verify/:token (public).

## Tests required
- Issuing: card created on approval; backfill creates cards only where missing; card numbers are unique and sequential under 50 parallel approvals; expiryYear equals entrySession.startYear plus durationYears for a 2023 entrant on a 4-year rule (2027); staff cards have no expiry.
- Virtual card: only APPROVED holders get it; contains no print or download link; STUDENT cannot call any admin card route (403); a student cannot read another person's card.
- QR: decode the generated SVG or PNG in the test (for example with jsqr) and assert it equals VERIFY_BASE_URL/token and contains no personal data.
- PDF: page count and page size (parse with pdf-lib), front contains the expected fields for a student and for a staff member, expiry line present for students and absent for staff, missing artwork falls back to placeholders.
- Printing: ADMIN only (403 for STUDENT and STAFF); every print creates a log row; no photo gives 409 on single print and a listed skip in batch; a batch of 200 cards completes through the worker across several chunks with the right page order and flat memory; more than 500 is refused; the signed link works and expires.
- Revoke and reissue: the old token returns REVOKED after revoke and a replaced card never shows VALID after reissue; the new token returns VALID; deactivating a record flips VALID to REVOKED immediately and reactivating flips it back.
- Verify: VALID response contains exactly the allowed keys (assert the key list, so a future field cannot leak silently); EXPIRED after 31 December of the expiry year (use the injectable clock); NOT_FOUND for random tokens; rate limit returns 429; response has no-store cache headers.

## Done when
The gate passes and approving a student creates a card, the student sees the virtual card, the admin downloads a printable PDF, and scanning the QR in the PDF opens a Valid result (shown by tests, and on the deployed URL if I have supplied it).
