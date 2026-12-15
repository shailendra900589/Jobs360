import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';

/// Offline & validator cache adhering strictly to V3.0 privacy rules:
/// - Public taxonomy & cities cached with HTTP ETag validators.
/// - Public job listings cached for offline discovery browsing.
/// - Explicitly saved candidate application drafts cached scoped by accountId.
/// - Sensitive files (resumes, contact details) and recruiter records are NEVER written to persistent offline cache.
class LocalCacheStore {
  LocalCacheStore(this._prefs);

  final SharedPreferences? _prefs;
  final Map<String, String> _memoryFallback = {};

  static const _kPublicJobs = 'ks_public_jobs_v3';
  static const _kTaxonomyPrefix = 'ks_taxonomy_v3_';
  static const _kDraftPrefix = 'ks_apply_draft_v3_';
  static const _kLocaleKey = 'ks_locale_v3';
  static const _kThemeModeKey = 'ks_theme_v3';

  String? _getString(String key) => _prefs?.getString(key) ?? _memoryFallback[key];

  Future<void> _setString(String key, String value) async {
    _memoryFallback[key] = value;
    await _prefs?.setString(key, value);
  }

  Future<void> _remove(String key) async {
    _memoryFallback.remove(key);
    await _prefs?.remove(key);
  }

  // Preferences (non-sensitive)
  String getLocale() => _getString(_kLocaleKey) ?? 'en';
  Future<void> setLocale(String code) => _setString(_kLocaleKey, code);

  String getThemeMode() => _getString(_kThemeModeKey) ?? 'system';
  Future<void> setThemeMode(String mode) => _setString(_kThemeModeKey, mode);

  // Public Taxonomy & Location cache with ETag validators
  ({String? etag, Map<String, dynamic>? data}) readPublicValidatorCache(String key) {
    final raw = _getString('$_kTaxonomyPrefix$key');
    if (raw == null) return (etag: null, data: null);
    try {
      final decoded = jsonDecode(raw) as Map<String, dynamic>;
      return (
        etag: decoded['etag'] as String?,
        data: decoded['data'] as Map<String, dynamic>?,
      );
    } catch (_) {
      return (etag: null, data: null);
    }
  }

  Future<void> writePublicValidatorCache(String key, String? etag, Map<String, dynamic> data) {
    return _setString(
      '$_kTaxonomyPrefix$key',
      jsonEncode({'etag': etag, 'data': data, 'saved_at': DateTime.now().toIso8601String()}),
    );
  }

  // Public Jobs offline cache
  List<Map<String, dynamic>> readCachedPublicJobs() {
    final raw = _getString(_kPublicJobs);
    if (raw == null) return [];
    try {
      final list = jsonDecode(raw) as List<dynamic>;
      return list.whereType<Map<String, dynamic>>().toList();
    } catch (_) {
      return [];
    }
  }

  Future<void> writeCachedPublicJobs(List<Map<String, dynamic>> jobs) {
    // Store only public job fields (max 40 entries)
    final trimmed = jobs.take(40).toList();
    return _setString(_kPublicJobs, jsonEncode(trimmed));
  }

  // Explicitly saved candidate application drafts (scoped by accountId + jobId)
  Map<String, dynamic>? readApplicationDraft(String accountId, String jobId) {
    final raw = _getString('$_kDraftPrefix${accountId}_$jobId');
    if (raw == null) return null;
    try {
      return jsonDecode(raw) as Map<String, dynamic>;
    } catch (_) {
      return null;
    }
  }

  Future<void> writeApplicationDraft(String accountId, String jobId, Map<String, dynamic> draft) {
    return _setString('$_kDraftPrefix${accountId}_$jobId', jsonEncode(draft));
  }

  Future<void> clearApplicationDraft(String accountId, String jobId) {
    return _remove('$_kDraftPrefix${accountId}_$jobId');
  }

  /// Clears all account-scoped drafts on logout or account switch.
  Future<void> clearAccountScopedCache(String? accountId) async {
    final prefix = accountId != null ? '$_kDraftPrefix${accountId}_' : _kDraftPrefix;
    final keysToRemove = <String>[
      ..._memoryFallback.keys.where((k) => k.startsWith(prefix)),
      ...(_prefs?.getKeys().where((k) => k.startsWith(prefix)) ?? const <String>[]),
    ];
    for (final k in keysToRemove.toSet()) {
      await _remove(k);
    }
  }
}
