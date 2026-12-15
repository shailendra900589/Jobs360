import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'recruiter_providers.dart';

class RecruiterInterviewsScreen extends ConsumerStatefulWidget {
  const RecruiterInterviewsScreen({super.key});

  @override
  ConsumerState<RecruiterInterviewsScreen> createState() => _RecruiterInterviewsScreenState();
}

class _RecruiterInterviewsScreenState extends ConsumerState<RecruiterInterviewsScreen> {
  Future<void> _createSlotDialog(String orgId) async {
    final jobs = await ref.read(recruiterJobsProvider.future);
    if (!mounted) return;
    if (jobs.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Create a job first.')));
      return;
    }

    String selectedJobId = jobs.first['id'].toString();
    final capCtrl = TextEditingController(text: '3');
    final venueCtrl = TextEditingController(text: 'Branch Interview Desk');

    final created = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setModalState) => AlertDialog(
          title: const Text('Create Interview Slot'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                initialValue: selectedJobId,
                decoration: const InputDecoration(labelText: 'Job'),
                items: jobs
                    .map((j) => DropdownMenuItem(value: j['id'].toString(), child: Text(j['title'].toString())))
                    .toList(),
                onChanged: (v) => setModalState(() => selectedJobId = v ?? selectedJobId),
              ),
              const SizedBox(height: 10),
              TextField(controller: capCtrl, keyboardType: TextInputType.number, decoration: const InputDecoration(labelText: 'Capacity')),
              const SizedBox(height: 10),
              TextField(controller: venueCtrl, decoration: const InputDecoration(labelText: 'Venue Summary')),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                final start = DateTime.now().add(const Duration(days: 1));
                final end = start.add(const Duration(hours: 1));
                await ref.read(apiClientProvider).post(
                  '/organizations/$orgId/interview-slots',
                  data: {
                    'job_id': selectedJobId,
                    'start_at': start.toUtc().toIso8601String(),
                    'end_at': end.toUtc().toIso8601String(),
                    'capacity': int.tryParse(capCtrl.text.trim()) ?? 3,
                    'mode': 'IN_PERSON',
                    'venue_summary': venueCtrl.text.trim(),
                  },
                  screen: 'recruiter_create_slot',
                  scopedToOrg: true,
                  expectedOrgId: orgId,
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Create Slot'),
            ),
          ],
        ),
      ),
    );
    capCtrl.dispose();
    venueCtrl.dispose();
    if (created == true) {
      ref.invalidate(recruiterSlotsProvider);
      ref.invalidate(recruiterOverviewProvider);
    }
  }

  Future<void> _confirmEmployerJoining(String orgId, String caseId, String plannedDate) async {
    final api = ref.read(apiClientProvider);
    final iso = plannedDate.length >= 10 ? plannedDate.substring(0, 10) : DateTime.now().toIso8601String().substring(0, 10);
    try {
      await api.post(
        '/organizations/$orgId/joining-cases/$caseId/confirm',
        data: {'actual_start_date': iso},
        idempotencyKey: api.newIdempotencyKey('emp_join_$caseId'),
        screen: 'recruiter_confirm_joining',
        scopedToOrg: true,
        expectedOrgId: orgId,
      );
      ref.invalidate(recruiterJoiningQueueProvider);
      ref.invalidate(recruiterOverviewProvider);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Employer-side joining confirmation recorded.')),
        );
      }
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final orgId = session.selectedOrgId;
    final isOnline = ref.watch(connectivityProvider);
    final strings = ref.watch(stringsProvider);

    if (orgId == null) return const SizedBox.shrink();

    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(strings.t('tab_interviews')),
          actions: [
            IconButton(
              icon: const Icon(Icons.refresh),
              onPressed: () {
                ref.invalidate(recruiterSlotsProvider);
                ref.invalidate(recruiterJoiningQueueProvider);
              },
            ),
          ],
          bottom: const TabBar(
            tabs: [
              Tab(text: 'Interview Slots'),
              Tab(text: 'Joining Queue'),
            ],
          ),
        ),
        floatingActionButton: FloatingActionButton.extended(
          onPressed: isOnline ? () => _createSlotDialog(orgId) : null,
          icon: const Icon(Icons.add_alarm_rounded),
          label: const Text('Add Slot'),
        ),
        body: Column(
          children: [
            if (!isOnline) OfflineBanner(strings: strings),
            Expanded(
              child: TabBarView(
                children: [
                  // Tab 1: Interview Slots
                  ref.watch(recruiterSlotsProvider).when(
                        loading: () => const Center(child: CircularProgressIndicator()),
                        error: (e, _) => AccessibleStateView(icon: Icons.error_outline, title: 'Error', message: e.toString()),
                        data: (slots) => slots.isEmpty
                            ? const AccessibleStateView(
                                icon: Icons.event_available_outlined,
                                title: 'No interview slots yet',
                                message: 'Tap "Add Slot" to open capacity-controlled walk-in or in-person slots.',
                              )
                            : ListView.separated(
                                padding: const EdgeInsets.fromLTRB(14, 14, 14, 88),
                                itemCount: slots.length,
                                separatorBuilder: (_, _) => const SizedBox(height: 8),
                                itemBuilder: (_, i) {
                                  final s = slots[i];
                                  return Card(
                                    child: ListTile(
                                      leading: const Icon(Icons.event_note_outlined),
                                      title: Text('${s['job_title'] ?? 'Interview Slot'} (${s['mode'] ?? 'IN_PERSON'})'),
                                      subtitle: Text(
                                        '${AppStrings.formatDateTimeShort(s['start_at']?.toString())} • ${s['venue_summary'] ?? ''} • Booked ${s['booked_count'] ?? 0}/${s['capacity'] ?? 1}',
                                      ),
                                    ),
                                  );
                                },
                              ),
                      ),

                  // Tab 2: Recruiter Joining Queue (V2.1)
                  ref.watch(recruiterJoiningQueueProvider).when(
                        loading: () => const Center(child: CircularProgressIndicator()),
                        error: (e, _) => AccessibleStateView(icon: Icons.error_outline, title: 'Error', message: e.toString()),
                        data: (cases) => cases.isEmpty
                            ? const AccessibleStateView(
                                icon: Icons.verified_user_outlined,
                                title: 'No joining cases yet',
                                message: 'Accepted offers automatically create joining cases here.',
                              )
                            : ListView.separated(
                                padding: const EdgeInsets.fromLTRB(14, 14, 14, 88),
                                itemCount: cases.length,
                                separatorBuilder: (_, _) => const SizedBox(height: 10),
                                itemBuilder: (_, i) {
                                  final c = cases[i];
                                  final lifecycle = c['lifecycle_state']?.toString() ?? 'PLANNED';
                                  final conf = c['confirmation_level']?.toString() ?? 'UNCONFIRMED';
                                  final canConfirm = c['employer_claim_at'] == null &&
                                      !['JOINED', 'DID_NOT_START', 'WITHDRAWN', 'CANCELLED'].contains(lifecycle);

                                  return Card(
                                    child: Padding(
                                      padding: const EdgeInsets.all(14),
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Row(
                                            children: [
                                              Expanded(
                                                child: Text(c['candidate_name']?.toString() ?? 'Candidate',
                                                    style: Theme.of(context).textTheme.titleMedium),
                                              ),
                                              Chip(label: Text(conf)),
                                            ],
                                          ),
                                          Text('${c['job_title'] ?? ''} • $lifecycle'),
                                          Text('Planned Start: ${AppStrings.formatDateShort(c['planned_start_date']?.toString())}'),
                                          if (canConfirm) ...[
                                            const SizedBox(height: 8),
                                            FilledButton.icon(
                                              onPressed: isOnline
                                                  ? () => _confirmEmployerJoining(
                                                        orgId,
                                                        c['id'].toString(),
                                                        c['planned_start_date']?.toString() ?? '',
                                                      )
                                                  : null,
                                              icon: const Icon(Icons.verified_outlined, size: 18),
                                              label: const Text('Confirm Employer Joining'),
                                            ),
                                          ],
                                        ],
                                      ),
                                    ),
                                  );
                                },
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
