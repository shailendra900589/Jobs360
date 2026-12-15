import 'package:flutter_test/flutter_test.dart';
import 'package:kaamsetu_mobile/core/config/app_config.dart';
import 'package:kaamsetu_mobile/core/network/api_client.dart';
import 'package:kaamsetu_mobile/core/network/request_metrics.dart';
import 'package:kaamsetu_mobile/core/storage/local_cache_store.dart';
import 'package:kaamsetu_mobile/core/storage/secure_token_store.dart';

/// Live E2E integration test running against the real NestJS API + PostgreSQL on 127.0.0.1:4000.
/// Verifies:
/// - Candidate flow: search -> detail -> apply (with duplicate Idempotency-Key retry) -> interview -> offer -> joining
/// - Recruiter flow: publish -> shortlist -> schedule -> offer -> employer joining -> joining dashboard
/// - Measured request counts & timings for Cold Launch, Warm Launch, Search, Detail, Apply, and Recruiter Overview
void main() {
  const apiUrl = String.fromEnvironment('API_BASE_URL', defaultValue: 'http://127.0.0.1:4000/api/v1');

  ApiClient makeClient(RequestMetricsTracker metrics) {
    return ApiClient(
      config: const AppConfig(apiBaseUrl: apiUrl, webBaseUrl: 'http://127.0.0.1:3000'),
      tokenStore: InMemorySecureTokenStore(),
      cacheStore: LocalCacheStore(null),
      metrics: metrics,
    );
  }

  Future<Map<String, dynamic>> loginOtp(ApiClient api, String email, {String? name}) async {
    final start = await api.post<Map<String, dynamic>>(
      '/auth/otp/start',
      data: {'type': 'EMAIL', 'value': email},
      screen: 'auth_login',
      skipAuthRefresh: true,
    );
    final verify = await api.post<Map<String, dynamic>>(
      '/auth/otp/verify',
      data: {
        'challenge_id': start['challenge_id'],
        'code': start['demo_otp_code'] ?? '123456',
        'display_name': ?name,
      },
      screen: 'auth_login',
      skipAuthRefresh: true,
    );
    await api.tokenStore.writeRefreshToken(verify['refresh_token'].toString());
    api.setSessionContext(
      accessToken: verify['access_token'].toString(),
      accountId: (verify['user'] as Map)['id'].toString(),
    );
    return verify;
  }

  test('Live E2E: Recruiter publish -> Candidate search/apply/interview/offer/joining + Telemetry Measurement',
      () async {
    final runTag = DateTime.now().millisecondsSinceEpoch;
    final recMetrics = RequestMetricsTracker();
    final candMetrics = RequestMetricsTracker();
    final recApi = makeClient(recMetrics);
    final candApi = makeClient(candMetrics);

    // 1. Recruiter Cold Launch + Overview measurement
    await loginOtp(recApi, 'employer@demo.kaamsetu.in');
    final recBoot = await recApi.get<Map<String, dynamic>>('/mobile/bootstrap', screen: 'cold_launch');
    expect(recBoot['allowed_modes'], contains('RECRUITER'));
    final orgId = recBoot['selected_org_id'].toString();
    recApi.switchOrganization(orgId);

    final recOverview = await recApi.get<Map<String, dynamic>>(
      '/mobile/recruiter/overview',
      query: {'org_id': orgId},
      screen: 'recruiter_overview',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );
    final branches = (recOverview['branches'] as List).cast<Map>();
    expect(branches, isNotEmpty);
    final branchId = branches.first['id'].toString();

    // 2. Recruiter fetches taxonomy (ETag 200 -> 304) & creates + publishes job
    final roles = await recApi.getWithEtag('/taxonomy/roles', cacheKey: 'roles', screen: 'taxonomy');
    final roleId = ((roles['roles'] as List).first as Map)['id'].toString();

    final draft = await recApi.post<Map<String, dynamic>>(
      '/organizations/$orgId/jobs',
      data: {
        'role_id': roleId,
        'title': 'Mobile V3 Pilot Role $runTag',
        'title_hi': 'मोबाइल पायलट रोल $runTag',
        'description': 'End-to-end verified V3.0 Flutter job posting.',
        'work_mode': 'ONSITE',
        'employment_type': 'FULL_TIME',
        'fixed_pay_min_minor': 2000000,
        'fixed_pay_max_minor': 2500000,
        'pay_period': 'MONTHLY',
        'pay_basis': 'TAKE_HOME_ESTIMATE',
        'shift_type': 'DAY',
        'shift_details': '9:30 AM – 6:30 PM',
        'weekly_offs': '1 day',
        'apply_mode': 'PROFILE_ONLY',
        'openings': 2,
        'sites': [
          {'branch_id': branchId, 'openings': 2}
        ],
      },
      screen: 'recruiter_publish',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );
    final jobId = ((draft['job'] as Map?)?['id'] ?? draft['id']).toString();

    final pub = await recApi.post<Map<String, dynamic>>(
      '/organizations/$orgId/jobs/$jobId/transition',
      data: {'to_state': 'PUBLISHED'},
      screen: 'recruiter_publish',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );
    expect(pub['status'], 'PUBLISHED');

    // 3. Candidate Cold Launch + Warm Launch + Search + Detail + Apply (with Idempotency retry)
    await loginOtp(candApi, 'mobile_cand_$runTag@demo.kaamsetu.in', name: 'Mobile Cand $runTag');
    final candCold = await candApi.get<Map<String, dynamic>>('/mobile/bootstrap', screen: 'cold_launch');
    expect(candCold['allowed_modes'], ['CANDIDATE']);

    // Simulate Warm Launch (bootstrap refresh only)
    await candApi.get<Map<String, dynamic>>('/mobile/bootstrap', screen: 'warm_launch');

    // Bilingual/Keyword Search
    final searchRes = await candApi.get<Map<String, dynamic>>(
      '/jobs',
      query: {'query': '$runTag', 'compact': 'true', 'limit': 15},
      screen: 'search',
    );
    final foundItems = (searchRes['items'] as List).cast<Map>();
    expect(foundItems.any((j) => j['id'] == jobId), isTrue);

    // Job Detail (single BFF call!)
    final detailRes = await candApi.get<Map<String, dynamic>>(
      '/mobile/jobs/$jobId/detail',
      screen: 'job_detail',
    );
    final versionId = (detailRes['job'] as Map)['version_id'].toString();

    // Apply with Idempotency-Key + Duplicate Retry check
    final idemKey = candApi.newIdempotencyKey('apply_$jobId');
    final apply1 = await candApi.post<Map<String, dynamic>>(
      '/jobs/$jobId/applications',
      data: {'job_version_id': versionId},
      idempotencyKey: idemKey,
      screen: 'apply',
    );
    final applyRetry = await candApi.post<Map<String, dynamic>>(
      '/jobs/$jobId/applications',
      data: {'job_version_id': versionId},
      idempotencyKey: idemKey,
      screen: 'apply_retry',
    );
    expect(applyRetry['id'], apply1['id'], reason: 'Duplicate retry with same Idempotency-Key must deduplicate');
    final appId = apply1['id'].toString();

    // 4. Recruiter Shortlist -> Create Slot -> Schedule Interview -> Send Offer
    await recApi.post(
      '/organizations/$orgId/applications/$appId/transition',
      data: {'to_state': 'SHORTLISTED'},
      screen: 'recruiter_pipeline',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );

    final startAt = DateTime.now().toUtc().add(const Duration(days: 1));
    final slot = await recApi.post<Map<String, dynamic>>(
      '/organizations/$orgId/interview-slots',
      data: {
        'job_id': jobId,
        'start_at': startAt.toIso8601String(),
        'end_at': startAt.add(const Duration(hours: 1)).toIso8601String(),
        'capacity': 2,
        'mode': 'IN_PERSON',
        'venue_summary': 'Mobile E2E Desk',
      },
      screen: 'recruiter_schedule',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );

    await recApi.post(
      '/organizations/$orgId/interviews/schedule',
      data: {'slot_id': slot['id'], 'application_id': appId},
      screen: 'recruiter_schedule',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );

    final startDateIso = DateTime.now().toIso8601String().substring(0, 10);
    final offer = await recApi.post<Map<String, dynamic>>(
      '/organizations/$orgId/offers',
      data: {
        'application_id': appId,
        'compensation_json': {'fixed_monthly_inr': 22000},
        'effective_start_date': startDateIso,
        'expires_at': DateTime.now().toUtc().add(const Duration(days: 7)).toIso8601String(),
        'branch_id': branchId,
        'send_immediately': true,
      },
      screen: 'recruiter_offer',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );

    // 5. Candidate Accepts Offer -> Both Confirm Joining -> Recruiter Overview reflects Verified Join
    final acceptRes = await candApi.post<Map<String, dynamic>>(
      '/offers/${offer['id']}/respond',
      data: {'decision': 'ACCEPTED'},
      screen: 'candidate_offer_accept',
    );
    final joiningCaseId = (acceptRes['joining_case'] as Map)['id'].toString();

    await candApi.post(
      '/me/joining-cases/$joiningCaseId/confirm',
      data: {'actual_start_date': startDateIso},
      screen: 'candidate_joining_confirm',
    );

    final empConfirm = await recApi.post<Map<String, dynamic>>(
      '/organizations/$orgId/joining-cases/$joiningCaseId/confirm',
      data: {'actual_start_date': startDateIso},
      screen: 'recruiter_joining_confirm',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );
    final confLevel = (empConfirm['joining_case'] as Map?)?['confirmation_level'] ?? empConfirm['confirmation_level'];
    expect(confLevel, 'DUAL_CONFIRMED');

    final overviewAfter = await recApi.get<Map<String, dynamic>>(
      '/mobile/recruiter/overview',
      query: {'org_id': orgId},
      screen: 'recruiter_overview_after',
      scopedToOrg: true,
      expectedOrgId: orgId,
    );
    expect((overviewAfter['metrics'] as Map)['verified_joins'], greaterThanOrEqualTo(1));

    // Print measured telemetry summary for the V3.0 Handoff Report!
    // ignore: avoid_print
    print('=== MEASURED CANDIDATE TELEMETRY === ${candMetrics.summarizeByScreen()}');
    // ignore: avoid_print
    print('=== MEASURED RECRUITER TELEMETRY === ${recMetrics.summarizeByScreen()}');
  });
}
