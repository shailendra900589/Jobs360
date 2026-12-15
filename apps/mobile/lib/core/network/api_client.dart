import 'dart:async';
import 'package:dio/dio.dart';
import 'package:uuid/uuid.dart';
import '../config/app_config.dart';
import '../storage/local_cache_store.dart';
import '../storage/secure_token_store.dart';
import 'request_metrics.dart';

class ApiException implements Exception {
  ApiException({
    required this.statusCode,
    required this.code,
    required this.message,
    this.details,
  });

  final int statusCode;
  final String code;
  final String message;
  final Map<String, dynamic>? details;

  @override
  String toString() => 'ApiException($statusCode, $code): $message';
}

/// Thrown internally when an HTTP response returns after the user logged out,
/// switched accounts, or switched organizations. Callers should silently discard it.
class StaleContextException implements Exception {
  const StaleContextException([this.reason = 'Response belonged to a previous account/org context']);
  final String reason;
}

class ApiClient {
  ApiClient({
    required this.config,
    required this.tokenStore,
    required this.cacheStore,
    required this.metrics,
    Dio? dio,
    this.onSessionRevoked,
    this.onOrgAccessRevoked,
  }) : _dio = dio ??
            Dio(
              BaseOptions(
                baseUrl: config.apiBaseUrl,
                connectTimeout: const Duration(seconds: 12),
                receiveTimeout: const Duration(seconds: 15),
                headers: const {'Content-Type': 'application/json', 'Accept': 'application/json'},
              ),
            );

  final AppConfig config;
  final SecureTokenStore tokenStore;
  final LocalCacheStore cacheStore;
  final RequestMetricsTracker metrics;
  final Dio _dio;
  final Future<void> Function(String reason)? onSessionRevoked;
  final Future<void> Function(String orgId, String code)? onOrgAccessRevoked;

  final _uuid = const Uuid();

  String? _accessToken;
  String? _activeAccountId;
  String? _activeOrgId;
  int _accountEpoch = 0;
  int _orgEpoch = 0;

  /// Coordinated single-flight refresh lock so simultaneous 401 responses share one refresh call.
  Completer<bool>? _refreshLock;

  /// In-flight GET request deduplication keyed by method+path+query+contextEpoch.
  final Map<String, Future<dynamic>> _inFlightGets = {};

  /// Private in-memory response cache scoped by accountEpoch + orgEpoch (cleared on logout/org switch).
  final Map<String, dynamic> _privateMemoryCache = {};

  String? get accessToken => _accessToken;
  String? get activeAccountId => _activeAccountId;
  String? get activeOrgId => _activeOrgId;
  int get accountEpoch => _accountEpoch;
  int get orgEpoch => _orgEpoch;
  bool get hasSession => _accessToken != null;

  void setSessionContext({
    required String? accessToken,
    required String? accountId,
    String? orgId,
  }) {
    final accountChanged = accountId != _activeAccountId;
    final orgChanged = orgId != _activeOrgId;
    _accessToken = accessToken;
    _activeAccountId = accountId;
    _activeOrgId = orgId;
    if (accountChanged) {
      _accountEpoch++;
      _orgEpoch++;
      _privateMemoryCache.clear();
      _inFlightGets.clear();
    } else if (orgChanged) {
      _orgEpoch++;
      _privateMemoryCache.removeWhere((k, _) => k.startsWith('org:'));
      _inFlightGets.removeWhere((k, _) => k.contains('/organizations/') || k.contains('recruiter/overview'));
    }
  }

  void switchOrganization(String? newOrgId) {
    if (newOrgId == _activeOrgId) return;
    _activeOrgId = newOrgId;
    _orgEpoch++;
    _privateMemoryCache.removeWhere((k, _) => k.startsWith('org:'));
    _inFlightGets.removeWhere((k, _) => k.contains('/organizations/') || k.contains('recruiter/overview'));
  }

  Future<void> clearSession() async {
    final oldAccount = _activeAccountId;
    _accessToken = null;
    _activeAccountId = null;
    _activeOrgId = null;
    _accountEpoch++;
    _orgEpoch++;
    _privateMemoryCache.clear();
    _inFlightGets.clear();
    await tokenStore.clearAll();
    await cacheStore.clearAccountScopedCache(oldAccount);
  }

  String newIdempotencyKey([String prefix = 'mob']) => '${prefix}_${_uuid.v4()}';

  Future<T> get<T>(
    String path, {
    Map<String, dynamic>? query,
    CancelToken? cancelToken,
    String screen = 'unknown',
    bool scopedToOrg = false,
    String? expectedOrgId,
    bool deduplicate = true,
    RequestCategory category = RequestCategory.coreApi,
  }) async {
    final capturedAccountEpoch = _accountEpoch;
    final capturedOrgEpoch = _orgEpoch;
    final effectiveOrg = expectedOrgId ?? _activeOrgId;
    final dedupeKey = '$capturedAccountEpoch:$capturedOrgEpoch:$path:${query?.toString() ?? ''}';

    if (deduplicate && cancelToken == null && _inFlightGets.containsKey(dedupeKey)) {
      metrics.record(
        screen: screen,
        method: 'GET',
        path: path,
        category: category,
        statusCode: 200,
        durationMs: 0,
        deduplicated: true,
      );
      return await _inFlightGets[dedupeKey] as T;
    }

    final future = _executeWithRefresh<T>(
      method: 'GET',
      path: path,
      query: query,
      cancelToken: cancelToken,
      screen: screen,
      category: category,
      capturedAccountEpoch: capturedAccountEpoch,
      capturedOrgEpoch: capturedOrgEpoch,
      scopedToOrg: scopedToOrg,
      expectedOrgId: effectiveOrg,
    );

    if (deduplicate && cancelToken == null) {
      _inFlightGets[dedupeKey] = future;
      try {
        return await future;
      } finally {
        _inFlightGets.remove(dedupeKey);
      }
    }
    return future;
  }

  /// Fetches public taxonomy/location endpoints with HTTP ETag conditional caching (`304 Not Modified`).
  Future<Map<String, dynamic>> getWithEtag(
    String path, {
    required String cacheKey,
    String screen = 'taxonomy',
  }) async {
    final cached = cacheStore.readPublicValidatorCache(cacheKey);
    final sw = Stopwatch()..start();
    try {
      final res = await _dio.get<dynamic>(
        path,
        options: Options(
          headers: {
            if (cached.etag != null) 'If-None-Match': cached.etag,
          },
          validateStatus: (s) => s != null && ((s >= 200 && s < 300) || s == 304),
        ),
      );
      sw.stop();

      if (res.statusCode == 304 && cached.data != null) {
        metrics.record(
          screen: screen,
          method: 'GET',
          path: path,
          statusCode: 304,
          durationMs: sw.elapsedMilliseconds,
          fromCache: true,
        );
        return cached.data!;
      }

      final data = Map<String, dynamic>.from(res.data as Map);
      final newEtag = res.headers.value('etag');
      await cacheStore.writePublicValidatorCache(cacheKey, newEtag, data);
      metrics.record(
        screen: screen,
        method: 'GET',
        path: path,
        statusCode: res.statusCode ?? 200,
        durationMs: sw.elapsedMilliseconds,
      );
      return data;
    } on DioException catch (e) {
      sw.stop();
      if (cached.data != null) {
        metrics.record(
          screen: screen,
          method: 'GET',
          path: path,
          statusCode: 0,
          durationMs: sw.elapsedMilliseconds,
          fromCache: true,
        );
        return cached.data!;
      }
      throw _mapDioError(e);
    }
  }

  Future<T> post<T>(
    String path, {
    Object? data,
    Map<String, dynamic>? query,
    String? idempotencyKey,
    String screen = 'unknown',
    bool scopedToOrg = false,
    String? expectedOrgId,
    bool skipAuthRefresh = false,
    RequestCategory category = RequestCategory.coreApi,
  }) {
    return _executeWithRefresh<T>(
      method: 'POST',
      path: path,
      data: data,
      query: query,
      idempotencyKey: idempotencyKey,
      screen: screen,
      category: category,
      capturedAccountEpoch: _accountEpoch,
      capturedOrgEpoch: _orgEpoch,
      scopedToOrg: scopedToOrg,
      expectedOrgId: expectedOrgId ?? _activeOrgId,
      skipAuthRefresh: skipAuthRefresh,
    );
  }

  Future<T> patch<T>(
    String path, {
    Object? data,
    String? idempotencyKey,
    String screen = 'unknown',
    bool scopedToOrg = false,
    String? expectedOrgId,
    RequestCategory category = RequestCategory.coreApi,
  }) {
    return _executeWithRefresh<T>(
      method: 'PATCH',
      path: path,
      data: data,
      idempotencyKey: idempotencyKey,
      screen: screen,
      category: category,
      capturedAccountEpoch: _accountEpoch,
      capturedOrgEpoch: _orgEpoch,
      scopedToOrg: scopedToOrg,
      expectedOrgId: expectedOrgId ?? _activeOrgId,
    );
  }

  Future<T> put<T>(
    String path, {
    Object? data,
    String? idempotencyKey,
    String screen = 'unknown',
    bool scopedToOrg = false,
    String? expectedOrgId,
  }) {
    return _executeWithRefresh<T>(
      method: 'PUT',
      path: path,
      data: data,
      idempotencyKey: idempotencyKey,
      screen: screen,
      category: RequestCategory.coreApi,
      capturedAccountEpoch: _accountEpoch,
      capturedOrgEpoch: _orgEpoch,
      scopedToOrg: scopedToOrg,
      expectedOrgId: expectedOrgId ?? _activeOrgId,
    );
  }

  Future<T> delete<T>(
    String path, {
    Object? data,
    String screen = 'unknown',
    bool scopedToOrg = false,
    String? expectedOrgId,
  }) {
    return _executeWithRefresh<T>(
      method: 'DELETE',
      path: path,
      data: data,
      screen: screen,
      category: RequestCategory.coreApi,
      capturedAccountEpoch: _accountEpoch,
      capturedOrgEpoch: _orgEpoch,
      scopedToOrg: scopedToOrg,
      expectedOrgId: expectedOrgId ?? _activeOrgId,
    );
  }

  Future<T> _executeWithRefresh<T>({
    required String method,
    required String path,
    Object? data,
    Map<String, dynamic>? query,
    CancelToken? cancelToken,
    String? idempotencyKey,
    required String screen,
    required RequestCategory category,
    required int capturedAccountEpoch,
    required int capturedOrgEpoch,
    required bool scopedToOrg,
    required String? expectedOrgId,
    bool skipAuthRefresh = false,
    bool isRetry = false,
  }) async {
    final sw = Stopwatch()..start();
    try {
      final headers = <String, dynamic>{};
      if (_accessToken != null && !skipAuthRefresh) {
        headers['Authorization'] = 'Bearer $_accessToken';
      }
      if (idempotencyKey != null && idempotencyKey.isNotEmpty) {
        headers['Idempotency-Key'] = idempotencyKey;
      }

      final response = await _dio.request<dynamic>(
        path,
        data: data,
        queryParameters: query,
        cancelToken: cancelToken,
        options: Options(method: method, headers: headers),
      );
      sw.stop();

      metrics.record(
        screen: screen,
        method: method,
        path: path,
        category: category,
        statusCode: response.statusCode ?? 200,
        durationMs: sw.elapsedMilliseconds,
      );

      // Guard: Drop responses from a previous account or organization context!
      if (!skipAuthRefresh) {
        if (capturedAccountEpoch != _accountEpoch) {
          throw const StaleContextException('Account context changed while request was in flight.');
        }
        if (scopedToOrg && (capturedOrgEpoch != _orgEpoch || (expectedOrgId != null && expectedOrgId != _activeOrgId))) {
          throw const StaleContextException('Organization context changed while request was in flight.');
        }
      }

      return response.data as T;
    } on DioException catch (e) {
      sw.stop();
      final status = e.response?.statusCode ?? 0;

      // Retry eligible request ONCE after coordinated single-flight refresh, preserving Idempotency-Key!
      if (status == 401 && !isRetry && !skipAuthRefresh && !path.startsWith('/auth/')) {
        final refreshed = await refreshTokensCoordinated();
        if (refreshed) {
          return _executeWithRefresh<T>(
            method: method,
            path: path,
            data: data,
            query: query,
            cancelToken: cancelToken,
            idempotencyKey: idempotencyKey,
            screen: screen,
            category: category,
            capturedAccountEpoch: capturedAccountEpoch,
            capturedOrgEpoch: capturedOrgEpoch,
            scopedToOrg: scopedToOrg,
            expectedOrgId: expectedOrgId,
            skipAuthRefresh: skipAuthRefresh,
            isRetry: true,
          );
        }
        if (onSessionRevoked != null) {
          await onSessionRevoked!('Session expired or refresh failed.');
        }
      }

      final mapped = _mapDioError(e);
      if (status == 403 &&
          scopedToOrg &&
          expectedOrgId != null &&
          const {
            'CROSS_TENANT_ACCESS_DENIED',
            'AGENCY_GRANT_INACTIVE',
            'INSUFFICIENT_ORG_ROLE',
            'BRANCH_ACCESS_DENIED',
          }.contains(mapped.code)) {
        if (onOrgAccessRevoked != null) {
          await onOrgAccessRevoked!(expectedOrgId, mapped.code);
        }
      }

      metrics.record(
        screen: screen,
        method: method,
        path: path,
        category: category,
        statusCode: status,
        durationMs: sw.elapsedMilliseconds,
      );
      throw mapped;
    }
  }

  /// Coordinates simultaneous refresh attempts into a single network call.
  Future<bool> refreshTokensCoordinated() async {
    if (_refreshLock != null) {
      return _refreshLock!.future;
    }

    final completer = Completer<bool>();
    _refreshLock = completer;

    try {
      final storedRefresh = await tokenStore.readRefreshToken();
      if (storedRefresh == null || storedRefresh.isEmpty) {
        completer.complete(false);
        return false;
      }

      final sw = Stopwatch()..start();
      final res = await _dio.post<dynamic>(
        '/auth/refresh',
        data: {'refresh_token': storedRefresh},
        options: Options(headers: const {'Content-Type': 'application/json'}),
      );
      sw.stop();

      final body = Map<String, dynamic>.from(res.data as Map);
      final newAccess = body['access_token'] as String?;
      final newRefresh = body['refresh_token'] as String?;
      if (newAccess == null || newRefresh == null) {
        completer.complete(false);
        return false;
      }

      _accessToken = newAccess;
      await tokenStore.writeRefreshToken(newRefresh);
      metrics.record(
        screen: 'auth_refresh',
        method: 'POST',
        path: '/auth/refresh',
        statusCode: res.statusCode ?? 200,
        durationMs: sw.elapsedMilliseconds,
      );
      completer.complete(true);
      return true;
    } catch (_) {
      _accessToken = null;
      await tokenStore.clearAll();
      if (!completer.isCompleted) {
        completer.complete(false);
      }
      return false;
    } finally {
      _refreshLock = null;
    }
  }

  ApiException _mapDioError(DioException e) {
    final status = e.response?.statusCode ?? 0;
    final data = e.response?.data;
    if (data is Map) {
      final map = Map<String, dynamic>.from(data);
      final msg = map['message'] is List
          ? (map['message'] as List).join(', ')
          : (map['message']?.toString() ?? e.message ?? 'Request failed');
      return ApiException(
        statusCode: status,
        code: map['code']?.toString() ?? 'HTTP_$status',
        message: msg,
        details: map,
      );
    }
    if (e.type == DioExceptionType.cancel) {
      return ApiException(statusCode: 0, code: 'REQUEST_CANCELLED', message: 'Request cancelled.');
    }
    if (e.type == DioExceptionType.connectionError || e.type == DioExceptionType.connectionTimeout) {
      return ApiException(
        statusCode: 0,
        code: 'OFFLINE_OR_UNREACHABLE',
        message: 'Unable to reach KaamSetu servers. Check your internet connection.',
      );
    }
    return ApiException(
      statusCode: status,
      code: 'HTTP_$status',
      message: e.message ?? 'Unexpected network error',
    );
  }
}
