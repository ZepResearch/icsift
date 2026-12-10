# Conference site: payments, dashboard, certificates and profiles

How a Zep Research conference site (this one is ICSIFT) takes payments, saves registrations, shows the delegate dashboard, issues certificates and collects profile details. Everything is stored in the shared **Zep Research PocketBase** (admin.zepresearch.com) and revenue is tracked in **Umami** (analytics.zepresearch.com).

Use this file as the checklist when adding the same features to another conference site. Copy the files listed in [Files to copy](#files-to-copy), then follow [Setting up another conference](#setting-up-another-conference).

---

## Contents

1. [Setting up another conference](#setting-up-another-conference)
2. [Files to copy](#files-to-copy)
3. [Payments (CCAvenue → PocketBase)](#1-payments-ccavenue--pocketbase)
4. [Umami revenue](#2-umami-revenue)
5. [Dashboard](#3-dashboard)
6. [Certificates](#4-certificates)
7. [Profile completion and Google sign-in](#5-profile-completion-and-google-sign-in)
8. [PocketBase collections and rules](#6-pocketbase-collections-and-rules)
9. [Environment variables](#7-environment-variables)
10. [Staging (local testing)](#8-staging-local-testing)
11. [Problems found and fixed](#9-problems-found-and-fixed)
12. [Testing and checking](#10-testing-and-checking)

---

## Setting up another conference

1. **Create the conference in PocketBase**: add a record to the `Conference` collection (title, short_form, date of the first day, Venue, img, registration_url, websiteUrl, optional cpd_accredited / cpd_hours). Copy its record id.
2. **Edit `src/constants/conference.js`** for the new conference:

   | Key | What to set |
   | --- | --- |
   | `name`, `shortForm`, `year`, `date` | Conference name and dates as shown on the site |
   | `scheduleDates.days` | The conference days, e.g. `[26, 27]`. The **number** of days sets when certificates open |
   | `venue.location`, `venue.utcOffset` | City and the venue's UTC offset, e.g. `"+07:00"`. Certificates open at midnight after the last day, venue time |
   | `zepConferenceId` | The PocketBase `Conference` record id from step 1. Registrations, papers and certificates are linked by it |
   | `certificate.logos.conference` | The conference logo (`public/certificate/conference-logo.svg`) |
   | `certificate.logos.organiser` | Zep Research logo (`public/certificate/zepresearch.png`) |
   | `certificate.logos.cpd` | CPD badge, shown only when the PocketBase conference has `cpd_accredited` on |
   | `certificate.signatories` | Up to three names, roles and signature images (`public/certificate/signatures/`) |
   | `issuer` | Name, email and website printed on invoices |

3. **Prices**: set the registration price list in `src/lib/pricing.js` (USD, before tax; `TAX_RATE` is added at checkout).
4. **CCAvenue**: register the new site's domain (e.g. `https://www.newconf.com`) as the website on the **live** CCAvenue merchant account. The gateway rejects return URLs on other domains.
5. **Umami**: add the new site in analytics.zepresearch.com and copy its website id into `NEXT_PUBLIC_UMAMI_WEBSITE_ID`. The tracker script tag is in `src/app/layout.js`.
6. **Environment variables**: set everything in [Environment variables](#7-environment-variables) on the host, then deploy.
7. **Text to change** if the site is not ICSIFT: the "ICSIFT" fallbacks and `info@icsift.com` in the files below (search for `icsift` and `ICSIFT`).
8. **Test** with [Testing and checking](#10-testing-and-checking) before going live.

The PocketBase collections are shared by every conference site, so they need no changes for a new conference (they already have the fields and rules below).

---

## Files to copy

| File | Does |
| --- | --- |
| `src/components/payments/checkout-panel.jsx` | Billing form; starts the CCAvenue payment; Umami `checkout-start` |
| `src/lib/ccavenue-client.js` | Posts the encrypted order to CCAvenue (live or staging URL) |
| `src/lib/billing.js` | Billing field list and validation (shared by browser and server) |
| `src/lib/pricing.js` | Price list, tax, ticket keys |
| `src/utils/CCAvenue.js` | AES encryption/decryption and response parser |
| `src/app/api/ccavenue/encrypt/route.js` | Builds and encrypts the order on the server |
| `src/app/api/ccavenue/handle/route.js` | CCAvenue callback: saves the registration as superuser |
| `src/app/(pages)/payment/success/` (`Content.jsx`, `RevenueEvent.jsx`) | Success page and the Umami revenue event |
| `src/app/(pages)/payment/failed/` | Failure page |
| `src/app/(pages)/dashboard/Content.jsx` | The dashboard |
| `src/app/(pages)/dashboard/CertificateDialog.jsx` | Certificate generator |
| `src/app/(pages)/dashboard/ProfileDialog.jsx` | "Complete your profile" dialog |
| `src/app/api/certificate/store/route.js` | Saves the generated certificate PDF to PocketBase as superuser |
| `src/lib/certificate.js` | Draws the certificate, makes the PDF, calls the store route |
| `src/lib/pdf.js` | Canvas → PDF (no library) |
| `src/lib/dashboard.js` | Dashboard data reads, conference dates, localhost certificate bypass |
| `src/lib/invoice.js` | Invoice PDF |
| `src/lib/zep-pocketbase.js` | Browser PocketBase client (Zep Research) |
| `src/lib/submission-guard.js` | Rate limiting, user token check (`verifyZepUser`) |
| `src/context/AuthContext.jsx` | Sign-in, sign-up, Google sign-in, `updateProfile` |
| `src/components/SiteChrome.jsx` | Hides the site header/footer on `/dashboard` |
| `public/certificate/` | Logos and signatures for certificates |

---

## 1. Payments (CCAvenue → PocketBase)

### The flow

1. **Checkout** (`checkout-panel.jsx`): the signed-in user fills in billing details and clicks Pay. Umami gets a `checkout-start` event (no revenue).
2. **Encrypt** (`api/ccavenue/encrypt/route.js`): the server works out the price from its own price list (the browser only says *what* it is buying), builds the order and encrypts it with the CCAvenue working key. Details needed later travel **inside the encrypted order**:

   | CCAvenue field    | Holds                                      |
   | ----------------- | ------------------------------------------ |
   | `merchant_param1` | Zep Research user id (links to dashboard)  |
   | `merchant_param2` | Ticket name                                |
   | `merchant_param3` | `ticket_type\|ticket_category`             |
   | `merchant_param4` | Organization                               |
   | `merchant_param5` | Designation                                |

   Each is capped at 100 characters. The return URL is just `https://<public host>/api/ccavenue/handle`, built from the `x-forwarded-host` / `host` header.
3. **Pay**: the browser posts the order to CCAvenue (`NEXT_PUBLIC_CCAVENUE_URL`, or the live gateway when unset). The user pays there.
4. **Callback** (`api/ccavenue/handle/route.js`): CCAvenue posts the encrypted result back.
   - Not `Success` → `/payment/failed`, nothing saved.
   - `Success` → signs in to PocketBase as a **superuser** and creates the record in `conf_registration`, linked to the user and to `CONFERENCE.zepConferenceId`. A repeat callback for the same `order_id` is skipped.
   - If the save fails, the payer still lands on the success page (they have paid), the error is logged, and an email **"ACTION NEEDED: paid registration not saved"** goes to `ADMIN_EMAIL` with every payment detail and the PocketBase error, so the record can be added by hand.
5. **Success page**: `/payment/success?order=…&amount=…&currency=…`; the Umami revenue event is sent.

### Record saved in `conf_registration`

`user`, `conference`, `amount`, `currency`, `fullname`, `email`, `organization`, `designation`, `adress`, `city`, `state`, `zip_code`, `country`, `phone_no`, `conf_date`, `ticket_type`, `ticket_category`, `ticket_name`, `order_id`, `payment_status`, `tracking_id`.

### Currency

Live payments are in **USD** (`CURRENCY` in `pricing.js`). `CCAVENUE_CURRENCY` overrides it for staging only; never set it on the live server.

---

## 2. Umami revenue

- Event **`registration-payment`** with `{ revenue, currency, order_id, type }` (`type` is `registration` or `sponsorship`) is sent from `payment/success/RevenueEvent.jsx`. `revenue` and `currency` are what CCAvenue actually charged.
- Each order counts once (remembered in `localStorage`), even if the success page is reloaded.
- The checkout panel also sends `checkout-start` (no revenue, so nothing is counted twice) for the funnel.
- To see it: analytics.zepresearch.com → the conference website → **Events** shows `registration-payment`; the **Revenue** report (Umami v2.14 or later) → choose **USD**.
- A payer with an ad blocker that blocks Umami is not counted in Umami; the registration is still saved in PocketBase.

---

## 3. Dashboard

`/dashboard` (`dashboard/Content.jsx`) is an app-style page in a blue theme: sidebar, top bar, welcome banner, then the delegate's data. Signed-out visitors see a sign-in prompt. Sections open from the sidebar and live in the URL hash (`#conferences`, `#profile`, `#publications`, `#future`, `#promotional`), so Back and shared links work.

| Part | Shows | Data |
| --- | --- | --- |
| Welcome banner | Title over a conference photo (Unsplash image URL) | — |
| My Conferences | Each registration: picture, name, venue, dates, Registered / Attended, Invoice link, and tiles: Certificate, Proceedings, Agenda, Speakers, Highlights, Photos | `conf_registration` for this user and `zepConferenceId` |
| Future Conferences | Up to 3 upcoming Zep Research conferences, with Register Now / Website | `Conference` with `date >= now` |
| Profile card | Initials, name, email, **My Conferences** (registrations count), **Future Conferences** (upcoming conferences count), **Publications** (papers + journal submissions); "Complete your profile" when details are missing | as above |
| Future Conferences spotlight | The next conference with Register Now | `Conference` |
| Quick Access, Conference Highlights, Need Help | Links into the site, a photo slider, support | local images |
| Publications view | Paper and journal submissions with status and file | `conf_paper_submission_all`, `paper_form_submission` |
| My Profile view | Account details and Edit profile | `users` |

Change the tile links (`TILE_ACTIONS`, `QUICK`, `SLIDES`) and the welcome text for each conference.

---

## 4. Certificates

### When they open

A registration's certificate opens at **midnight after the last conference day, venue time** (`conferenceSpan` in `lib/dashboard.js`, from the PocketBase first day + `scheduleDates.days.length` + `venue.utcOffset`). Before that the tile is greyed out with the opening time.

**Localhost bypass**: on `localhost`, `www.localhost` or `127.0.0.1` the certificate opens early (`certificateBypass()` in `lib/dashboard.js`), with an orange "Localhost test" note. Never active on the live site. Certificates made this way are still **real** `conf_certificates` records: delete test ones afterwards.

### Generating (CertificateDialog.jsx)

1. The user checks the name (with any title), chooses **Participant** or **Presenter** (Presenter needs a paper submitted to this conference from the account) and the paper.
2. **Generate certificate**:
   1. creates the record in `conf_certificates` (`status: "requested"`, `generation_method: "template"`, `name_on_certificate`, `paper_title`); PocketBase fills in `certificate_no` (`CERT-…`) and `verification_code`;
   2. draws the certificate with that number and code and makes the PDF;
   3. sends the PDF to **`/api/certificate/store`**, which saves it in the record's `pdf` field and sets `status: "generated"`;
   4. downloads it.
3. Once a PDF is stored, the button becomes **Download certificate** and always downloads the **stored** copy; the name is then fixed. If storing fails, the user still gets the download and the dialog shows the reason in red.

### Why a server route stores the PDF

`conf_certificates` lets a user **create** their own record (`status = "requested"`), but only Zep Research admins may **update** it, so the browser cannot attach the PDF. `/api/certificate/store`:

- checks the user's session token (`Authorization: Bearer <token>`);
- checks the certificate belongs to that user and is not rejected;
- accepts only a real PDF (starts with `%PDF`, max 8 MB);
- writes the file as a **superuser** (`ZEP_PB_ADMIN_EMAIL` / `ZEP_PB_ADMIN_PASSWORD`);
- keeps the first stored PDF: a second call for the same certificate does nothing.

### Layout (lib/certificate.js, `drawCertificate`)

- Top row: **conference logo and short name on the left**, **Zep Research logo on the right**, CPD badge in the centre (only when the conference has CPD).
- Title "CERTIFICATE OF APPEARANCE", the name, the role and paper, the conference title, dates and venue, the signatories, and the certificate number and verification code at the bottom.
- The preview and the PDF are the same drawing. Certificates already stored keep the layout they were generated with.

---

## 5. Profile completion and Google sign-in

### Complete your profile (ProfileDialog.jsx, dashboard only)

- Opens on the dashboard **once per browser session** when any of these is missing: full name, phone, country, "You are" (academic / corporate / medical / student or other), institution or organization, designation. Email is shown read-only.
- Not forced: **Skip for now**, the close button or a click outside closes it. While incomplete, the profile card shows **Complete your profile**, and My Profile has **Edit profile**.
- Saves to the user's own `users` record through `updateProfile` in `AuthContext` (the `users` update rule allows a user to edit themselves).

| Field in the dialog | Saved to `users` |
| --- | --- |
| Full name | `name` |
| Phone number | `phone_no` |
| Country | `location` (the collection has no `country` field) |
| You are | `researcher_type` |
| Institution or organization | `institution`, or `company` for corporate |
| Designation | `position` |

### Google sign-in

PocketBase's Google mapping for `users` fills only `username`. After a Google sign-in, `googleAuth` in `AuthContext` saves Google's name to `name` if the account has none. Everything else is asked for by the profile dialog.

Sign-up also saves the country to `location` (before, it was sent as `country`, which does not exist, and was lost).

---

## 6. PocketBase collections and rules

All on admin.zepresearch.com, shared by every conference site.

| Collection | Used for | Rules that matter |
| --- | --- | --- |
| `Conference` | Conference records (`zepConferenceId`) | read by everyone |
| `conf_registration` | Paid registrations | create: only the user themselves → the payment callback writes as **superuser** |
| `conf_certificates` | Certificates | create: the user, with `status = "requested"`; update: Zep admins only → the PDF is stored by **superuser** through `/api/certificate/store`. Unique per (`registration`, `certificate_type`) |
| `conf_paper_submission_all` | Paper submissions | listed per user and conference |
| `paper_form_submission` | Journal submissions | listed per user |
| `users` | Accounts and profile | update: the user themselves |

Fields added for payments: `conf_registration.order_id`, `payment_status`, `tracking_id` (text).

---

## 7. Environment variables

Live server (host's environment, then redeploy). `.env` is not committed, so these must be set on the host itself.

| Variable | Needed for |
| --- | --- |
| `ZEP_PB_ADMIN_EMAIL`, `ZEP_PB_ADMIN_PASSWORD` | PocketBase superuser: saving registrations **and** storing certificate PDFs |
| `NEXT_PUBLIC_PB_URL_ZEP` | Zep Research PocketBase URL (default `https://admin.zepresearch.com`) |
| `NEXT_PUBLIC_CCAVENUE_MERCHANT_ID`, `NEXT_PUBLIC_CCAVENUE_ACCESS_CODE`, `CCAVENUE_WORKING_KEY` | CCAvenue live keys |
| `NEXT_PUBLIC_UMAMI_WEBSITE_ID` | Umami website id for this conference |
| `RESEND_API_KEY`, `FROM_EMAIL`, `ADMIN_EMAIL` (optional) | Emails, including the "not saved" alert |

**Never set on the live server:** `CCAVENUE_CURRENCY` and `NEXT_PUBLIC_CCAVENUE_URL`. They exist only for staging tests in `.env.development.local`.

---

## 8. Staging (local testing)

- `.env.development.local` (read only by `npm run dev`, overrides `.env`, not committed) holds the CCAvenue **staging** keys and points checkout at `https://test.ccavenue.com/transaction/transaction.do?command=initiateTransaction`.
- Open the site at the address registered on the staging account (for ICSIFT: `http://www.localhost:3000`, with `www.`). `www.localhost` is treated as local, so return URLs stay `http`.
- The ICSIFT staging account has payment options **only for INR**; USD fails with *error 10003 "Payment option is not allocated"*. Until CCAvenue enables USD there, `.env.development.local` sets `CCAVENUE_CURRENCY=INR`.
- Certificates can be tested before the conference ends thanks to the localhost bypass.

---

## 9. Problems found and fixed

| Problem | Effect | Fix |
| --- | --- | --- |
| A failed PocketBase save was only logged; the user still went to the success page | Payments went through, records were missing, nobody was told | Error logged in full + "ACTION NEEDED" email |
| The save needs the superuser login, and `.env` is not deployed | If missing on the host, every save is rejected | Documented; clear error if unset |
| The whole order travelled as a long JSON query string in `redirect_url` | The gateway can cut it off; user, ticket and billing lost | Details moved into encrypted `merchant_param1–5` |
| The return URL used `request.nextUrl.origin` | Behind a proxy this can be an internal address CCAvenue cannot reach | Built from the forwarded host |
| The response parser split on commas | Addresses like "23, Main St" corrupted the fields | Split on `&` and the first `=` only |
| `order_id` / `payment_status` did not exist in `conf_registration` | Order ids dropped; duplicate check never worked | Fields added |
| Certificates were only downloaded | No copy kept | PDF stored on the record via `/api/certificate/store` |
| `users` has no `country`; Google sign-in saved no name | Country and names missing | Country → `location`; Google name saved; profile dialog |
| A certificate with a PDF already stored only re-downloads that file | "Generate" seemed to do nothing on records that already had a PDF (e.g. uploaded by hand) | Expected behaviour; clear the old PDF in PocketBase to regenerate |

---

## 10. Testing and checking

### Before going live

- Superuser login works: sign in to PocketBase with `ZEP_PB_ADMIN_EMAIL` / `ZEP_PB_ADMIN_PASSWORD` as a superuser.
- `/api/certificate/store` is deployed: a POST without a session returns **401** (not 404).
- Staging payment end to end on the local address: a record appears in `conf_registration`, the dashboard shows it, the success page URL has `amount` and `currency`.
- Certificate on localhost: Generate → green "saved" message → the record has a PDF and `status: generated`. Delete the test certificate afterwards.

### Tested for ICSIFT (Nov–Dec 2026)

- Simulated successful callback: one complete record created, duplicate callback skipped, redirect with amount and currency; test record deleted.
- Simulated failed / aborted payments: `/payment/failed`, nothing saved.
- Staging keys accepted (USD → error 10003, INR → payment page).
- Certificate store route: PDF saved, status `generated`, second call ignored, bad session rejected; test certificate deleted.

### After each live payment

1. PocketBase → `conf_registration`: a new record with `order_id` `ORDER-…`, `payment_status` `Success`, the user and ticket filled in.
2. The user's dashboard shows the registration.
3. Umami → Events: `registration-payment`; Revenue report in USD shows the amount.
4. If the record is missing: server logs for `[ccavenue/handle]`, and the inbox for the "ACTION NEEDED" email with the PocketBase error.

### After the conference

- Certificates open at midnight after the last day (venue time).
- PocketBase → `conf_certificates`: generated certificates have a `pdf` and `status: generated`. If one is missing its PDF, check the server logs for `[certificate/store]`.
