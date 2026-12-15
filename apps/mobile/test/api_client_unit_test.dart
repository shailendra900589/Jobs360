import 'dart:async';
import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:kaamsetu_mobile/core/config/app_config.dart';
import 'package:kaamsetu_mobile/core/network/api_client.dart';
import 'package:kaamsetu_mobile/core/network/request_metrics.dart';
import 'package:kaamsetu_mobile/core/storage/local_cache_store.dart';
import 'package:kaamsetu_mobile/core/storage/secure_token_store.dart';

class _MockAdapter implements HttpClientAdapter {
  _MockAdapter(this.handler);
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

ResponseBody _jsonResponse(Object body, {int statusCode = 200, Map<String, List<String>>? headers}) {
  return ResponseBody.fromString(
    jsonEncode(body),
    statusCode,
    headers: {
      Headers.contentTypeHeader: ['application/json'],
      ...?headers,
    },
  );
}

void main() {
  group('V3.0 ApiClient — Refresh Coordination, Idempotency, Org Context & ETag', () {
    test('coordinates simultaneous 401 refreshes into ONE /auth/refresh call and retries once preserving Idempotency-Key',
        () async {
      var refreshCalls = 0;
      final seenIdempotencyKeys = <String>[];
      var writeAttempts = 0;

      final dio = Dio(BaseOptions(baseUrl: 'http://mock.local/api/v1'));
      dio.httpClientAdapter = _MockAdapter((options) async {
        if (options.path == '/auth/refresh') {
          refreshCalls++;
          await Future<void>.delayed(const Duration(milliseconds: 30));
          return _jsonResponse({'access_token': 'new_access_tok', 'refresh_token': 'new_refresh_tok'});
        }

        final auth = options.headers['Authorization']?.toString() ?? '';
        if (options.path == '/jobs/j1/applications') {
          writeAttempts++;
          final idem = options.headers['Idempotency-Key']?.toString() ?? '';
          seenIdempotencyKeys.add(idem);
          if (auth != 'Bearer new_access_tok') {
            return _jsonResponse({'code': 'UNAUTHORIZED', 'message': 'Expired token'}, statusCode: 401);
          }
          return _jsonResponse({'id': 'app_1', 'status': 'SUBMITTED'}, statusCode: 201);
        }

        if (auth != 'Bearer new_access_tok') {
          return _jsonResponse({'code': 'UNAUTHORIZED', 'message': 'Expired token'}, statusCode: 401);
        }
        return _jsonResponse({'ok': true, 'path': options.path});
      });

      final tokenStore = InMemorySecureTokenStore();
      await tokenStore.writeRefreshToken('old_refresh_tok');
      final api = ApiClient(
        config: const AppConfig(apiBaseUrl: 'http://mock.local/api/v1', webBaseUrl: 'http://mock.local'),
        tokenStore: tokenStore,
        cacheStore: LocalCacheStore(null),
        metrics: RequestMetricsTracker(),
        dio: dio,
      );
      api.setSessionContext(accessToken: 'expired_access_tok', accountId: 'u1');

      final fixedIdemKey = api.newIdempotencyKey('apply_j1');

      // Fire 3 concurrent requests against expired access token
      final results = await Future.wait([
        api.get<Map<String, dynamic>>('/me/applications', screen: 'activity'),
        api.get<Map<String, dynamic>>('/me/offers', screen: 'activity'),
        api.post<Map<String, dynamic>>(
          '/jobs/j1/applications',
          data: {'job_version_id': 'v1'},
          idempotencyKey: fixedIdemKey,
          screen: 'apply',
        ),
      ]);

      expect(refreshCalls, 1, reason: 'Simultaneous 401s must share one single-flight refresh');
      expect(await tokenStore.readRefreshToken(), 'new_refresh_tok');
      expect(writeAttempts, 2, reason: 'Failed 401 write must retry exactly once');
      expect(seenIdempotencyKeys, [fixedIdemKey, fixedIdemKey],
          reason: 'Idempotency-Key must be preserved identically on retry');
      expect(results[2]['id'], 'app_1');
    });

    test('drops responses belonging to a previous organization context after org switch', () async {
      final orgACompleter = Completer<void>();
      final dio = Dio(BaseOptions(baseUrl: 'http://mock.local/api/v1'));
      dio.httpClientAdapter = _MockAdapter((options) async {
        if (options.queryParameters['org_id'] == 'org_A') {
          await orgACompleter.future;
          return _jsonResponse({'org': 'org_A', 'verified_joins': 99});
        }
        return _jsonResponse({'org': 'org_B', 'verified_joins': 2});
      });

      final api = ApiClient(
        config: const AppConfig(apiBaseUrl: 'http://mock.local/api/v1', webBaseUrl: 'http://mock.local'),
        tokenStore: InMemorySecureTokenStore(),
        cacheStore: LocalCacheStore(null),
        metrics: RequestMetricsTracker(),
        dio: dio,
      );
      api.setSessionContext(accessToken: 'tok', accountId: 'rec_1', orgId: 'org_A');

      final reqA = api.get<Map<String, dynamic>>(
        '/mobile/recruiter/overview',
        query: {'org_id': 'org_A'},
        scopedToOrg: true,
        expectedOrgId: 'org_A',
        screen: 'recruiter_overview',
      );

      // User switches organization while org_A request is still in flight
      api.switchOrganization('org_B');
      final resB = await api.get<Map<String, dynamic>>(
        '/mobile/recruiter/overview',
        query: {'org_id': 'org_B'},
        scopedToOrg: true,
        expectedOrgId: 'org_B',
        screen: 'recruiter_overview',
      );
      expect(resB['org'], 'org_B');

      // Now org_A's late response arrives -> MUST throw StaleContextException so UI ignores it!
      orgACompleter.complete();
      await expectLater(reqA, throwsA(isA<StaleContextException>()));
    });

    test('triggers onOrgAccessRevoked on 403 AGENCY_GRANT_INACTIVE and supports ETag 304 cache', () async {
      String? revokedOrg;
      String? revokedCode;
      var taxonomyHits = 0;

      final dio = Dio(BaseOptions(baseUrl: 'http://mock.local/api/v1'));
      dio.httpClientAdapter = _MockAdapter((options) async {
        if (options.path == '/taxonomy/roles') {
          taxonomyHits++;
          if (options.headers['If-None-Match'] == 'W/"tax-v1"') {
            return ResponseBody.fromString('', 304);
          }
          return _jsonResponse(
            {'roles': [{'id': 'r1', 'label_en': 'Telecaller'}]},
            headers: {'etag': ['W/"tax-v1"']},
          );
        }
        return _jsonResponse(
          {'code': 'AGENCY_GRANT_INACTIVE', 'message': 'Grant revoked'},
          statusCode: 403,
        );
      });

      final cache = LocalCacheStore(null);
      final api = ApiClient(
        config: const AppConfig(apiBaseUrl: 'http://mock.local/api/v1', webBaseUrl: 'http://mock.local'),
        tokenStore: InMemorySecureTokenStore(),
        cacheStore: cache,
        metrics: RequestMetricsTracker(),
        dio: dio,
        onOrgAccessRevoked: (orgId, code) async {
          revokedOrg = orgId;
          revokedCode = code;
        },
      );
      api.setSessionContext(accessToken: 'tok', accountId: 'ag_1', orgId: 'org_agency');

      // 1. ETag first fetch (200) -> second fetch (304 from cache)
      final first = await api.getWithEtag('/taxonomy/roles', cacheKey: 'roles');
      final second = await api.getWithEtag('/taxonomy/roles', cacheKey: 'roles');
      expect(taxonomyHits, 2);
      expect(first['roles'], second['roles']);

      // 2. Access revocation callback fires on 403 AGENCY_GRANT_INACTIVE
      await expectLater(
        api.get('/organizations/org_agency/jobs', scopedToOrg: true, expectedOrgId: 'org_agency'),
        throwsA(isA<ApiException>()),
      );
      expect(revokedOrg, 'org_agency');
      expect(revokedCode, 'AGENCY_GRANT_INACTIVE');

      // 3. Logout clears account-scoped drafts while keeping public job cache intact
      await cache.writeCachedPublicJobs([{'id': 'pub_1', 'title': 'Public Job'}]);
      await cache.writeApplicationDraft('ag_1', 'job_1', {'answer': 'Yes'});
      expect(cache.readApplicationDraft('ag_1', 'job_1'), isNotNull);

      await api.clearSession();
      expect(cache.readApplicationDraft('ag_1', 'job_1'), isNull);
      expect(cache.readCachedPublicJobs().length, 1);
    });
  });
}
