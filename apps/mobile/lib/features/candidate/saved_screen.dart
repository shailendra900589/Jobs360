import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'candidate_providers.dart';

class SavedScreen extends ConsumerStatefulWidget {
  const SavedScreen({super.key});

  @override
  ConsumerState<SavedScreen> createState() => _SavedScreenState();
}

class _SavedScreenState extends ConsumerState<SavedScreen> {
  Future<void> _createAlertDialog() async {
    final nameCtrl = TextEditingController();
    final queryCtrl = TextEditingController();
    final created = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Create Job Alert'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Alert Name (e.g. Telecaller Bengaluru)')),
            const SizedBox(height: 10),
            TextField(controller: queryCtrl, decoration: const InputDecoration(labelText: 'Keyword / Role')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              await ref.read(apiClientProvider).post(
                '/me/job-alerts',
                data: {
                  'name': nameCtrl.text.trim().isEmpty ? 'Job Alert' : nameCtrl.text.trim(),
                  'filters_json': {'query': queryCtrl.text.trim()},
                  'frequency': 'DAILY',
                },
                screen: 'job_alerts',
              );
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Save Alert'),
          ),
        ],
      ),
    );
    nameCtrl.dispose();
    queryCtrl.dispose();
    if (created == true) {
      ref.invalidate(jobAlertsProvider);
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final isOnline = ref.watch(connectivityProvider);
    final locale = ref.watch(localeProvider);
    final strings = ref.watch(stringsProvider);
    final compared = ref.watch(compareJobsProvider);

    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: Text(strings.t('tab_saved')),
          bottom: TabBar(
            tabs: [
              const Tab(text: 'Saved Jobs'),
              Tab(text: 'Compare (${compared.length})'),
              const Tab(text: 'Job Alerts'),
            ],
          ),
        ),
        body: Column(
          children: [
            if (!isOnline) OfflineBanner(strings: strings),
            Expanded(
              child: TabBarView(
                children: [
                  // Tab 1: Saved Jobs
                  !session.isAuthenticated
                      ? AccessibleStateView(
                          icon: Icons.bookmark_border_rounded,
                          title: 'Sign in to view saved jobs',
                          message: 'Keep track of verified roles across devices.',
                          actionLabel: strings.t('sign_in'),
                          onAction: () => context.push('/login?redirect=/saved'),
                        )
                      : ref.watch(savedJobsListProvider).when(
                            loading: () => const AccessibleStateView(
                              icon: Icons.bookmark_border,
                              title: 'Loading saved jobs...',
                              message: '',
                              isLoading: true,
                            ),
                            error: (e, _) => AccessibleStateView(
                              icon: Icons.error_outline,
                              title: 'Failed to load saved jobs',
                              message: e.toString(),
                              actionLabel: strings.t('retry'),
                              onAction: () => ref.invalidate(savedJobsListProvider),
                            ),
                            data: (items) {
                              if (items.isEmpty) {
                                return AccessibleStateView(
                                  icon: Icons.bookmark_border_rounded,
                                  title: 'No saved jobs yet',
                                  message: 'Tap the bookmark icon on any job card to save it.',
                                  actionLabel: 'Browse Jobs',
                                  onAction: () => context.go('/discover'),
                                );
                              }
                              return RefreshIndicator(
                                onRefresh: () async => ref.invalidate(savedJobsListProvider),
                                child: ListView.separated(
                                  padding: const EdgeInsets.all(14),
                                  itemCount: items.length,
                                  separatorBuilder: (_, _) => const SizedBox(height: 10),
                                  itemBuilder: (_, i) {
                                    final j = items[i];
                                    return JobCard(
                                      job: j,
                                      locale: locale,
                                      strings: strings,
                                      isSaved: true,
                                      isCompared: compared.any((c) => c.id == j.id),
                                      onTap: () => context.push('/jobs/${j.id}'),
                                      onToggleCompare: () => ref.read(compareJobsProvider.notifier).toggle(j),
                                      onToggleSave: !isOnline
                                          ? null
                                          : () async {
                                              await ref.read(apiClientProvider).delete('/me/saved-jobs/${j.id}', screen: 'saved_jobs');
                                              ref.invalidate(savedJobsListProvider);
                                            },
                                    );
                                  },
                                ),
                              );
                            },
                          ),

                  // Tab 2: Side-by-side Job Comparison
                  compared.isEmpty
                      ? AccessibleStateView(
                          icon: Icons.compare_arrows_rounded,
                          title: 'Compare up to 3 jobs',
                          message: 'Tap "Compare" on job cards in Discover to compare fixed pay, shift, weekly offs, and commute side by side.',
                          actionLabel: 'Go to Discover',
                          onAction: () => context.go('/discover'),
                        )
                      : SingleChildScrollView(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text('Comparing ${compared.length} Jobs', style: Theme.of(context).textTheme.titleMedium),
                                  const Spacer(),
                                  TextButton(
                                    onPressed: () => ref.read(compareJobsProvider.notifier).clear(),
                                    child: const Text('Clear all'),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 8),
                              SingleChildScrollView(
                                scrollDirection: Axis.horizontal,
                                child: DataTable(
                                  columns: [
                                    const DataColumn(label: Text('Term')),
                                    ...compared.map((j) => DataColumn(
                                          label: SizedBox(
                                            width: 140,
                                            child: Text(j.localizedTitle(locale), overflow: TextOverflow.ellipsis),
                                          ),
                                        )),
                                  ],
                                  rows: [
                                    DataRow(cells: [
                                      const DataCell(Text('Employer')),
                                      ...compared.map((j) => DataCell(Text('${j.hiringOrgName}${j.isVerified ? ' ✓' : ''}'))),
                                    ]),
                                    DataRow(cells: [
                                      const DataCell(Text('Fixed Pay')),
                                      ...compared.map((j) => DataCell(Text(
                                            AppStrings.formatPayRange(j.fixedPayMinMinor, j.fixedPayMaxMinor, j.payPeriod),
                                          ))),
                                    ]),
                                    DataRow(cells: [
                                      const DataCell(Text('Shift')),
                                      ...compared.map((j) => DataCell(Text(j.shiftType ?? '—'))),
                                    ]),
                                    DataRow(cells: [
                                      const DataCell(Text('Work Mode')),
                                      ...compared.map((j) => DataCell(Text(j.workMode ?? '—'))),
                                    ]),
                                    DataRow(cells: [
                                      const DataCell(Text('Resume')),
                                      ...compared.map((j) => DataCell(Text(j.isResumeRequired ? 'Required' : 'Optional'))),
                                    ]),
                                    DataRow(cells: [
                                      const DataCell(Text('Commute')),
                                      ...compared.map((j) => DataCell(Text(
                                            j.distanceKm != null ? '~${j.distanceKm!.toStringAsFixed(1)} km' : '—',
                                          ))),
                                    ]),
                                  ],
                                ),
                              ),
                            ],
                          ),
                        ),

                  // Tab 3: Job Alerts
                  !session.isAuthenticated
                      ? AccessibleStateView(
                          icon: Icons.notifications_active_outlined,
                          title: 'Sign in for Job Alerts',
                          message: 'Receive updates when matching verified jobs are posted.',
                          actionLabel: strings.t('sign_in'),
                          onAction: () => context.push('/login?redirect=/saved'),
                        )
                      : ref.watch(jobAlertsProvider).when(
                            loading: () => const AccessibleStateView(
                              icon: Icons.notifications_outlined,
                              title: 'Loading job alerts...',
                              message: '',
                              isLoading: true,
                            ),
                            error: (e, _) => AccessibleStateView(
                              icon: Icons.error_outline,
                              title: 'Could not load alerts',
                              message: e.toString(),
                            ),
                            data: (alerts) => ListView(
                              padding: const EdgeInsets.all(14),
                              children: [
                                FilledButton.icon(
                                  onPressed: isOnline ? _createAlertDialog : null,
                                  icon: const Icon(Icons.add_alert_outlined),
                                  label: const Text('Create Job Alert'),
                                ),
                                const SizedBox(height: 12),
                                if (alerts.isEmpty)
                                  const Text('No saved job alerts yet.')
                                else
                                  ...alerts.map((a) => Card(
                                        margin: const EdgeInsets.only(bottom: 8),
                                        child: ListTile(
                                          title: Text(a['name']?.toString() ?? 'Job Alert'),
                                          subtitle: Text('Frequency: ${a['frequency'] ?? 'DAILY'}'),
                                          trailing: IconButton(
                                            icon: const Icon(Icons.delete_outline),
                                            onPressed: !isOnline
                                                ? null
                                                : () async {
                                                    await ref.read(apiClientProvider).delete(
                                                          '/me/job-alerts/${a['id']}',
                                                          screen: 'job_alerts',
                                                        );
                                                    ref.invalidate(jobAlertsProvider);
                                                  },
                                          ),
                                        ),
                                      )),
                              ],
                            ),
                          ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}
