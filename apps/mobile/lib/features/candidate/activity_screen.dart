import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'candidate_providers.dart';

class ActivityScreen extends ConsumerStatefulWidget {
  const ActivityScreen({super.key, this.initialApplicationId, this.initialInterviewId});
  final String? initialApplicationId;
  final String? initialInterviewId;

  @override
  ConsumerState<ActivityScreen> createState() => _ActivityScreenState();
}

class _ActivityScreenState extends ConsumerState<ActivityScreen> {
  static const _timelineSteps = [
    'SUBMITTED',
    'UNDER_REVIEW',
    'SHORTLISTED',
    'INTERVIEW_SCHEDULED',
    'OFFERED',
    'HIRED',
  ];

  void _refreshAll() {
    ref.invalidate(candidateApplicationsProvider);
    ref.invalidate(candidateOffersProvider);
    ref.invalidate(candidateJoiningCasesProvider);
    ref.invalidate(candidateHomeProvider);
  }

  Future<void> _showWalkinPass(String interviewId) async {
    try {
      final pass = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/interviews/$interviewId/walkin-pass',
            screen: 'walkin_pass',
          );
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Walk-in Check-In Pass'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text('Show this HMAC-signed pass at the branch reception desk:'),
              const SizedBox(height: 12),
              SelectableText(
                pass['checkin_code']?.toString() ?? pass['code']?.toString() ?? 'KS-PASS',
                style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                      fontFeatures: const [FontFeature.tabularFigures()],
                    ),
              ),
              const SizedBox(height: 8),
              Text('Expires: ${AppStrings.formatDateTimeShort(pass['expires_at']?.toString())}'),
              if (pass['venue_summary'] != null) Text('Venue: ${pass['venue_summary']}'),
            ],
          ),
          actions: [
            FilledButton(onPressed: () => Navigator.pop(ctx), child: const Text('Done')),
          ],
        ),
      );
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _respondOffer(String offerId, String decision) async {
    if (!ref.read(connectivityProvider)) return;
    final api = ref.read(apiClientProvider);
    try {
      await api.post(
        '/offers/$offerId/respond',
        data: {'decision': decision},
        idempotencyKey: api.newIdempotencyKey('offer_$offerId'),
        screen: 'offer_respond',
      );
      _refreshAll();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Offer $decision confirmed by server.')),
        );
      }
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _confirmJoining(String caseId, String plannedDate) async {
    if (!ref.read(connectivityProvider)) return;
    final api = ref.read(apiClientProvider);
    final isoDate = plannedDate.length >= 10 ? plannedDate.substring(0, 10) : DateTime.now().toIso8601String().substring(0, 10);
    try {
      await api.post(
        '/me/joining-cases/$caseId/confirm',
        data: {'actual_start_date': isoDate},
        idempotencyKey: api.newIdempotencyKey('join_$caseId'),
        screen: 'joining_confirm',
      );
      _refreshAll();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Joining confirmation recorded by server.')),
        );
      }
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _respondRetentionCheckin(String checkinId, String status) async {
    if (!ref.read(connectivityProvider)) return;
    try {
      await ref.read(apiClientProvider).post(
        '/me/retention-checkins/$checkinId/respond',
        data: {'status': status, 'notes': 'Reported via KaamSetu mobile app'},
        screen: 'retention_checkin',
      );
      _refreshAll();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Check-in recorded: $status')),
        );
      }
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _withdrawApplication(String appId) async {
    if (!ref.read(connectivityProvider)) return;
    await ref.read(apiClientProvider).post(
      '/me/applications/$appId/withdraw',
      data: {'reason_code': 'CANDIDATE_WITHDREW'},
      screen: 'app_withdraw',
    );
    _refreshAll();
  }

  Future<void> _bookOpenSlotDialog(String applicationId, String jobId) async {
    try {
      final detail = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/mobile/jobs/$jobId/detail',
            screen: 'interview_slots',
          );
      final slots = (detail['upcoming_interview_slots'] as List<dynamic>? ?? const []).whereType<Map>().toList();
      if (!mounted) return;
      if (slots.isEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('No open interview slots available for this job yet.')),
        );
        return;
      }
      final chosenSlotId = await showModalBottomSheet<String>(
        context: context,
        builder: (ctx) => ListView(
          padding: const EdgeInsets.all(16),
          shrinkWrap: true,
          children: [
            Text('Select Interview Slot', style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 10),
            ...slots.map((s) => ListTile(
                  title: Text('${AppStrings.formatDateTimeShort(s['start_at']?.toString())} (${s['mode']})'),
                  subtitle: Text('${s['venue_summary'] ?? ''} • Booked ${s['booked_count']}/${s['capacity']}'),
                  trailing: const Icon(Icons.chevron_right),
                  onTap: () => Navigator.pop(ctx, s['id'].toString()),
                )),
          ],
        ),
      );
      if (chosenSlotId != null) {
        await ref.read(apiClientProvider).post(
          '/interview-slots/$chosenSlotId/book',
          data: {'application_id': applicationId},
          screen: 'interview_book',
        );
        _refreshAll();
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Interview slot booked & confirmed by server!')),
          );
        }
      }
    } on ApiException catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final isOnline = ref.watch(connectivityProvider);
    final strings = ref.watch(stringsProvider);

    if (!session.isAuthenticated) {
      return Scaffold(
        appBar: AppBar(title: Text(strings.t('tab_activity'))),
        body: AccessibleStateView(
          icon: Icons.assignment_outlined,
          title: 'Track applications, interviews, offers & joining',
          message: 'Sign in to see real-time application status, Walk-in passes, offers, and Day 7/30 check-ins.',
          actionLabel: strings.t('sign_in'),
          onAction: () => context.push('/login?redirect=/activity'),
        ),
      );
    }

    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: Text(strings.t('tab_activity')),
          actions: [
            IconButton(tooltip: strings.t('refresh'), icon: const Icon(Icons.refresh), onPressed: _refreshAll),
          ],
          bottom: const TabBar(
            tabs: [
              Tab(text: 'Applications'),
              Tab(text: 'Offers'),
              Tab(text: 'Joining & Check-in'),
            ],
          ),
        ),
        body: Column(
          children: [
            if (!isOnline) OfflineBanner(strings: strings),
            Expanded(
              child: TabBarView(
                children: [
                  // Tab 1: Applications + Interviews + Walk-in Pass
                  ref.watch(candidateApplicationsProvider).when(
                        loading: () => const AccessibleStateView(
                          icon: Icons.assignment,
                          title: 'Loading applications...',
                          message: '',
                          isLoading: true,
                        ),
                        error: (e, _) => AccessibleStateView(
                          icon: Icons.error_outline,
                          title: 'Failed to load applications',
                          message: e.toString(),
                          actionLabel: strings.t('retry'),
                          onAction: _refreshAll,
                        ),
                        data: (apps) {
                          if (apps.isEmpty) {
                            return AccessibleStateView(
                              icon: Icons.work_history_outlined,
                              title: 'No applications yet',
                              message: 'Apply to verified jobs from Discover to track progress here.',
                              actionLabel: 'Browse Jobs',
                              onAction: () => context.go('/discover'),
                            );
                          }
                          return RefreshIndicator(
                            onRefresh: () async => _refreshAll(),
                            child: ListView.separated(
                              padding: const EdgeInsets.all(14),
                              itemCount: apps.length,
                              separatorBuilder: (_, _) => const SizedBox(height: 10),
                              itemBuilder: (_, i) {
                                final a = apps[i];
                                final status = a['status']?.toString() ?? 'SUBMITTED';
                                final interviewId = a['interview_id']?.toString() ?? a['latest_interview_id']?.toString();
                                final highlight = widget.initialApplicationId == a['id']?.toString();
                                return Card(
                                  shape: highlight
                                      ? RoundedRectangleBorder(
                                          borderRadius: BorderRadius.circular(14),
                                          side: BorderSide(color: Theme.of(context).colorScheme.primary, width: 2),
                                        )
                                      : null,
                                  child: Padding(
                                    padding: const EdgeInsets.all(14),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text(a['job_title']?.toString() ?? a['title']?.toString() ?? 'Application',
                                            style: Theme.of(context).textTheme.titleMedium),
                                        Text(a['org_name']?.toString() ?? a['hiring_org_name']?.toString() ?? '',
                                            style: Theme.of(context).textTheme.bodySmall),
                                        const SizedBox(height: 10),
                                        StatusTimeline(steps: _timelineSteps, currentStep: status),
                                        const SizedBox(height: 10),
                                        Wrap(
                                          spacing: 8,
                                          runSpacing: 8,
                                          children: [
                                            OutlinedButton(
                                              onPressed: () => context.push('/jobs/${a['job_id']}'),
                                              child: const Text('Job Terms'),
                                            ),
                                            if (status != 'WITHDRAWN' && status != 'REJECTED' && status != 'HIRED')
                                              OutlinedButton(
                                                onPressed: isOnline
                                                    ? () => _bookOpenSlotDialog(a['id'].toString(), a['job_id'].toString())
                                                    : null,
                                                child: const Text('Book Interview'),
                                              ),
                                            if (interviewId != null)
                                              FilledButton.tonalIcon(
                                                onPressed: isOnline ? () => _showWalkinPass(interviewId) : null,
                                                icon: const Icon(Icons.qr_code_2_rounded, size: 18),
                                                label: const Text('Walk-in Pass'),
                                              ),
                                            if (!['WITHDRAWN', 'REJECTED', 'HIRED'].contains(status))
                                              TextButton(
                                                onPressed: isOnline ? () => _withdrawApplication(a['id'].toString()) : null,
                                                child: const Text('Withdraw'),
                                              ),
                                          ],
                                        ),
                                      ],
                                    ),
                                  ),
                                );
                              },
                            ),
                          );
                        },
                      ),

                  // Tab 2: Offers
                  ref.watch(candidateOffersProvider).when(
                        loading: () => const AccessibleStateView(
                          icon: Icons.description_outlined,
                          title: 'Loading offers...',
                          message: '',
                          isLoading: true,
                        ),
                        error: (e, _) => AccessibleStateView(
                          icon: Icons.error_outline,
                          title: 'Could not load offers',
                          message: e.toString(),
                        ),
                        data: (offers) {
                          if (offers.isEmpty) {
                            return const AccessibleStateView(
                              icon: Icons.description_outlined,
                              title: 'No offers yet',
                              message: 'Formal offers sent by verified employers will appear here.',
                            );
                          }
                          return ListView.separated(
                            padding: const EdgeInsets.all(14),
                            itemCount: offers.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 10),
                            itemBuilder: (_, i) {
                              final o = offers[i];
                              final status = o['status']?.toString() ?? '';
                              final comp = o['compensation_json'] is Map ? o['compensation_json'] as Map : {};
                              return Card(
                                child: Padding(
                                  padding: const EdgeInsets.all(14),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(o['job_title']?.toString() ?? 'Job Offer',
                                          style: Theme.of(context).textTheme.titleMedium),
                                      Text('${o['org_name'] ?? ''} • Status: $status'),
                                      if (comp['fixed_monthly_inr'] != null)
                                        Text('Fixed Monthly: ₹${comp['fixed_monthly_inr']}'),
                                      Text('Start Date: ${AppStrings.formatDateShort(o['effective_start_date']?.toString())}'),
                                      if (status == 'SENT') ...[
                                        const SizedBox(height: 10),
                                        Wrap(
                                          spacing: 8,
                                          children: [
                                            FilledButton(
                                              key: Key('accept_offer_${o['id']}'),
                                              onPressed: isOnline ? () => _respondOffer(o['id'].toString(), 'ACCEPTED') : null,
                                              child: Text(isOnline ? 'Accept Offer' : strings.t('offline_submit_disabled')),
                                            ),
                                            OutlinedButton(
                                              onPressed: isOnline ? () => _respondOffer(o['id'].toString(), 'DECLINED') : null,
                                              child: const Text('Decline'),
                                            ),
                                          ],
                                        ),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            },
                          );
                        },
                      ),

                  // Tab 3: Verified Joining & Day 7 / Day 30 Retention Check-ins
                  ref.watch(candidateJoiningCasesProvider).when(
                        loading: () => const AccessibleStateView(
                          icon: Icons.verified_user_outlined,
                          title: 'Loading joining plan...',
                          message: '',
                          isLoading: true,
                        ),
                        error: (e, _) => AccessibleStateView(
                          icon: Icons.error_outline,
                          title: 'Could not load joining cases',
                          message: e.toString(),
                        ),
                        data: (cases) {
                          if (cases.isEmpty) {
                            return const AccessibleStateView(
                              icon: Icons.verified_user_outlined,
                              title: 'No joining plan yet',
                              message: 'Once you accept an offer, your Verified Joining plan and Day 7 / Day 30 check-ins appear here.',
                            );
                          }
                          return ListView.separated(
                            padding: const EdgeInsets.all(14),
                            itemCount: cases.length,
                            separatorBuilder: (_, _) => const SizedBox(height: 10),
                            itemBuilder: (_, i) {
                              final c = cases[i];
                              final lifecycle = c['lifecycle_state']?.toString() ?? 'PLANNED';
                              final confLevel = c['confirmation_level']?.toString() ?? 'UNCONFIRMED';
                              final checkins = (c['retention_checkins'] as List<dynamic>? ?? const []).whereType<Map>().toList();
                              final canConfirm = c['candidate_claim_at'] == null &&
                                  !['JOINED', 'DID_NOT_START', 'WITHDRAWN', 'CANCELLED'].contains(lifecycle);

                              return Card(
                                child: Padding(
                                  padding: const EdgeInsets.all(14),
                                  child: Column(
                                    crossAxisAlignment: CrossAxisAlignment.start,
                                    children: [
                                      Text(c['job_title']?.toString() ?? 'Joining Plan',
                                          style: Theme.of(context).textTheme.titleMedium),
                                      Text('${c['org_name'] ?? ''} • $lifecycle ($confLevel)'),
                                      Text('Planned Start: ${AppStrings.formatDateShort(c['planned_start_date']?.toString())}'),
                                      if (c['reporting_instructions']?.toString().isNotEmpty ?? false)
                                        Text('Reporting: ${c['reporting_instructions']}'),
                                      const SizedBox(height: 10),
                                      if (canConfirm)
                                        Wrap(
                                          spacing: 8,
                                          children: [
                                            FilledButton.icon(
                                              key: Key('confirm_joining_${c['id']}'),
                                              onPressed: isOnline
                                                  ? () => _confirmJoining(
                                                        c['id'].toString(),
                                                        c['planned_start_date']?.toString() ?? '',
                                                      )
                                                  : null,
                                              icon: const Icon(Icons.check_circle_outline, size: 18),
                                              label: Text(isOnline ? 'Confirm I Joined' : strings.t('offline_submit_disabled')),
                                            ),
                                            OutlinedButton(
                                              onPressed: isOnline
                                                  ? () async {
                                                      await ref.read(apiClientProvider).post(
                                                        '/me/joining-cases/${c['id']}/report-did-not-start',
                                                        data: {'reason': 'Reported via mobile app'},
                                                        screen: 'joining_dns',
                                                      );
                                                      _refreshAll();
                                                    }
                                                  : null,
                                              child: const Text('Did Not Start'),
                                            ),
                                          ],
                                        ),
                                      if (checkins.isNotEmpty) ...[
                                        const Divider(height: 18),
                                        Text('Retention Check-ins', style: Theme.of(context).textTheme.titleSmall),
                                        ...checkins.map((rc) => ListTile(
                                              contentPadding: EdgeInsets.zero,
                                              title: Text('Day ${rc['milestone_day']} Check-in (${rc['status']})'),
                                              subtitle: Text('Due: ${AppStrings.formatDateShort(rc['scheduled_for']?.toString())}'),
                                              trailing: rc['candidate_status'] == null
                                                  ? Wrap(
                                                      spacing: 4,
                                                      children: [
                                                        FilledButton.tonal(
                                                          onPressed: isOnline
                                                              ? () => _respondRetentionCheckin(rc['id'].toString(), 'ACTIVE')
                                                              : null,
                                                          child: const Text('Working'),
                                                        ),
                                                        TextButton(
                                                          onPressed: isOnline
                                                              ? () => _respondRetentionCheckin(rc['id'].toString(), 'LEFT')
                                                              : null,
                                                          child: const Text('Left'),
                                                        ),
                                                      ],
                                                    )
                                                  : Chip(label: Text(rc['candidate_status'].toString())),
                                            )),
                                      ],
                                    ],
                                  ),
                                ),
                              );
                            },
                          );
                        },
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
