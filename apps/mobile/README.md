# KaamSetu Mobile (V3.0 — Flutter Android & iOS)

Feature-based Flutter app for **KaamSetu (कामसेतु)** supporting **Candidate** and **Recruiter** modes against the existing NestJS + PostgreSQL backend (`apps/api`).

## Architecture
- **State Management**: `flutter_riverpod` (`SessionNotifier`, `DiscoverNotifier`, org-scoped recruiter providers)
- **Routing & Deep Links**: `go_router` with guarded Candidate (5 tabs: Discover, Saved, Activity, Inbox, Profile) & Recruiter (5 tabs: Overview, Jobs, Applicants, Interviews, More) shells plus protected deep links (`kaamsetu://` & `https://kaamsetu.in` for `/jobs/:id`, `/applications/:id`, `/interviews/:id`, `/messages/:id`, `/companies/:slug`)
- **Single Shared HTTP Client**: `lib/core/network/api_client.dart` (Dio) with:
  - Secure refresh token storage (`flutter_secure_storage`)
  - Single-flight coordinated refresh lock (`Completer<bool>`) + single retry preserving `Idempotency-Key`
  - Account & organization context epochs (silently drops responses from a previous org/account)
  - In-flight GET deduplication, `CancelToken` search cancellation, and ETag `304 Not Modified` caching for public taxonomy/cities
  - Scoped offline cache for public jobs & explicitly saved candidate drafts only (never sensitive files or recruiter records)
- **Design System**: Material 3 (`package:material_ui`) matching Web Section 10 tokens (`#14604B` primary, `#F7F9F6` canvas, `#16261D` text, `#FFF0D2` amber highlight, `#86DFB6` dark primary), `Inter` + `Noto Sans Devanagari`, EN/HI localization, tabular numerals, and Light/Dark modes.

---

## Environment & Base URL Configuration

By default (`lib/core/config/app_config.dart`):
- **Android Emulator**: `http://10.0.2.2:4000/api/v1` (web handoff: `http://10.0.2.2:3000`)
- **iOS Simulator / Local**: `http://127.0.0.1:4000/api/v1` (web handoff: `http://127.0.0.1:3000`)

Override for staging or production builds via `--dart-define`:
```bash
flutter run \
  --dart-define=API_BASE_URL=https://api.staging.kaamsetu.in/api/v1 \
  --dart-define=WEB_BASE_URL=https://staging.kaamsetu.in \
  --dart-define=ENABLE_DEMO_SHORTCUTS=false
```

---

## Push Notifications Configuration (Pending Live Credentials)

Push notifications are designed for **targeted refresh only** (payloads contain only `event_type` and `entity_id` — NEVER resumes, candidate contact details, or private messages), with full manual pull-to-refresh fallback active today.

To enable live push delivery before production GA:
1. **Android (FCM)**: Add `google-services.json` to `android/app/`, configure Firebase Messaging plugin, and register device tokens with a backend device-token endpoint.
2. **iOS (APNs)**: Add `GoogleService-Info.plist` / APNs Push Notifications capability in Xcode (`ios/Runner.xcworkspace`) and upload APNs Auth Key (`.p8`) to your push provider.

---

## Build, Analyze & Test Commands

```bash
cd apps/mobile

# Install dependencies
flutter pub get

# Static analysis (must report 0 issues)
flutter analyze

# Run all unit, widget, and live E2E integration tests (requires API running on :4000)
flutter test -r expanded

# Build Android Debug APK
flutter build apk --debug

# Build Android Release App Bundle (requires upload keystore in android/key.properties)
flutter build appbundle --release \
  --dart-define=API_BASE_URL=https://api.kaamsetu.in/api/v1 \
  --dart-define=WEB_BASE_URL=https://kaamsetu.in \
  --dart-define=ENABLE_DEMO_SHORTCUTS=false

# Build iOS (requires macOS + Xcode + Apple Developer signing profile)
flutter build ios --release --no-codesign
```
