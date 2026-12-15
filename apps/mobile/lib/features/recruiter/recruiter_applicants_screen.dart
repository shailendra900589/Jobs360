import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'recruiter_providers.dart';

class RecruiterApplicantsScreen extends ConsumerStatefulWidget {
  const RecruiterApplicantsScreen({super.key});

  @override
  ConsumerState<RecruiterApplicantsScreen> createState() => _RecruiterApplicantsScreenState();
}

class _RecruiterApplicantsScreenState extends ConsumerState<RecruiterApplicantsScreen> {
  Future<void> _transitionApplicant(String orgId, String appId, String toState) async {
    try {
      await ref.read(apiClientProvider).post(
        '/organizations/$orgId/applications/$appId/transition',
        data: {'to_state': toState},
        screen: 'recruiter_stage_transition',
        scopedToOrg: true,
        expectedOrgId: orgId,
      );
      ref.invalidate(recruiterApplicantsProvider);
      ref.invalidate(recruiterOverviewProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('Moved applicant to $toState.')));
      }
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('${e.code}: ${e.message}')));
    }
  }

  Future<void> _sendOfferDialog(String orgId, String appId) async {
    final payCtrl = TextEditingController(text: '20000');
    final dateCtrl = TextEditingController(
      text: DateTime.now().add(const Duration(days: 5)).toIso8601String().substring(0, 10),
    );
    final sent = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Send Formal Offer'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: payCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Fixed Monthly INR')),
            const SizedBox(height: 10),
            TextField(controller: dateCtrl, decoration: const InputDecoration(labelText: 'Start Date (YYYY-MM-DD)')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              final api = ref.read(apiClientProvider);
              await api.post(
                '/organizations/$orgId/offers',
                data: {
                  'application_id': appId,
                  'compensation_json': {'fixed_monthly_inr': int.tryParse(payCtrl.text.trim()) ?? 20000},
                  'effective_start_date': dateCtrl.text.trim(),
                  'expires_at': DateTime.now().add(const Duration(days: 7)).toIso8601String(),
                  'send_immediately': true,
                },
                idempotencyKey: api.newIdempotencyKey('offer_send_$appId'),
                screen: 'recruiter_send_offer',
                scopedToOrg: true,
                expectedOrgId: orgId,
              );
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Send Offer'),
          ),
        ],
      ),
    );
    payCtrl.dispose();
    dateCtrl.dispose();
    if (sent == true) {
      ref.invalidate(recruiterApplicantsProvider);
      ref.invalidate(recruiterJoiningQueueProvider);
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Offer sent to candidate.')));
    }
  }

  Future<void> _addPrivateNoteDialog(String orgId, String appId) async {
    final ctrl = TextEditingController();
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Private Recruiter Note'),
        content: TextField(
          controller: ctrl,
          maxLines: 3,
          decoration: const InputDecoration(hintText: 'Internal hiring note (never visible to candidates)'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              await ref.read(apiClientProvider).post(
                '/organizations/$orgId/applications/$appId/notes',
                data: {'body': ctrl.text.trim(), 'visibility': 'ORG_INTERNAL'},
                screen: 'recruiter_note',
                scopedToOrg: true,
                expectedOrgId: orgId,
              );
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Save Note'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (saved == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Private note saved.')));
    }
  }

  Future<void> _messageCandidateDialog(String appId) async {
    final msgCtrl = TextEditingController();
    final sent = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Message Candidate'),
        content: TextField(controller: msgCtrl, maxLines: 3, decoration: const InputDecoration(hintText: 'Write message...')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              final api = ref.read(apiClientProvider);
              final convo = await api.post<Map<String, dynamic>>(
                '/conversations',
                data: {'application_id': appId},
                screen: 'recruiter_message',
              );
              final cid = convo['id']?.toString();
              if (cid != null && msgCtrl.text.trim().isNotEmpty) {
                final key = api.newIdempotencyKey('rmsg');
                await api.post(
                  '/conversations/$cid/messages',
                  data: {'body': msgCtrl.text.trim(), 'client_message_id': key},
                  idempotencyKey: key,
                  screen: 'recruiter_message',
                );
              }
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Send'),
          ),
        ],
      ),
    );
    msgCtrl.dispose();
    if (sent == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Message sent to candidate.')));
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
        title: Text(strings.t('tab_applicants')),
        actions: [
          IconButton(icon: const Icon(Icons.refresh), onPressed: () => ref.invalidate(recruiterApplicantsProvider)),
        ],
      ),
      body: Column(
        children: [
          if (!isOnline) OfflineBanner(strings: strings),
          Expanded(
            child: ref.watch(recruiterApplicantsProvider).when(
                  loading: () => const Center(child: CircularProgressIndicator()),
                  error: (e, _) => AccessibleStateView(
                    icon: Icons.error_outline,
                    title: 'Failed to load applicants',
                    message: e.toString(),
                    actionLabel: strings.t('retry'),
                    onAction: () => ref.invalidate(recruiterApplicantsProvider),
                  ),
                  data: (apps) {
                    if (apps.isEmpty) {
                      return const AccessibleStateView(
                        icon: Icons.people_outline,
                        title: 'No applicants in your scope yet',
                        message: 'Applications for your assigned jobs will appear here.',
                      );
                    }
                    return RefreshIndicator(
                      onRefresh: () async => ref.invalidate(recruiterApplicantsProvider),
                      child: ListView.separated(
                        padding: const EdgeInsets.all(14),
                        itemCount: apps.length,
                        separatorBuilder: (_, _) => const SizedBox(height: 10),
                        itemBuilder: (_, i) {
                          final a = apps[i];
                          final status = a['status']?.toString() ?? 'SUBMITTED';
                          final appId = a['id'].toString();
                          return Card(
                            child: Padding(
                              padding: const EdgeInsets.all(14),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Expanded(
                                        child: Text(a['candidate_name']?.toString() ?? 'Candidate',
                                            style: Theme.of(context).textTheme.titleMedium),
                                      ),
                                      Chip(label: Text(status)),
                                    ],
                                  ),
                                  Text('${a['job_title'] ?? ''} • Applied ${AppStrings.formatDateShort(a['submitted_at']?.toString())}',
                                      style: Theme.of(context).textTheme.bodySmall),
                                  const SizedBox(height: 10),
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 6,
                                    children: [
                                      if (status == 'SUBMITTED' || status == 'UNDER_REVIEW')
                                        FilledButton.tonal(
                                          onPressed: isOnline ? () => _transitionApplicant(orgId, appId, 'SHORTLISTED') : null,
                                          child: const Text('Shortlist'),
                                        ),
                                      if (['SHORTLISTED', 'INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].contains(status))
                                        FilledButton(
                                          onPressed: isOnline ? () => _sendOfferDialog(orgId, appId) : null,
                                          child: const Text('Send Offer'),
                                        ),
                                      OutlinedButton(
                                        onPressed: isOnline ? () => _messageCandidateDialog(appId) : null,
                                        child: const Text('Message'),
                                      ),
                                      OutlinedButton(
                                        onPressed: isOnline ? () => _addPrivateNoteDialog(orgId, appId) : null,
                                        child: const Text('Private Note'),
                                      ),
                                      if (!['REJECTED', 'WITHDRAWN', 'HIRED'].contains(status))
                                        TextButton(
                                          onPressed: isOnline ? () => _transitionApplicant(orgId, appId, 'REJECTED') : null,
                                          child: const Text('Reject'),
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
          ),
        ],
      ),
    );
  }
}
