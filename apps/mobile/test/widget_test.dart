import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kaamsetu_mobile/app.dart';
import 'package:kaamsetu_mobile/core/config/app_config.dart';
import 'package:kaamsetu_mobile/core/network/api_client.dart';
import 'package:kaamsetu_mobile/core/network/connectivity_service.dart';
import 'package:kaamsetu_mobile/core/network/request_metrics.dart';
import 'package:kaamsetu_mobile/core/router/app_router.dart';
import 'package:kaamsetu_mobile/core/storage/local_cache_store.dart';
import 'package:kaamsetu_mobile/core/storage/secure_token_store.dart';
import 'package:kaamsetu_mobile/features/auth/auth_controller.dart';
import 'package:material_ui/material_ui.dart';

class _WidgetMockAdapter implements HttpClientAdapter {
  _WidgetMockAdapter(this.handler);
  final Future<ResponseBody> Function(RequestOptions options) handler;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<List<int>>? requestStream,
    Future<void>? cancelFuture,
  ) =>
      handler(options);

  @override
  void close({bool force = false}) {}
}

ResponseBody _json(Object body, {int status = 200}) => ResponseBody.fromString(
      jsonEncode(body),
      status,
      headers: {Headers.contentTypeHeader: ['application/json']},
    );

void main() {
  final sampleJob = {
    'id': 'job-1',
    'public_slug': 'hindi-telecaller-bengaluru',
    'version_id': 'ver-1',
    'version_no': 1,
    'status': 'PUBLISHED',
    'title': 'Hindi Telecaller Executive',
    'title_hi': 'हिंदी टेलीकॉलर कार्यकारी (सत्यापित नियोक्ता)',
    'hiring_org_name': 'MetroKart Logistics [DEMO]',
    'hiring_org_slug': 'metrokart-logistics-demo',
    'hiring_org_status': 'VERIFIED',
    'fixed_pay_min_minor': 1800000,
    'fixed_pay_max_minor': 2400000,
    'pay_period': 'MONTHLY',
    'pay_basis': 'TAKE_HOME_ESTIMATE',
    'shift_type': 'DAY',
    'shift_details': '9:30 AM – 6:30 PM',
    'weekly_offs': '1 day (Sunday)',
    'work_mode': 'ONSITE',
    'employment_type': 'FULL_TIME',
    'apply_mode': 'PROFILE_ONLY',
    'openings': 5,
    'can_apply': true,
    'is_expired': false,
    'primary_site': {'city_name': 'Bengaluru', 'locality_name': 'Koramangala'},
    'commute_fit': {'distance_km': 4.2, 'estimated_minutes': 19},
  };

  testWidgets(
      '1. Candidate Discover + Hindi wrapping + 1.6x font scaling + Dark mode + 320px narrow width + protected deep link redirect',
      (tester) async {
    // Low-width 320px phone viewport
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(tester.view.resetPhysicalSize);

    final dio = Dio(BaseOptions(baseUrl: 'http://mock.local/api/v1'));
    dio.httpClientAdapter = _WidgetMockAdapter((opt) async {
      if (opt.path == '/jobs') {
        return _json({'total': 1, 'has_more': false, 'next_cursor': null, 'items': [sampleJob]});
      }
      return _json({});
    });

    final cache = LocalCacheStore(null);
    await cache.setLocale('hi');
    await cache.setThemeMode('dark');

    final api = ApiClient(
      config: const AppConfig(apiBaseUrl: 'http://mock.local/api/v1', webBaseUrl: 'http://mock.local'),
      tokenStore: InMemorySecureTokenStore(),
      cacheStore: cache,
      metrics: RequestMetricsTracker(),
      dio: dio,
    );

    final container = ProviderContainer(
      overrides: [
        localCacheStoreProvider.overrideWithValue(cache),
        secureTokenStoreProvider.overrideWithValue(InMemorySecureTokenStore()),
        apiClientProvider.overrideWithValue(api),
        connectivityProvider.overrideWith((_) => ConnectivityNotifier(initialOnline: true, listenPlatform: false)),
      ],
    );
    addTearDown(container.dispose);

    await tester.pumpWidget(
      UncontrolledProviderScope(
        container: container,
        child: MediaQuery(
          data: const MediaQueryData(size: Size(320, 640), textScaler: TextScaler.linear(1.6)),
          child: const KaamSetuApp(),
        ),
      ),
    );
    await tester.pumpAndSettle();

    // Hindi job title & 5 Candidate tabs render cleanly with zero RenderFlex overflow!
    expect(find.textContaining('हिंदी टेलीकॉलर'), findsOneWidget);
    expect(find.text('खोजें'), findsOneWidget);
    expect(find.text('सेव किए'), findsOneWidget);
    expect(find.text('गतिविधि'), findsOneWidget);
    expect(find.text('संदेश'), findsOneWidget);
    expect(find.text('प्रोफ़ाइल'), findsOneWidget);

    // Protected deep link while unauthenticated MUST redirect to /login with redirect query!
    container.read(appRouterProvider).go('/applications/app-secret-1');
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('login_identity_field')), findsOneWidget);
  });

  testWidgets(
      '2. Stale Job Version (409 JOB_VERSION_CHANGED) preserves unfinished screening answer, shows review banner, and offline disables Apply submit',
      (tester) async {
    var versionNo = 1;
    var applyAttempts = 0;

    final dio = Dio(BaseOptions(baseUrl: 'http://mock.local/api/v1'));
    dio.httpClientAdapter = _WidgetMockAdapter((opt) async {
      if (opt.path == '/auth/refresh') {
        return _json({'access_token': 'tok', 'refresh_token': 'rt2'});
      }
      if (opt.path == '/mobile/bootstrap') {
        return _json({
          'profile_summary': {'user_id': 'cand-1', 'display_name': 'Ravi', 'discoverability': 'OPT_IN_SEARCH', 'status': 'ACTIVE', 'platform_role': 'USER', 'onboarding_completed': true},
          'allowed_modes': ['CANDIDATE'],
          'selected_org_id': null,
          'organizations': [],
          'locale': 'en',
          'counts': {},
          'feature_flags': {},
        });
      }
      if (opt.path == '/mobile/candidate/home') {
        return _json({'recommended_jobs': [], 'saved_job_ids': [], 'action_cards': {}});
      }
      if (opt.path == '/jobs') {
        return _json({'total': 1, 'has_more': false, 'next_cursor': null, 'items': [sampleJob]});
      }
      if (opt.path == '/mobile/jobs/job-1/detail') {
        return _json({
          'job': {...sampleJob, 'version_id': 'ver-$versionNo', 'version_no': versionNo, 'fixed_pay_max_minor': versionNo == 1 ? 2400000 : 2600000},
          'sites': [{'site_id': 'site-1', 'label': 'Koramangala Hub', 'city_name': 'Bengaluru'}],
          'screening_questions': [{'id': 'q1', 'label': 'Can you start within 7 days?', 'kind': 'TEXT', 'required': true}],
          'candidate_resumes': [],
          'is_saved': false,
          'my_application': applyAttempts >= 2 ? {'id': 'app-ok', 'status': 'SUBMITTED', 'submitted_at': '2026-11-21T08:00:00Z'} : null,
        });
      }
      if (opt.path == '/jobs/job-1/applications') {
        applyAttempts++;
        if (applyAttempts == 1) {
          versionNo = 2;
          return _json({'code': 'JOB_VERSION_CHANGED', 'message': 'Employer updated fixed pay'}, status: 409);
        }
        return _json({'id': 'app-ok', 'status': 'SUBMITTED'}, status: 201);
      }
      return _json({'items': []});
    });

    final tokenStore = InMemorySecureTokenStore();
    await tokenStore.writeRefreshToken('rt1');
    final connNotifier = ConnectivityNotifier(initialOnline: true, listenPlatform: false);

    final api = ApiClient(
      config: const AppConfig(apiBaseUrl: 'http://mock.local/api/v1', webBaseUrl: 'http://mock.local'),
      tokenStore: tokenStore,
      cacheStore: LocalCacheStore(null),
      metrics: RequestMetricsTracker(),
      dio: dio,
    );

    final container = ProviderContainer(
      overrides: [
        secureTokenStoreProvider.overrideWithValue(tokenStore),
        localCacheStoreProvider.overrideWithValue(LocalCacheStore(null)),
        apiClientProvider.overrideWithValue(api),
        connectivityProvider.overrideWith((_) => connNotifier),
      ],
    );
    addTearDown(container.dispose);

    await tester.pumpWidget(
      UncontrolledProviderScope(container: container, child: const KaamSetuApp()),
    );
    await tester.pumpAndSettle();

    // Open Job Detail deep link
    container.read(appRouterProvider).push('/jobs/job-1');
    await tester.pumpAndSettle();

    // Enter screening answer
    final qField = find.byKey(const Key('screening_q_q1'));
    await tester.ensureVisible(qField);
    await tester.enterText(qField, 'Yes, available immediately');
    await tester.pumpAndSettle();

    // Go OFFLINE -> Apply submit button MUST be disabled!
    connNotifier.setOnlineForTest(false);
    await tester.pumpAndSettle();
    final submitBtnOffline = tester.widget<FilledButton>(find.byKey(const Key('job_apply_submit_btn')));
    expect(submitBtnOffline.onPressed, isNull, reason: 'Submit must stay disabled while offline');

    // Reconnect ONLINE -> submit hits 409 JOB_VERSION_CHANGED
    connNotifier.setOnlineForTest(true);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('job_apply_submit_btn')));
    await tester.pumpAndSettle();

    // Unfinished answer MUST be preserved and amber Terms Changed banner MUST appear!
    expect(find.byKey(const Key('terms_changed_banner')), findsOneWidget);
    expect(find.text('Yes, available immediately'), findsOneWidget);
    expect(find.text('Accept Updated Terms & Submit'), findsOneWidget);

    // Submit again with refreshed v2 -> succeeds!
    await tester.tap(find.byKey(const Key('job_apply_submit_btn')));
    await tester.pumpAndSettle();
    expect(applyAttempts, 2);
  });

  testWidgets('3. Recruiter Overview separates Approved Target, Pending Joining & Verified Joins and supports Org Switching',
      (tester) async {
    final dio = Dio(BaseOptions(baseUrl: 'http://mock.local/api/v1'));
    dio.httpClientAdapter = _WidgetMockAdapter((opt) async {
      if (opt.path == '/auth/refresh') {
        return _json({'access_token': 'emp_tok', 'refresh_token': 'emp_rt2'});
      }
      if (opt.path == '/mobile/bootstrap') {
        return _json({
          'profile_summary': {'user_id': 'emp-1', 'display_name': 'HR Lead', 'discoverability': 'PRIVATE', 'status': 'ACTIVE', 'platform_role': 'USER', 'onboarding_completed': true},
          'allowed_modes': ['CANDIDATE', 'RECRUITER'],
          'selected_org_id': 'org-1',
          'organizations': [
            {'org_id': 'org-1', 'membership_id': 'm1', 'display_name': 'MetroKart [DEMO]', 'slug': 'metrokart', 'org_type': 'COMPANY', 'org_status': 'VERIFIED', 'roles': ['ORG_OWNER'], 'is_org_owner': true},
            {'org_id': 'org-2', 'membership_id': 'm2', 'display_name': 'BharatFin [DEMO]', 'slug': 'bharatfin', 'org_type': 'COMPANY', 'org_status': 'VERIFIED', 'roles': ['RECRUITER'], 'is_org_owner': false},
          ],
          'locale': 'en',
          'counts': {},
          'feature_flags': {},
        });
      }
      if (opt.path == '/mobile/recruiter/overview') {
        final orgId = opt.queryParameters['org_id'];
        return _json({
          'organization': {'id': orgId, 'display_name': orgId == 'org-1' ? 'MetroKart [DEMO]' : 'BharatFin [DEMO]', 'status': 'VERIFIED'},
          'branches': [{'id': 'b1', 'label': 'Koramangala Hub'}],
          'metrics': {
            'active_jobs': orgId == 'org-1' ? 4 : 2,
            'open_applicants': 11,
            'upcoming_interviews': 3,
            'approved_target': orgId == 'org-1' ? 12 : 6,
            'pending_joining': orgId == 'org-1' ? 3 : 1,
            'verified_joins': orgId == 'org-1' ? 5 : 4,
            'overdue_sla_actions': 1,
            'open_joining_disputes': 0,
          },
          'branch_campaigns': [],
          'overdue_actions': [],
          'joining_disputes': [],
          'web_handoffs': {},
        });
      }
      return _json({'items': []});
    });

    final tokenStore = InMemorySecureTokenStore();
    await tokenStore.writeRefreshToken('emp_rt1');
    final api = ApiClient(
      config: const AppConfig(apiBaseUrl: 'http://mock.local/api/v1', webBaseUrl: 'http://mock.local'),
      tokenStore: tokenStore,
      cacheStore: LocalCacheStore(null),
      metrics: RequestMetricsTracker(),
      dio: dio,
    );

    final container = ProviderContainer(
      overrides: [
        secureTokenStoreProvider.overrideWithValue(tokenStore),
        localCacheStoreProvider.overrideWithValue(LocalCacheStore(null)),
        apiClientProvider.overrideWithValue(api),
        connectivityProvider.overrideWith((_) => ConnectivityNotifier(initialOnline: true, listenPlatform: false)),
      ],
    );
    addTearDown(container.dispose);

    await tester.pumpWidget(
      UncontrolledProviderScope(container: container, child: const KaamSetuApp()),
    );
    await tester.pumpAndSettle();

    // Navigate to Recruiter Overview
    container.read(appRouterProvider).go('/recruiter/overview');
    await tester.pumpAndSettle();

    expect(find.byKey(const Key('kpi_approved_target')), findsOneWidget);
    expect(find.byKey(const Key('kpi_pending_joining')), findsOneWidget);
    expect(find.byKey(const Key('kpi_verified_joins')), findsOneWidget);
    expect(find.text('12'), findsOneWidget);
    expect(find.text('3'), findsOneWidget);
    expect(find.text('5'), findsOneWidget);

    // Switch organization to org-2 -> KPI numbers update cleanly from fresh org-2 overview!
    await container.read(sessionProvider.notifier).switchOrganization('org-2');
    await tester.pumpAndSettle();
    expect(find.text('6'), findsOneWidget);
    expect(find.text('4'), findsOneWidget);
  });
}
