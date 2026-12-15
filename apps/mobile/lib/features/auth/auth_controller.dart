import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/config/app_config.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/models/models.dart';
import '../../core/network/api_client.dart';
import '../../core/network/request_metrics.dart';
import '../../core/storage/local_cache_store.dart';
import '../../core/storage/secure_token_store.dart';

final appConfigProvider = Provider<AppConfig>((ref) => AppConfig.fromEnvironment());
final secureTokenStoreProvider = Provider<SecureTokenStore>((ref) => DeviceSecureTokenStore());
final localCacheStoreProvider = Provider<LocalCacheStore>((ref) => LocalCacheStore(null));
final requestMetricsProvider = Provider<RequestMetricsTracker>((ref) => RequestMetricsTracker());

final localeProvider = StateNotifierProvider<LocaleNotifier, String>((ref) {
  final cache = ref.watch(localCacheStoreProvider);
  return LocaleNotifier(cache);
});

class LocaleNotifier extends StateNotifier<String> {
  LocaleNotifier(this._cache) : super(_cache.getLocale());
  final LocalCacheStore _cache;

  Future<void> setLocale(String code) async {
    final normalized = code == 'hi' ? 'hi' : 'en';
    state = normalized;
    await _cache.setLocale(normalized);
  }
}

final stringsProvider = Provider<AppStrings>((ref) => AppStrings(ref.watch(localeProvider)));

final themeModeProvider = StateNotifierProvider<ThemeModeNotifier, ThemeMode>((ref) {
  final cache = ref.watch(localCacheStoreProvider);
  return ThemeModeNotifier(cache);
});

class ThemeModeNotifier extends StateNotifier<ThemeMode> {
  ThemeModeNotifier(this._cache) : super(_parse(_cache.getThemeMode()));
  final LocalCacheStore _cache;

  static ThemeMode _parse(String raw) => switch (raw) {
        'dark' => ThemeMode.dark,
        'light' => ThemeMode.light,
        _ => ThemeMode.system,
      };

  Future<void> setMode(ThemeMode mode) async {
    state = mode;
    await _cache.setThemeMode(switch (mode) {
      ThemeMode.dark => 'dark',
      ThemeMode.light => 'light',
      ThemeMode.system => 'system',
    });
  }
}

final apiClientProvider = Provider<ApiClient>((ref) {
  return ApiClient(
    config: ref.watch(appConfigProvider),
    tokenStore: ref.watch(secureTokenStoreProvider),
    cacheStore: ref.watch(localCacheStoreProvider),
    metrics: ref.watch(requestMetricsProvider),
    onSessionRevoked: (reason) async {
      await ref.read(sessionProvider.notifier).handleSessionRevoked(reason);
    },
    onOrgAccessRevoked: (orgId, code) async {
      await ref.read(sessionProvider.notifier).handleOrgAccessRevoked(orgId, code);
    },
  );
});

class SessionState {
  const SessionState({
    this.initialized = false,
    this.isLoading = false,
    this.isAuthenticated = false,
    this.bootstrap,
    this.activeMode = AppMode.candidate,
    this.selectedOrgId,
    this.orgSwitchVersion = 0,
    this.revocationNotice,
  });

  final bool initialized;
  final bool isLoading;
  final bool isAuthenticated;
  final MobileBootstrap? bootstrap;
  final AppMode activeMode;
  final String? selectedOrgId;
  final int orgSwitchVersion;
  final String? revocationNotice;

  bool get canAccessRecruiter => bootstrap?.canUseRecruiterMode == true;

  OrgMembershipSummary? get selectedOrg {
    final orgs = bootstrap?.organizations ?? const <OrgMembershipSummary>[];
    if (orgs.isEmpty) return null;
    if (selectedOrgId != null) {
      for (final o in orgs) {
        if (o.orgId == selectedOrgId) return o;
      }
    }
    return orgs.first;
  }

  SessionState copyWith({
    bool? initialized,
    bool? isLoading,
    bool? isAuthenticated,
    MobileBootstrap? bootstrap,
    bool clearBootstrap = false,
    AppMode? activeMode,
    String? selectedOrgId,
    bool clearSelectedOrg = false,
    int? orgSwitchVersion,
    String? revocationNotice,
    bool clearRevocationNotice = false,
  }) {
    return SessionState(
      initialized: initialized ?? this.initialized,
      isLoading: isLoading ?? this.isLoading,
      isAuthenticated: isAuthenticated ?? this.isAuthenticated,
      bootstrap: clearBootstrap ? null : (bootstrap ?? this.bootstrap),
      activeMode: activeMode ?? this.activeMode,
      selectedOrgId: clearSelectedOrg ? null : (selectedOrgId ?? this.selectedOrgId),
      orgSwitchVersion: orgSwitchVersion ?? this.orgSwitchVersion,
      revocationNotice: clearRevocationNotice ? null : (revocationNotice ?? this.revocationNotice),
    );
  }
}

class SessionNotifier extends StateNotifier<SessionState> {
  SessionNotifier(this._ref) : super(const SessionState());

  final Ref _ref;
  ApiClient get _api => _ref.read(apiClientProvider);

  /// Cold launch session restore: tries stored refresh token -> single GET /mobile/bootstrap.
  Future<void> initialize() async {
    if (state.initialized) return;
    state = state.copyWith(isLoading: true);
    try {
      final hasRefresh = (await _api.tokenStore.readRefreshToken())?.isNotEmpty == true;
      if (hasRefresh) {
        final ok = await _api.refreshTokensCoordinated();
        if (ok) {
          await _loadBootstrap(screen: 'cold_launch');
          return;
        }
      }
      state = state.copyWith(initialized: true, isLoading: false, isAuthenticated: false);
    } catch (_) {
      state = state.copyWith(initialized: true, isLoading: false, isAuthenticated: false);
    }
  }

  Future<Map<String, dynamic>> startOtp({required String type, required String value}) async {
    final data = await _api.post<Map<String, dynamic>>(
      '/auth/otp/start',
      data: {'type': type, 'value': value.trim()},
      screen: 'login',
      skipAuthRefresh: true,
    );
    return Map<String, dynamic>.from(data);
  }

  Future<void> verifyOtp({
    required String challengeId,
    required String code,
    String? displayName,
  }) async {
    state = state.copyWith(isLoading: true, clearRevocationNotice: true);
    try {
      final res = await _api.post<Map<String, dynamic>>(
        '/auth/otp/verify',
        data: {
          'challenge_id': challengeId,
          'code': code.trim(),
          'locale': _ref.read(localeProvider),
          if (displayName != null && displayName.trim().isNotEmpty) 'display_name': displayName.trim(),
        },
        screen: 'login',
        skipAuthRefresh: true,
      );

      final access = res['access_token'] as String;
      final refresh = res['refresh_token'] as String;
      final userId = (res['user'] as Map?)?['id']?.toString();

      // Clear previous account cache if switching accounts
      if (_api.activeAccountId != null && _api.activeAccountId != userId) {
        await _api.cacheStore.clearAccountScopedCache(_api.activeAccountId);
      }

      await _api.tokenStore.writeRefreshToken(refresh);
      _api.setSessionContext(accessToken: access, accountId: userId);
      await _loadBootstrap(screen: 'login_bootstrap');
    } catch (e) {
      state = state.copyWith(isLoading: false);
      rethrow;
    }
  }

  Future<void> demoSsoLogin({required String email, required String orgSlug}) async {
    state = state.copyWith(isLoading: true, clearRevocationNotice: true);
    try {
      final res = await _api.post<Map<String, dynamic>>(
        '/auth/sso/demo-login',
        data: {'email': email.trim(), 'org_slug': orgSlug.trim()},
        screen: 'login',
        skipAuthRefresh: true,
      );
      final access = res['access_token'] as String;
      final refresh = res['refresh_token'] as String;
      await _api.tokenStore.writeRefreshToken(refresh);
      _api.setSessionContext(accessToken: access, accountId: null, orgId: res['org_id']?.toString());
      await _loadBootstrap(screen: 'sso_bootstrap', preferredOrgId: res['org_id']?.toString());
    } catch (e) {
      state = state.copyWith(isLoading: false);
      rethrow;
    }
  }

  /// Warm refresh / re-check bootstrap roles & org access (also called on protected deep links).
  Future<void> refreshBootstrap({String screen = 'warm_launch', String? preferredOrgId}) async {
    if (!_api.hasSession) return;
    await _loadBootstrap(screen: screen, preferredOrgId: preferredOrgId ?? state.selectedOrgId);
  }

  Future<void> _loadBootstrap({required String screen, String? preferredOrgId}) async {
    final res = await _api.get<Map<String, dynamic>>(
      '/mobile/bootstrap',
      query: preferredOrgId != null ? {'org_id': preferredOrgId} : null,
      screen: screen,
      deduplicate: true,
    );
    final boot = MobileBootstrap.fromJson(Map<String, dynamic>.from(res));

    _api.setSessionContext(
      accessToken: _api.accessToken,
      accountId: boot.profile.userId,
      orgId: boot.selectedOrgId,
    );

    // Enforce server-granted modes: fall back to Candidate mode immediately if Recruiter access was revoked!
    final nextMode = (state.activeMode == AppMode.recruiter && boot.canUseRecruiterMode)
        ? AppMode.recruiter
        : AppMode.candidate;

    state = state.copyWith(
      initialized: true,
      isLoading: false,
      isAuthenticated: true,
      bootstrap: boot,
      activeMode: nextMode,
      selectedOrgId: boot.selectedOrgId,
      clearSelectedOrg: boot.selectedOrgId == null,
      orgSwitchVersion: state.orgSwitchVersion + 1,
    );
  }

  /// Switch between Candidate and Recruiter mode ONLY if server granted recruiter access.
  bool switchMode(AppMode mode) {
    if (mode == AppMode.recruiter && !state.canAccessRecruiter) {
      return false;
    }
    state = state.copyWith(activeMode: mode);
    return true;
  }

  /// Switch selected recruiter organization, invalidating previous org cache & epoch immediately.
  Future<void> switchOrganization(String newOrgId) async {
    final orgs = state.bootstrap?.organizations ?? const [];
    final allowed = orgs.any((o) => o.orgId == newOrgId);
    if (!allowed) return;

    _api.switchOrganization(newOrgId);
    state = state.copyWith(
      selectedOrgId: newOrgId,
      orgSwitchVersion: state.orgSwitchVersion + 1,
      clearRevocationNotice: true,
    );
  }

  Future<void> handleOrgAccessRevoked(String revokedOrgId, String code) async {
    _api.switchOrganization(null);
    state = state.copyWith(
      revocationNotice: 'Access to organization was revoked or changed ($code). Re-syncing permissions.',
      orgSwitchVersion: state.orgSwitchVersion + 1,
    );
    try {
      await _loadBootstrap(screen: 'revocation_recheck');
    } catch (_) {
      state = state.copyWith(activeMode: AppMode.candidate, clearSelectedOrg: true);
    }
  }

  Future<void> handleSessionRevoked(String reason) async {
    await _api.clearSession();
    state = SessionState(
      initialized: true,
      isAuthenticated: false,
      activeMode: AppMode.candidate,
      orgSwitchVersion: state.orgSwitchVersion + 1,
      revocationNotice: reason,
    );
  }

  Future<void> logout() async {
    try {
      final rt = await _api.tokenStore.readRefreshToken();
      if (rt != null) {
        await _api.post('/auth/logout', data: {'refresh_token': rt}, screen: 'logout', skipAuthRefresh: true);
      }
    } catch (_) {}
    await _api.clearSession();
    state = SessionState(
      initialized: true,
      isAuthenticated: false,
      activeMode: AppMode.candidate,
      orgSwitchVersion: state.orgSwitchVersion + 1,
    );
  }
}

final sessionProvider = StateNotifierProvider<SessionNotifier, SessionState>(
  (ref) => SessionNotifier(ref),
);
