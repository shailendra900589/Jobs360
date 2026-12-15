import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/models/models.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'candidate_providers.dart';

class DiscoverScreen extends ConsumerStatefulWidget {
  const DiscoverScreen({super.key});

  @override
  ConsumerState<DiscoverScreen> createState() => _DiscoverScreenState();
}

class _DiscoverScreenState extends ConsumerState<DiscoverScreen> {
  final _searchCtrl = TextEditingController();
  final _scrollCtrl = ScrollController();

  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      if (ref.read(discoverProvider).jobs.isEmpty) {
        ref.read(discoverProvider.notifier).search(reset: true);
      }
      if (ref.read(sessionProvider).isAuthenticated) {
        ref.read(candidateHomeProvider);
      }
    });
    _scrollCtrl.addListener(() {
      if (_scrollCtrl.position.pixels >= _scrollCtrl.position.maxScrollExtent - 250) {
        ref.read(discoverProvider.notifier).loadMore();
      }
    });
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _scrollCtrl.dispose();
    super.dispose();
  }

  Future<void> _toggleSave(JobSummary job) async {
    final session = ref.read(sessionProvider);
    if (!session.isAuthenticated) {
      context.push('/login?redirect=/discover');
      return;
    }
    final isOnline = ref.read(connectivityProvider);
    if (!isOnline) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Reconnect to update saved jobs.')),
      );
      return;
    }
    final api = ref.read(apiClientProvider);
    final current = ref.read(savedJobIdsProvider);
    final alreadySaved = current.contains(job.id);
    if (alreadySaved) {
      await api.delete('/me/saved-jobs/${job.id}', screen: 'discover_save');
      ref.read(savedJobIdsProvider.notifier).state = {...current}..remove(job.id);
    } else {
      await api.put('/me/saved-jobs/${job.id}', screen: 'discover_save');
      ref.read(savedJobIdsProvider.notifier).state = {...current, job.id};
    }
    ref.invalidate(savedJobsListProvider);
  }

  Future<void> _openFilterSheet() async {
    final citiesAsync = await ref.read(taxonomyCitiesProvider.future).catchError((_) => <String, dynamic>{});
    if (!mounted) return;
    final current = ref.read(discoverProvider).filters;
    final updated = await showModalBottomSheet<JobSearchFilters>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => _FilterSheet(
        initial: current,
        cities: (citiesAsync['cities'] as List<dynamic>? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList(),
      ),
    );
    if (updated != null) {
      await ref.read(discoverProvider.notifier).applyFilters(updated);
    }
  }

  @override
  Widget build(BuildContext context) {
    final state = ref.watch(discoverProvider);
    final isOnline = ref.watch(connectivityProvider);
    final locale = ref.watch(localeProvider);
    final strings = ref.watch(stringsProvider);
    final session = ref.watch(sessionProvider);
    final savedIds = ref.watch(savedJobIdsProvider);
    final compared = ref.watch(compareJobsProvider);
    final cs = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: AppBar(
        title: Text(strings.t('brand'), overflow: TextOverflow.ellipsis),
        actions: [
          if (session.canAccessRecruiter)
            IconButton(
              tooltip: strings.t('recruiter_mode'),
              onPressed: () {
                ref.read(sessionProvider.notifier).switchMode(AppMode.recruiter);
                context.go('/recruiter/overview');
              },
              icon: const Icon(Icons.business_center_outlined),
            ),
          IconButton(
            tooltip: 'Switch language',
            onPressed: () => ref.read(localeProvider.notifier).setLocale(locale == 'en' ? 'hi' : 'en'),
            icon: Text(locale == 'en' ? 'हिं' : 'EN', style: const TextStyle(fontWeight: FontWeight.w700)),
          ),
          if (!session.isAuthenticated)
            IconButton(
              tooltip: strings.t('sign_in'),
              onPressed: () => context.push('/login'),
              icon: const Icon(Icons.login_rounded),
            ),
        ],
      ),
      body: Column(
        children: [
          if (!isOnline || state.showingOfflineCache) OfflineBanner(strings: strings),
          Padding(
            padding: const EdgeInsets.fromLTRB(14, 10, 14, 8),
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    key: const Key('discover_search_field'),
                    controller: _searchCtrl,
                    onChanged: (v) => ref.read(discoverProvider.notifier).updateQueryDebounced(v),
                    decoration: InputDecoration(
                      hintText: strings.t('search_hint'),
                      prefixIcon: const Icon(Icons.search_rounded),
                      suffixIcon: _searchCtrl.text.isNotEmpty
                          ? IconButton(
                              icon: const Icon(Icons.clear),
                              onPressed: () {
                                _searchCtrl.clear();
                                ref.read(discoverProvider.notifier).updateQueryDebounced('');
                              },
                            )
                          : null,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Badge(
                  isLabelVisible: state.filters.activeFilterCount > 0,
                  label: Text('${state.filters.activeFilterCount}'),
                  child: IconButton.filledTonal(
                    key: const Key('discover_filter_btn'),
                    tooltip: strings.t('filters'),
                    constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
                    onPressed: _openFilterSheet,
                    icon: const Icon(Icons.tune_rounded),
                  ),
                ),
              ],
            ),
          ),
          if (compared.isNotEmpty)
            Container(
              width: double.infinity,
              margin: const EdgeInsets.fromLTRB(14, 0, 14, 8),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: cs.primaryContainer,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      '${compared.length}/3 jobs selected to compare',
                      style: Theme.of(context).textTheme.labelMedium?.copyWith(color: cs.onPrimaryContainer),
                    ),
                  ),
                  TextButton(
                    onPressed: () => context.go('/saved'),
                    child: Text(strings.t('compare')),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close, size: 18),
                    onPressed: () => ref.read(compareJobsProvider.notifier).clear(),
                  ),
                ],
              ),
            ),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () => ref.read(discoverProvider.notifier).search(reset: true),
              child: Builder(
                builder: (context) {
                  if (state.isLoading && state.jobs.isEmpty) {
                    return AccessibleStateView(
                      icon: Icons.work_outline,
                      title: locale == 'hi' ? 'नौकरियाँ लोड हो रही हैं...' : 'Loading jobs...',
                      message: strings.t('tagline'),
                      isLoading: true,
                    );
                  }
                  if (state.error != null && state.jobs.isEmpty) {
                    return AccessibleStateView(
                      icon: Icons.error_outline_rounded,
                      title: 'Could not load jobs',
                      message: state.error!,
                      actionLabel: strings.t('retry'),
                      onAction: () => ref.read(discoverProvider.notifier).search(reset: true),
                    );
                  }
                  if (state.jobs.isEmpty) {
                    return AccessibleStateView(
                      icon: Icons.search_off_rounded,
                      title: locale == 'hi' ? 'कोई नौकरी नहीं मिली' : 'No matching jobs found',
                      message: locale == 'hi'
                          ? 'फ़िल्टर हटाएँ या दूसरे शब्द से खोजें।'
                          : 'Try clearing filters or searching another role/city.',
                      actionLabel: strings.t('clear_filters'),
                      onAction: () {
                        _searchCtrl.clear();
                        ref.read(discoverProvider.notifier).clearFilters();
                      },
                    );
                  }
                  return ListView.separated(
                    controller: _scrollCtrl,
                    padding: const EdgeInsets.fromLTRB(14, 4, 14, 24),
                    itemCount: state.jobs.length + (state.hasMore ? 1 : 0),
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (ctx, i) {
                      if (i >= state.jobs.length) {
                        return const Padding(
                          padding: EdgeInsets.all(16),
                          child: Center(child: CircularProgressIndicator()),
                        );
                      }
                      final job = state.jobs[i];
                      return JobCard(
                        job: job,
                        locale: locale,
                        strings: strings,
                        isSaved: savedIds.contains(job.id),
                        isCompared: compared.any((c) => c.id == job.id),
                        onTap: () => context.push('/jobs/${job.id}'),
                        onToggleSave: () => _toggleSave(job),
                        onToggleCompare: () => ref.read(compareJobsProvider.notifier).toggle(job),
                      );
                    },
                  );
                },
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _FilterSheet extends StatefulWidget {
  const _FilterSheet({required this.initial, required this.cities});
  final JobSearchFilters initial;
  final List<Map<String, dynamic>> cities;

  @override
  State<_FilterSheet> createState() => _FilterSheetState();
}

class _FilterSheetState extends State<_FilterSheet> {
  late String? _city = widget.initial.city;
  late String? _locality = widget.initial.locality;
  late double _radiusKm = widget.initial.radiusKm ?? 15;
  late bool _useRadius = widget.initial.radiusKm != null;
  late String? _shift = widget.initial.shift;
  late String? _workMode = widget.initial.workMode;
  late bool _verifiedOnly = widget.initial.verifiedOnly;
  late String _sort = widget.initial.sort;
  late final TextEditingController _salaryCtrl = TextEditingController(
    text: widget.initial.salaryMinInr?.toString() ?? '',
  );

  @override
  void dispose() {
    _salaryCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final selectedCityObj = widget.cities.where((c) => c['slug'] == _city).firstOrNull;
    final localities = (selectedCityObj?['localities'] as List<dynamic>? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();

    return Padding(
      padding: EdgeInsets.fromLTRB(16, 16, 16, MediaQuery.of(context).viewInsets.bottom + 16),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Text('Filters', style: Theme.of(context).textTheme.titleLarge),
                const Spacer(),
                TextButton(
                  onPressed: () => Navigator.pop(context, const JobSearchFilters()),
                  child: const Text('Reset'),
                ),
              ],
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<String?>(
              initialValue: _city,
              decoration: const InputDecoration(labelText: 'City'),
              items: [
                const DropdownMenuItem(value: null, child: Text('All Cities')),
                ...widget.cities.map(
                  (c) => DropdownMenuItem(
                    value: c['slug']?.toString(),
                    child: Text('${c['name']} (${c['name_hi'] ?? ''})'),
                  ),
                ),
              ],
              onChanged: (v) => setState(() {
                _city = v;
                _locality = null;
              }),
            ),
            if (localities.isNotEmpty) ...[
              const SizedBox(height: 10),
              DropdownButtonFormField<String?>(
                initialValue: _locality,
                decoration: const InputDecoration(labelText: 'Locality'),
                items: [
                  const DropdownMenuItem(value: null, child: Text('Any Locality')),
                  ...localities.map(
                    (l) => DropdownMenuItem(
                      value: l['slug']?.toString(),
                      child: Text(l['name']?.toString() ?? ''),
                    ),
                  ),
                ],
                onChanged: (v) => setState(() => _locality = v),
              ),
            ],
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text('Limit commute radius (${_radiusKm.round()} km)'),
              value: _useRadius,
              onChanged: (v) => setState(() => _useRadius = v),
            ),
            if (_useRadius)
              Slider(
                min: 3,
                max: 40,
                divisions: 37,
                value: _radiusKm,
                label: '${_radiusKm.round()} km',
                onChanged: (v) => setState(() => _radiusKm = v),
              ),
            const SizedBox(height: 8),
            TextField(
              controller: _salaryCtrl,
              keyboardType: TextInputType.number,
              decoration: const InputDecoration(labelText: 'Minimum Fixed Pay (INR / month)'),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: ['DAY', 'NIGHT', 'ROTATIONAL', 'FLEXIBLE'].map((s) {
                return FilterChip(
                  label: Text(s),
                  selected: _shift == s,
                  onSelected: (sel) => setState(() => _shift = sel ? s : null),
                );
              }).toList(),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: ['ONSITE', 'HYBRID', 'REMOTE', 'FIELD'].map((m) {
                return FilterChip(
                  label: Text(m),
                  selected: _workMode == m,
                  onSelected: (sel) => setState(() => _workMode = sel ? m : null),
                );
              }).toList(),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Verified Employers Only'),
              value: _verifiedOnly,
              onChanged: (v) => setState(() => _verifiedOnly = v),
            ),
            DropdownButtonFormField<String>(
              initialValue: _sort,
              decoration: const InputDecoration(labelText: 'Sort By'),
              items: const [
                DropdownMenuItem(value: 'relevance', child: Text('Relevance & Fit')),
                DropdownMenuItem(value: 'freshness', child: Text('Freshness / Reconfirmed')),
                DropdownMenuItem(value: 'pay', child: Text('Highest Fixed Pay')),
                DropdownMenuItem(value: 'distance', child: Text('Nearest Commute')),
              ],
              onChanged: (v) => setState(() => _sort = v ?? 'relevance'),
            ),
            const SizedBox(height: 16),
            SizedBox(
              width: double.infinity,
              child: FilledButton(
                onPressed: () {
                  Navigator.pop(
                    context,
                    widget.initial.copyWith(
                      city: _city,
                      clearCity: _city == null,
                      locality: _locality,
                      clearLocality: _locality == null,
                      radiusKm: _useRadius ? _radiusKm : null,
                      clearRadius: !_useRadius,
                      shift: _shift,
                      clearShift: _shift == null,
                      workMode: _workMode,
                      clearWorkMode: _workMode == null,
                      salaryMinInr: int.tryParse(_salaryCtrl.text.trim()),
                      clearSalary: int.tryParse(_salaryCtrl.text.trim()) == null,
                      verifiedOnly: _verifiedOnly,
                      sort: _sort,
                    ),
                  );
                },
                child: const Text('Apply Filters'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
