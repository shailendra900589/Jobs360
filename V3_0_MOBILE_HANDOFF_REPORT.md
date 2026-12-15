# KaamSetu V3.0 — Flutter Android & iOS Mobile App Handoff Report

**Date**: November 21, 2026  
**Flutter Toolchain**: Flutter `3.50.0` (stable), Dart `3.14.0`, Android SDK `36.0.0`, OpenJDK `21`  
**App Location**: `apps/mobile/` (Android & iOS)  
**Backend Integration**: Reuses existing NestJS 11 API (`apps/api`) + PostgreSQL (`001`–`006`) plus 4 minimal typed Mobile BFF read endpoints, cursor pagination on `GET /api/v1/jobs`, and HTTP `ETag` (`304`) validators on taxonomy endpoints.

---

## 1. Feature Tracking Matrix (`Native` vs `Web Handoff` vs `Blocked / Pending`)

| Capability | Classification | Implementation / Notes |
| --- | --- | --- |
| **Auth (Phone OTP, Email OTP, Demo SSO, Secure Refresh Rotation)** | **Native** | `flutter_secure_storage` refresh token + single-flight `Completer` refresh lock + retry once preserving `Idempotency-Key` |
| **Candidate & Recruiter Dual Mode (Server-Gated)** | **Native** | Recruiter mode shown ONLY when `GET /mobile/bootstrap` grants active recruiter org role; auto-revokes on access change |
| **Org Switching & Stale Context Guard** | **Native** | Increments `orgEpoch`, clears recruiter providers/in-flight GETs, drops stale responses (`StaleContextException`) |
| **Candidate Discover, Bilingual Search, Filter Sheet, Cursor Pagination** | **Native** | 300ms debounce, `CancelToken` cancellation, city/locality/radius/salary/shift/work-mode/verified filters, cached public offline fallback |
| **Job Terms Card, Verified Badge, Freshness, Commute Fit, Company Detail** | **Native** | Single `GET /mobile/jobs/:id/detail` + `GET /companies/:slug` |
| **Resume-Optional & Resume-Led Apply, Screening Qs, Stale Version Recovery** | **Native** | Preserves unfinished form input on `409 JOB_VERSION_CHANGED`, shows amber review banner, offline disabled submit + scoped local drafts |
| **Saved Jobs, Side-by-Side Comparison (up to 3), Job Alerts** | **Native** | `SavedScreen` 3-tab view |
| **Applications Timeline, Withdraw, Changed-Terms Response** | **Native** | `ActivityScreen` + `/applications/:id` protected deep link |
| **Interview Booking, Reschedule, Confirm, Cancel & Walk-in Pass** | **Native** | `ActivityScreen` + HMAC-signed Walk-in Pass dialog + `/interviews/:id` deep link |
| **Offers Review/Respond, Verified Joining & Day 7/30 Check-ins** | **Native** | Submit disabled while offline; server confirmation snackbars |
| **Recruiter Invitations, Inbox/Chat, Contact Consent Grants, Block/Report** | **Native** | `InboxScreen` + `CompanyDetailScreen` + `/messages/:conversationId` deep link |
| **Candidate Onboarding, Profile, Skills, Experience, Education, Resumes, Privacy, Support** | **Native** | `ProfileScreen` (includes demo heuristic parser with explicit candidate confirmation, privacy export, EN/HI, Light/Dark) |
| **Recruiter Overview (Separate Target / Pending / Verified + Branch Campaigns + SLA + Disputes)** | **Native** | Single `GET /mobile/recruiter/overview?org_id=...` scoped to org, `org_branch_scopes`, and `job_assignments` |
| **Recruiter Jobs Draft & Publish / Pause / Reconfirm** | **Native** | `RecruiterJobsScreen` |
| **Recruiter Applicants Pipeline, Shortlist, Private Notes, Messaging & Send Offer** | **Native** | `RecruiterApplicantsScreen` |
| **Recruiter Interview Slots, Scheduling & Joining Queue** | **Native** | `RecruiterInterviewsScreen` |
| **Billing Plans, Checkout & GST Invoices** | **Web Handoff** | Role-checked (`ORG_OWNER` / `BILLING_MANAGER`) handoff to `/employer?tab=billing&org=...` (Demo Hosted Checkout locally) |
| **Agency Grants & Branch Scope Administration** | **Web Handoff** | Role-checked (`ORG_OWNER`) handoff to `/employer?tab=branches&org=...` |
| **Bulk CSV Import & ATS/HRMS Pilot Sync** | **Web Handoff** | Role-checked handoff to `/employer?tab=integrations&org=...` |
| **Platform Moderation & Admin Console** | **Web Handoff** | Role-checked (`PLATFORM_ADMIN`) handoff to `/admin` |
| **Live Vendor ATS/HRMS Sync (Darwinbox / Zoho Recruit / Keka)** | **Blocked** | Marked `PENDING_VENDOR_CREDENTIALS` in API & UI (`RecruiterMoreScreen` pending banner) |
| **Live Push Delivery (FCM / APNs)** | **Blocked** | Pending Firebase/APNs credentials; targeted-refresh payload contract + manual refresh fallback active |
| **Presigned S3 + ClamAV Resume Upload** | **Blocked** | Pending S3/R2 + ClamAV credentials; uses backend private storage (`DEMO_SCANNER`) tracked under `RequestCategory.fileTransfer` |

---

## 2. Measured Screen Request Counts & Latencies (Live NestJS + PostgreSQL)

Before adding Mobile BFF endpoints, screen waterfalls were measured on the existing API:
- **Cold Launch**: 5 calls → **1 call** (`GET /api/v1/mobile/bootstrap`)
- **Candidate Home**: 4 calls → **1 call** (`GET /api/v1/mobile/candidate/home`)
- **Job Detail**: 4 calls → **1 call** (`GET /api/v1/mobile/jobs/:id/detail`)
- **Recruiter Overview**: 7 calls → **1 call** (`GET /api/v1/mobile/recruiter/overview?org_id=...`)

Actual live measurements captured by `RequestMetricsTracker` in `apps/mobile/test/live_e2e_integration_test.dart`:

| Screen / Flow | Core API Calls | Provider Calls | File Transfers | Images | Measured Latency | Budget Status |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| **Cold Launch (Candidate)** | **1** (`GET /mobile/bootstrap`) | 0 | 0 | 0 | 20 ms | **Within budget (≤ 2)** |
| **Cold Launch (Recruiter)** | **1** (`GET /mobile/bootstrap`) | 0 | 0 | 0 | 18 ms | **Within budget (≤ 2)** |
| **Warm Launch** | **1** (`GET /mobile/bootstrap`) | 0 | 0 | 0 | 11 ms | **Within budget (≤ 1)** |
| **Discover Search** | **1** (`GET /jobs?compact=true`) | 0 | 0 | 0 | 46 ms | **Within budget (≤ 1)** |
| **Job Detail** | **1** (`GET /mobile/jobs/:id/detail`) | 0 | 0 | 0 | 30 ms | **Within budget (≤ 1)** |
| **Apply (+ Duplicate Retry)** | **1** (`POST /jobs/:id/applications`) | 0 | 0 | 0 | 59 ms (8 ms deduped retry) | **Within budget (≤ 1)** |
| **Recruiter Overview** | **1** (`GET /mobile/recruiter/overview`) | 0 | 0 | 0 | 29–56 ms | **Within budget (≤ 1)** |
| **Taxonomy (Roles/Cities)** | **1** (`200` first, `304` cached) | 0 | 0 | 0 | 13 ms | **ETag validated** |

No screen exceeded its core API request budget. Resume uploads are tracked separately under `RequestCategory.fileTransfer`.

---

## 3. Automated Verification & Build Results

### Backend (`apps/api`)
- `npm test`: **5/5 suites, 20/20 tests passed**:
  - `portal.e2e.spec.ts` (6/6)
  - `v2_1_joining_retention.e2e.spec.ts` (5/5)
  - `v2_2_control_tower.e2e.spec.ts` (4/4)
  - `v2_3_v2_4_sync_and_readiness.e2e.spec.ts` (3/3)
  - `v3_0_mobile_bff.e2e.spec.ts` (2/2 — verifies compact bootstrap, role gating, zero private-note leak, cursor pagination, and taxonomy ETag `304`)

### Flutter (`apps/mobile`)
- `flutter analyze`: **No issues found (0 errors, 0 warnings, 0 infos)**
- `flutter test -r expanded`: **7/7 tests passed**:
  - `api_client_unit_test.dart` (3/3): single-flight 401 refresh coordination + `Idempotency-Key` preservation across retry, stale org-context response drop (`StaleContextException`), 403 `AGENCY_GRANT_INACTIVE` revocation callback, ETag `304`, and account-scoped cache purge on logout.
  - `widget_test.dart` (3/3): Candidate 5-tab Discover with Hindi text wrapping + `1.6x` font scaling + Dark mode + `320px` narrow device width + protected deep link redirect; `409 JOB_VERSION_CHANGED` preserving unfinished screening answer + amber review banner + offline disabled Apply submit; Recruiter Overview separate Target/Pending/Verified KPIs + Org Switcher.
  - `live_e2e_integration_test.dart` (1/1): Full live E2E against `127.0.0.1:4000` (Recruiter create/publish -> Candidate search/detail/apply + idempotent retry -> Recruiter shortlist/slot/schedule/offer -> Candidate accept + confirm -> Recruiter confirm `DUAL_CONFIRMED` -> Overview `verified_joins >= 1`).

### Android & iOS Build Validation
- **Android Debug APK**: **PASSED** (`flutter build apk --debug` succeeded cleanly in 92.7s -> `apps/mobile/build/app/outputs/flutter-apk/app-debug.apk`).
  - *Emulator/Device note*: `adb devices` reported 0 attached devices and `flutter emulators` reported 0 local AVD images installed on this Windows workstation, so live interactive Android emulator installation remains to be run once an AVD or USB device is connected.
- **iOS Validation (Pending macOS + Xcode)**: Built on Windows 11 (`win32`), where Xcode / CocoaPods / iOS Simulator are unavailable. Remaining iOS checks to run on macOS with Xcode:
  1. `cd apps/mobile/ios && pod install`
  2. `flutter build ios --debug --no-codesign` and launch in iOS Simulator
  3. Verify Keychain (`flutter_secure_storage`), Universal Links (`Associated Domains` entitlement + `apple-app-site-association`), and APNs push notification permissions on a physical iOS device
  4. Configure Apple Team ID & App Store Connect provisioning profile for release signing.

---

## 4. Live Provider & Signing Dependencies Required Before Store Release
1. **Android Release Signing**: Upload keystore (`android/key.properties` + `storeFile`) and Play Console app signing setup.
2. **iOS Release Signing**: Apple Developer Program certificate, provisioning profile, and `Associated Domains` entitlement.
3. **Push Notifications**: Firebase (`google-services.json` for FCM) + APNs `.p8` key + backend device-token registration.
4. **Backend Production Credentials**: `ENABLE_DEMO_ADAPTERS=false`, live SMS/Email OTP gateway (MSG91/Twilio + India DLT), live payment gateway (Razorpay/Stripe if billing live), S3/R2 presigned uploads + ClamAV AV scanner, masked telephony, and employer-provided live ATS vendor API credentials (Darwinbox/Zoho/Keka) if live sync is enabled.
