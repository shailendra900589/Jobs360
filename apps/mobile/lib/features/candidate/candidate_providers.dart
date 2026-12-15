import 'dart:async';
import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/models/models.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../auth/auth_controller.dart';

final taxonomyRolesProvider = FutureProvider<Map<String, dynamic>>((ref) async {
  final api = ref.watch(apiClientProvider);
  return api.getWithEtag('/taxonomy/roles', cacheKey: 'roles', screen: 'taxonomy');
});

final taxonomyCitiesProvider = FutureProvider<Map<String, dynamic>>((ref) async {
  final api = ref.watch(apiClientProvider);
  return api.getWithEtag('/taxonomy/cities', cacheKey: 'cities', screen: 'taxonomy');
});

class JobSearchFilters {
  const JobSearchFilters({
    this.query = '',
    this.city,
    this.locality,
    this.radiusKm,
    this.role,
    this.shift,
    this.workMode,
    this.employmentType,
    this.salaryMinInr,
    this.verifiedOnly = false,
    this.sort = 'relevance',
  });

  final String query;
  final String? city;
  final String? locality;
  final double? radiusKm;
  final String? role;
  final String? shift;
  final String? workMode;
  final String? employmentType;
  final int? salaryMinInr;
  final bool verifiedOnly;
  final String sort;

  int get activeFilterCount {
    var c = 0;
    if (city != null && city!.isNotEmpty) c++;
    if (locality != null && locality!.isNotEmpty) c++;
    if (radiusKm != null) c++;
    if (role != null && role!.isNotEmpty) c++;
    if (shift != null && shift!.isNotEmpty) c++;
    if (workMode != null && workMode!.isNotEmpty) c++;
    if (salaryMinInr != null && salaryMinInr! > 0) c++;
    if (verifiedOnly) c++;
    return c;
  }

  Map<String, dynamic> toQueryParams({String? cursor, int limit = 15}) => {
        if (query.trim().isNotEmpty) 'query': query.trim(),
        if (city != null && city!.isNotEmpty) 'city': city,
        if (locality != null && locality!.isNotEmpty) 'locality': locality,
        if (radiusKm != null) 'radius_km': radiusKm!.round(),
        if (role != null && role!.isNotEmpty) 'role': role,
        if (shift != null && shift!.isNotEmpty) 'shift': shift,
        if (workMode != null && workMode!.isNotEmpty) 'work_mode': workMode,
        if (employmentType != null && employmentType!.isNotEmpty) 'employment_type': employmentType,
        if (salaryMinInr != null && salaryMinInr! > 0) 'salary_min_minor': salaryMinInr! * 100,
        if (verifiedOnly) 'verified_only': 'true',
        'sort': sort,
        'limit': limit,
        'compact': 'true',
        'cursor': ?cursor,
      };

  JobSearchFilters copyWith({
    String? query,
    String? city,
    bool clearCity = false,
    String? locality,
    bool clearLocality = false,
    double? radiusKm,
    bool clearRadius = false,
    String? role,
    bool clearRole = false,
    String? shift,
    bool clearShift = false,
    String? workMode,
    bool clearWorkMode = false,
    int? salaryMinInr,
    bool clearSalary = false,
    bool? verifiedOnly,
    String? sort,
  }) =>
      JobSearchFilters(
        query: query ?? this.query,
        city: clearCity ? null : (city ?? this.city),
        locality: clearLocality ? null : (locality ?? this.locality),
        radiusKm: clearRadius ? null : (radiusKm ?? this.radiusKm),
        role: clearRole ? null : (role ?? this.role),
        shift: clearShift ? null : (shift ?? this.shift),
        workMode: clearWorkMode ? null : (workMode ?? this.workMode),
        salaryMinInr: clearSalary ? null : (salaryMinInr ?? this.salaryMinInr),
        verifiedOnly: verifiedOnly ?? this.verifiedOnly,
        sort: sort ?? this.sort,
      );
}

class DiscoverState {
  const DiscoverState({
    this.filters = const JobSearchFilters(),
    this.jobs = const [],
    this.total = 0,
    this.nextCursor,
    this.hasMore = false,
    this.isLoading = false,
    this.isLoadingMore = false,
    this.showingOfflineCache = false,
    this.error,
  });

  final JobSearchFilters filters;
  final List<JobSummary> jobs;
  final int total;
  final String? nextCursor;
  final bool hasMore;
  final bool isLoading;
  final bool isLoadingMore;
  final bool showingOfflineCache;
  final String? error;

  DiscoverState copyWith({
    JobSearchFilters? filters,
    List<JobSummary>? jobs,
    int? total,
    String? nextCursor,
    bool clearCursor = false,
    bool? hasMore,
    bool? isLoading,
    bool? isLoadingMore,
    bool? showingOfflineCache,
    String? error,
    bool clearError = false,
  }) =>
      DiscoverState(
        filters: filters ?? this.filters,
        jobs: jobs ?? this.jobs,
        total: total ?? this.total,
        nextCursor: clearCursor ? null : (nextCursor ?? this.nextCursor),
        hasMore: hasMore ?? this.hasMore,
        isLoading: isLoading ?? this.isLoading,
        isLoadingMore: isLoadingMore ?? this.isLoadingMore,
        showingOfflineCache: showingOfflineCache ?? this.showingOfflineCache,
        error: clearError ? null : (error ?? this.error),
      );
}

class DiscoverNotifier extends StateNotifier<DiscoverState> {
  DiscoverNotifier(this._ref) : super(const DiscoverState());

  final Ref _ref;
  Timer? _debounce;
  CancelToken? _activeCancel;

  void updateQueryDebounced(String query) {
    state = state.copyWith(filters: state.filters.copyWith(query: query));
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 300), () {
      search(reset: true);
    });
  }

  Future<void> applyFilters(JobSearchFilters next) async {
    state = state.copyWith(filters: next);
    await search(reset: true);
  }

  Future<void> clearFilters() async {
    state = state.copyWith(filters: const JobSearchFilters());
    await search(reset: true);
  }

  Future<void> search({bool reset = true}) async {
    _activeCancel?.cancel('Superseded by newer search');
    _activeCancel = CancelToken();
    final cancelToken = _activeCancel!;

    final isOnline = _ref.read(connectivityProvider);
    final api = _ref.read(apiClientProvider);

    if (!isOnline) {
      final cached = api.cacheStore.readCachedPublicJobs().map(JobSummary.fromJson).toList();
      final q = state.filters.query.trim().toLowerCase();
      final filtered = q.isEmpty
          ? cached
          : cached
              .where((j) =>
                  j.title.toLowerCase().contains(q) ||
                  (j.titleHi ?? '').toLowerCase().contains(q) ||
                  j.hiringOrgName.toLowerCase().contains(q))
              .toList();
      state = state.copyWith(
        jobs: filtered,
        total: filtered.length,
        hasMore: false,
        clearCursor: true,
        isLoading: false,
        showingOfflineCache: true,
        clearError: true,
      );
      return;
    }

    state = state.copyWith(isLoading: reset, isLoadingMore: !reset, clearError: true);

    try {
      final res = await api.get<Map<String, dynamic>>(
        '/jobs',
        query: state.filters.toQueryParams(cursor: reset ? null : state.nextCursor),
        cancelToken: cancelToken,
        screen: 'discover_search',
        deduplicate: false,
      );
      final rawItems = (res['items'] as List<dynamic>? ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
      final parsed = rawItems.map(JobSummary.fromJson).toList();

      if (reset && state.filters.query.isEmpty && state.filters.activeFilterCount == 0) {
        await api.cacheStore.writeCachedPublicJobs(rawItems);
      }

      state = state.copyWith(
        jobs: reset ? parsed : [...state.jobs, ...parsed],
        total: (res['total'] as num?)?.toInt() ?? parsed.length,
        nextCursor: res['next_cursor']?.toString(),
        clearCursor: res['next_cursor'] == null,
        hasMore: res['has_more'] == true,
        isLoading: false,
        isLoadingMore: false,
        showingOfflineCache: false,
      );
    } on ApiException catch (e) {
      if (e.code == 'REQUEST_CANCELLED') return;
      // Fallback to cached public jobs if network unreachable
      if (e.code == 'OFFLINE_OR_UNREACHABLE') {
        final cached = api.cacheStore.readCachedPublicJobs().map(JobSummary.fromJson).toList();
        if (cached.isNotEmpty) {
          state = state.copyWith(
            jobs: cached,
            total: cached.length,
            hasMore: false,
            isLoading: false,
            isLoadingMore: false,
            showingOfflineCache: true,
          );
          return;
        }
      }
      state = state.copyWith(isLoading: false, isLoadingMore: false, error: e.message);
    } on StaleContextException {
      // Silently ignore stale response
    }
  }

  Future<void> loadMore() async {
    if (!state.hasMore || state.isLoadingMore || state.nextCursor == null) return;
    await search(reset: false);
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _activeCancel?.cancel();
    super.dispose();
  }
}

final discoverProvider = StateNotifierProvider<DiscoverNotifier, DiscoverState>(
  (ref) => DiscoverNotifier(ref),
);

/// Compare up to 3 jobs side-by-side
class CompareJobsNotifier extends StateNotifier<List<JobSummary>> {
  CompareJobsNotifier() : super(const []);

  void toggle(JobSummary job) {
    if (state.any((j) => j.id == job.id)) {
      state = state.where((j) => j.id != job.id).toList();
    } else if (state.length < 3) {
      state = [...state, job];
    }
  }

  void clear() => state = const [];
}

final compareJobsProvider = StateNotifierProvider<CompareJobsNotifier, List<JobSummary>>(
  (ref) => CompareJobsNotifier(),
);

final savedJobIdsProvider = StateProvider<Set<String>>((ref) => const {});

final candidateHomeProvider = FutureProvider<Map<String, dynamic>?>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return null;
  final api = ref.watch(apiClientProvider);
  final data = await api.get<Map<String, dynamic>>('/mobile/candidate/home', screen: 'candidate_home');
  final saved = (data['saved_job_ids'] as List<dynamic>? ?? const []).map((e) => e.toString()).toSet();
  ref.read(savedJobIdsProvider.notifier).state = saved;
  return data;
});

final savedJobsListProvider = FutureProvider<List<JobSummary>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/me/saved-jobs', screen: 'saved_jobs');
  final list = (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => JobSummary.fromJson(Map<String, dynamic>.from(e)))
      .toList();
  ref.read(savedJobIdsProvider.notifier).state = list.map((e) => e.id).toSet();
  return list;
});

final jobAlertsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/me/job-alerts', screen: 'job_alerts');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final candidateApplicationsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/me/applications', screen: 'candidate_activity');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final candidateOffersProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/me/offers', screen: 'candidate_activity');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final candidateJoiningCasesProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/me/joining-cases', screen: 'candidate_joining');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final candidateInvitesProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/me/invites', screen: 'candidate_inbox');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final conversationsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/conversations', screen: 'candidate_inbox');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final contactGrantsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/me/contact-grants', screen: 'candidate_inbox');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final candidateProfileProvider = FutureProvider<Map<String, dynamic>?>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return null;
  final api = ref.watch(apiClientProvider);
  return api.get<Map<String, dynamic>>('/me/candidate-profile', screen: 'candidate_profile');
});

final supportTicketsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  if (!session.isAuthenticated) return [];
  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>('/support/tickets', screen: 'candidate_support');
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});
