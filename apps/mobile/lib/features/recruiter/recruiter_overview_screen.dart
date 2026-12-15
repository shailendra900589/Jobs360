import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/models/models.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'recruiter_providers.dart';

class RecruiterOverviewScreen extends ConsumerWidget {
  const RecruiterOverviewScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final session = ref.watch(sessionProvider);
    final strings = ref.watch(stringsProvider);
    final isOnline = ref.watch(connectivityProvider);
    final orgs = session.bootstrap?.organizations ?? const <OrgMembershipSummary>[];
    final selectedOrg = session.selectedOrg;

    if (!session.canAccessRecruiter || selectedOrg == null) {
      return Scaffold(
        appBar: AppBar(title: Text(strings.t('recruiter_mode'))),
        body: AccessibleStateView(
          icon: Icons.lock_outline_rounded,
          title: 'Recruiter access unavailable',
          message: 'Your account does not have an active recruiter role granted by the server.',
          actionLabel: 'Back to Candidate Mode',
          onAction: () {
            ref.read(sessionProvider.notifier).switchMode(AppMode.candidate);
            context.go('/discover');
          },
        ),
      );
    }

    final overviewAsync = ref.watch(recruiterOverviewProvider);

    return Scaffold(
      appBar: AppBar(
        title: DropdownButtonHideUnderline(
          child: DropdownButton<String>(
            key: const Key('org_switcher_dropdown'),
            value: selectedOrg.orgId,
            isDense: true,
            items: orgs
                .map((o) => DropdownMenuItem(
                      value: o.orgId,
                      child: Text(o.displayName, overflow: TextOverflow.ellipsis),
                    ))
                .toList(),
            onChanged: (nextId) async {
              if (nextId != null && nextId != selectedOrg.orgId) {
                await ref.read(sessionProvider.notifier).switchOrganization(nextId);
                ref.invalidate(recruiterOverviewProvider);
                ref.invalidate(recruiterJobsProvider);
                ref.invalidate(recruiterApplicantsProvider);
                ref.invalidate(recruiterSlotsProvider);
                ref.invalidate(recruiterJoiningQueueProvider);
              }
            },
          ),
        ),
        actions: [
          IconButton(
            tooltip: strings.t('refresh'),
            icon: const Icon(Icons.refresh),
            onPressed: () => ref.invalidate(recruiterOverviewProvider),
          ),
        ],
      ),
      body: Column(
        children: [
          if (!isOnline) OfflineBanner(strings: strings),
          if (session.revocationNotice != null)
            Padding(
              padding: const EdgeInsets.all(12),
              child: HighlightNoticeCard(
                icon: Icons.security_rounded,
                title: 'Access Update',
                body: session.revocationNotice!,
              ),
            ),
          Expanded(
            child: overviewAsync.when(
              loading: () => const AccessibleStateView(
                icon: Icons.analytics_outlined,
                title: 'Loading recruiter overview...',
                message: 'Fetching branch targets & verified joining counts.',
                isLoading: true,
              ),
              error: (e, _) => AccessibleStateView(
                icon: Icons.error_outline,
                title: 'Could not load overview',
                message: e.toString(),
                actionLabel: strings.t('retry'),
                onAction: () => ref.invalidate(recruiterOverviewProvider),
              ),
              data: (data) {
                if (data == null) {
                  return const SizedBox.shrink();
                }
                final cs = Theme.of(context).colorScheme;
                return RefreshIndicator(
                  onRefresh: () async => ref.invalidate(recruiterOverviewProvider),
                  child: ListView(
                    padding: const EdgeInsets.all(14),
                    children: [
                      // Verification & scope badge
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          if (selectedOrg.isVerified)
                            VerifiedBadge(label: strings.t('verified_employer'))
                          else
                            Chip(label: Text('Status: ${selectedOrg.orgStatus}')),
                          Chip(label: Text('Roles: ${selectedOrg.roles.join(', ')}')),
                          if (selectedOrg.allowedBranchIds != null)
                            Chip(label: Text('Branch-Scoped (${selectedOrg.allowedBranchIds!.length})')),
                        ],
                      ),
                      const SizedBox(height: 12),

                      // Separate Approved Target / Pending Joining / Verified Joins KPI Grid
                      GridView.count(
                        crossAxisCount: 2,
                        shrinkWrap: true,
                        physics: const NeverScrollableScrollPhysics(),
                        mainAxisSpacing: 10,
                        crossAxisSpacing: 10,
                        childAspectRatio: 1.45,
                        children: [
                          RecruiterSummaryCard(
                            key: const Key('kpi_approved_target'),
                            label: strings.t('approved_target'),
                            value: '${data.approvedTarget}',
                            icon: Icons.flag_outlined,
                            subtitle: 'Campaign openings',
                          ),
                          RecruiterSummaryCard(
                            key: const Key('kpi_pending_joining'),
                            label: strings.t('pending_joining'),
                            value: '${data.pendingJoining}',
                            icon: Icons.hourglass_top_rounded,
                            accentColor: AppColors.amberText,
                            subtitle: 'Awaiting dual confirm',
                          ),
                          RecruiterSummaryCard(
                            key: const Key('kpi_verified_joins'),
                            label: strings.t('verified_joins'),
                            value: '${data.verifiedJoins}',
                            icon: Icons.verified_rounded,
                            accentColor: cs.primary,
                            subtitle: 'Dual-confirmed V2.1',
                          ),
                          RecruiterSummaryCard(
                            label: 'Active Jobs / Applicants',
                            value: '${data.activeJobs} / ${data.openApplicants}',
                            icon: Icons.work_outline_rounded,
                            subtitle: '${data.upcomingInterviews} upcoming interviews',
                          ),
                        ],
                      ),
                      const SizedBox(height: 16),

                      // Branch-wise Campaign Progress (V2.2 Control Tower)
                      Text('Branch-Wise Campaign Progress', style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 8),
                      if (data.branchCampaigns.isEmpty)
                        const Card(
                          child: Padding(
                            padding: EdgeInsets.all(14),
                            child: Text('No active branch campaign targets in your scope.'),
                          ),
                        )
                      else
                        ...data.branchCampaigns.map((bc) {
                          final target = (bc['approved_target'] as num?)?.toInt() ?? 0;
                          final verified = (bc['verified_joins'] as num?)?.toInt() ?? 0;
                          final pending = (bc['pending_joining'] as num?)?.toInt() ?? 0;
                          final progress = target > 0 ? (verified / target).clamp(0.0, 1.0) : 0.0;
                          return Card(
                            margin: const EdgeInsets.only(bottom: 8),
                            child: Padding(
                              padding: const EdgeInsets.all(12),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Text('${bc['branch_label']} — ${bc['role_label_en']}',
                                      style: Theme.of(context).textTheme.titleSmall),
                                  Text('${bc['campaign_name']} • Target Date: ${AppStrings.formatDateShort(bc['target_date']?.toString())}',
                                      style: Theme.of(context).textTheme.bodySmall),
                                  const SizedBox(height: 8),
                                  LinearProgressIndicator(value: progress),
                                  const SizedBox(height: 6),
                                  Text(
                                    'Target: $target  •  Pending: $pending  •  Verified: $verified  •  Remaining: ${bc['remaining_hires'] ?? 0}',
                                    style: Theme.of(context).textTheme.labelSmall?.copyWith(
                                          fontFeatures: const [FontFeature.tabularFigures()],
                                        ),
                                  ),
                                ],
                              ),
                            ),
                          );
                        }),
                      const SizedBox(height: 14),

                      // Overdue Recruiter Actions (SLA Queue)
                      Text('${strings.t('overdue_actions')} (${data.overdueActions.length})',
                          style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 8),
                      if (data.overdueActions.isEmpty)
                        const Card(
                          child: Padding(
                            padding: EdgeInsets.all(12),
                            child: Text('All SLA actions are on track.'),
                          ),
                        )
                      else
                        ...data.overdueActions.map((task) => Card(
                              margin: const EdgeInsets.only(bottom: 8),
                              child: ListTile(
                                leading: Icon(Icons.schedule_send_outlined, color: cs.error),
                                title: Text(task['title']?.toString() ?? task['task_type']?.toString() ?? 'Overdue Task'),
                                subtitle: Text('${task['branch_label'] ?? 'Org'} • Due ${AppStrings.formatDateTimeShort(task['due_at']?.toString())}'),
                                trailing: TextButton(
                                  onPressed: isOnline
                                      ? () async {
                                          await ref.read(apiClientProvider).post(
                                            '/organizations/${selectedOrg.orgId}/control-tower/campaigns/${task['campaign_id']}/action-queue/${task['id']}/resolve',
                                            data: {'reason': 'Resolved via mobile app'},
                                            screen: 'sla_resolve',
                                            scopedToOrg: true,
                                            expectedOrgId: selectedOrg.orgId,
                                          );
                                          ref.invalidate(recruiterOverviewProvider);
                                        }
                                      : null,
                                  child: const Text('Resolve'),
                                ),
                              ),
                            )),
                      const SizedBox(height: 14),

                      // Joining Disputes (shown only to authorized roles)
                      Text('${strings.t('joining_disputes')} (${data.joiningDisputes.length})',
                          style: Theme.of(context).textTheme.titleMedium),
                      const SizedBox(height: 8),
                      if (data.joiningDisputes.isEmpty)
                        const Card(
                          child: Padding(
                            padding: EdgeInsets.all(12),
                            child: Text('No open joining disputes in your scope.'),
                          ),
                        )
                      else
                        ...data.joiningDisputes.map((d) => Card(
                              margin: const EdgeInsets.only(bottom: 8),
                              child: ListTile(
                                leading: Icon(Icons.gavel_outlined, color: cs.error),
                                title: Text('${d['candidate_name'] ?? 'Candidate'} — ${d['job_title'] ?? ''}'),
                                subtitle: Text(
                                  'Candidate: ${AppStrings.formatDateShort(d['candidate_claimed_date']?.toString())} vs Employer: ${AppStrings.formatDateShort(d['employer_claimed_date']?.toString())}',
                                ),
                              ),
                            )),
                    ],
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
