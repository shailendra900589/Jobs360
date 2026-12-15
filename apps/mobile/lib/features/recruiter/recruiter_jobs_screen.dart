import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import '../candidate/candidate_providers.dart';
import 'recruiter_providers.dart';

class RecruiterJobsScreen extends ConsumerStatefulWidget {
  const RecruiterJobsScreen({super.key});

  @override
  ConsumerState<RecruiterJobsScreen> createState() => _RecruiterJobsScreenState();
}

class _RecruiterJobsScreenState extends ConsumerState<RecruiterJobsScreen> {
  Future<void> _createDraftDialog(String orgId) async {
    final overview = await ref.read(recruiterOverviewProvider.future);
    final taxonomy = await ref.read(taxonomyRolesProvider.future);
    final branches = overview?.branches ?? const [];
    final roles = (taxonomy['roles'] as List<dynamic>? ?? const []).whereType<Map>().toList();

    if (!mounted) return;
    if (branches.isEmpty || roles.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('At least one branch and role are required to create a job draft.')),
      );
      return;
    }

    final titleCtrl = TextEditingController();
    final payMinCtrl = TextEditingController(text: '18000');
    final payMaxCtrl = TextEditingController(text: '24000');
    String selectedRoleId = roles.first['id'].toString();
    String selectedBranchId = branches.first['id'].toString();
    String shiftType = 'DAY';

    final created = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: const Text('Create Job Draft'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(
                  key: const Key('draft_job_title_field'),
                  controller: titleCtrl,
                  decoration: const InputDecoration(labelText: 'Job Title'),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: selectedRoleId,
                  decoration: const InputDecoration(labelText: 'Role'),
                  items: roles
                      .map((r) => DropdownMenuItem(value: r['id'].toString(), child: Text(r['label_en'].toString())))
                      .toList(),
                  onChanged: (v) => setModalState(() => selectedRoleId = v ?? selectedRoleId),
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: selectedBranchId,
                  decoration: const InputDecoration(labelText: 'Branch'),
                  items: branches
                      .map((b) => DropdownMenuItem(value: b['id'].toString(), child: Text(b['label'].toString())))
                      .toList(),
                  onChanged: (v) => setModalState(() => selectedBranchId = v ?? selectedBranchId),
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: payMinCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'Min INR/mo'),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: payMaxCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(labelText: 'Max INR/mo'),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: shiftType,
                  decoration: const InputDecoration(labelText: 'Shift'),
                  items: const [
                    DropdownMenuItem(value: 'DAY', child: Text('DAY')),
                    DropdownMenuItem(value: 'NIGHT', child: Text('NIGHT')),
                    DropdownMenuItem(value: 'ROTATIONAL', child: Text('ROTATIONAL')),
                  ],
                  onChanged: (v) => setModalState(() => shiftType = v ?? 'DAY'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                final minInr = int.tryParse(payMinCtrl.text.trim()) ?? 18000;
                final maxInr = int.tryParse(payMaxCtrl.text.trim()) ?? 24000;
                await ref.read(apiClientProvider).post(
                  '/organizations/$orgId/jobs',
                  data: {
                    'role_id': selectedRoleId,
                    'title': titleCtrl.text.trim().isEmpty ? 'Branch Hiring Role' : titleCtrl.text.trim(),
                    'description': 'Verified role posted from KaamSetu recruiter mobile app.',
                    'work_mode': 'ONSITE',
                    'employment_type': 'FULL_TIME',
                    'fixed_pay_min_minor': minInr * 100,
                    'fixed_pay_max_minor': maxInr * 100,
                    'pay_period': 'MONTHLY',
                    'pay_basis': 'TAKE_HOME_ESTIMATE',
                    'shift_type': shiftType,
                    'shift_details': '9:30 AM – 6:30 PM',
                    'weekly_offs': '1 day (Sunday)',
                    'apply_mode': 'PROFILE_ONLY',
                    'openings': 2,
                    'sites': [
                      {'branch_id': selectedBranchId, 'openings': 2}
                    ],
                  },
                  screen: 'recruiter_create_job',
                  scopedToOrg: true,
                  expectedOrgId: orgId,
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Create Draft'),
            ),
          ],
        ),
      ),
    );
    titleCtrl.dispose();
    payMinCtrl.dispose();
    payMaxCtrl.dispose();
    if (created == true) {
      ref.invalidate(recruiterJobsProvider);
      ref.invalidate(recruiterOverviewProvider);
    }
  }

  Future<void> _transitionJob(String orgId, String jobId, String toState) async {
    try {
      await ref.read(apiClientProvider).post(
        '/organizations/$orgId/jobs/$jobId/transition',
        data: {'to_state': toState},
        screen: 'recruiter_job_transition',
        scopedToOrg: true,
        expectedOrgId: orgId,
      );
      ref.invalidate(recruiterJobsProvider);
      ref.invalidate(recruiterOverviewProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Job transitioned to $toState.')));
      }
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${e.code}: ${e.message}')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final orgId = session.selectedOrgId;
    final isOnline = ref.watch(connectivityProvider);
    final strings = ref.watch(stringsProvider);

    if (orgId == null) return const SizedBox.shrink();

    return Scaffold(
      appBar: AppBar(
        title: Text(strings.t('tab_jobs')),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: () => ref.invalidate(recruiterJobsProvider)),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('recruiter_new_draft_fab'),
        onPressed: isOnline ? () => _createDraftDialog(orgId) : null,
        icon: const Icon(Icons.add),
        label: const Text('New Draft'),
      ),
      body: Column(
        children: [
          if (!isOnline) OfflineBanner(strings: strings),
          Expanded(
            child: ref.watch(recruiterJobsProvider).when(
                  loading: () => const Center(child: CircularProgressIndicator()),
                  error: (e, _) => AccessibleStateView(
                    icon: Icons.error_outline,
                    title: 'Failed to load jobs',
                    message: e.toString(),
                    actionLabel: strings.t('retry'),
                    onAction: () => ref.invalidate(recruiterJobsProvider),
                  ),
                  data: (jobs) {
                    if (jobs.isEmpty) {
                      return AccessibleStateView(
                        icon: Icons.work_outline,
                        title: 'No jobs in this organization',
                        message: 'Create a job draft with clear fixed pay and shift terms.',
                        actionLabel: 'Create Draft',
                        onAction: isOnline ? () => _createDraftDialog(orgId) : null,
                      );
                    }
                    return RefreshIndicator(
                      onRefresh: () async => ref.invalidate(recruiterJobsProvider),
                      child: ListView.separated(
                        padding: const EdgeInsets.fromLTRB(14, 14, 14, 88),
                        itemCount: jobs.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 10),
                        itemBuilder: (_, i) {
                          final j = jobs[i];
                          final status = j['status']?.toString() ?? 'DRAFT';
                          return Card(
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Text(j['title']?.toString() ?? 'Untitled Job',
                                            style: Theme.of(context).textTheme.titleMedium),
                                      ),
                                      Chip(label: Text(status)),
                                    ],
                                  ),
                                  Text(
                                    AppStrings.formatPayRange(
                                      j['fixed_pay_min_minor'] as num?,
                                      j['fixed_pay_max_minor'] as num?,
                                      j['pay_period']?.toString(),
                                    ),
                                    style: Theme.of(context).textTheme.bodySmall,
                                  ),
                                  const SizedBox(height: 10),
                                  Wrap(
                                    spacing: 8,
                                    children: [
                                      if (status == 'DRAFT' || status == 'PAUSED')
                                        FilledButton(
                                          onPressed: isOnline ? () => _transitionJob(orgId, j['id'].toString(), 'PUBLISHED') : null,
                                          child: const Text('Publish'),
                                        ),
                                      if (status == 'PUBLISHED') ...[
                                        OutlinedButton(
                                          onPressed: isOnline ? () => _transitionJob(orgId, j['id'].toString(), 'PAUSED') : null,
                                          child: const Text('Pause'),
                                        ),
                                        OutlinedButton(
                                          onPressed: isOnline
                                              ? () async {
                                                  await ref.read(apiClientProvider).post(
                                                    '/organizations/$orgId/jobs/${j['id']}/reconfirm',
                                                    screen: 'recruiter_reconfirm',
                                                    scopedToOrg: true,
                                                    expectedOrgId: orgId,
                                                  );
                                                  ref.invalidate(recruiterJobsProvider);
                                                }
                                              : null,
                                          child: const Text('Reconfirm'),
                                        ),
                                      ],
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
          ),
        ],
      ),
    );
  }
}
