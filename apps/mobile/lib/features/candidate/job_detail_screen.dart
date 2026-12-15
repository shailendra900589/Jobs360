import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/models/models.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'candidate_providers.dart';

class JobDetailScreen extends ConsumerStatefulWidget {
  const JobDetailScreen({super.key, required this.jobIdOrSlug});
  final String jobIdOrSlug;

  @override
  ConsumerState<JobDetailScreen> createState() => _JobDetailScreenState();
}

class _JobDetailScreenState extends ConsumerState<JobDetailScreen> {
  Map<String, dynamic>? _detail;
  bool _loading = true;
  String? _error;

  // Apply form state (preserved across 409 JOB_VERSION_CHANGED and offline drafts!)
  String? _selectedSiteId;
  String? _selectedResumeId;
  final Map<String, TextEditingController> _answerCtrls = {};
  bool _submitting = false;
  bool _termsChangedReviewRequired = false;
  String? _activeIdempotencyKey;
  String? _applyFeedback;

  @override
  void initState() {
    super.initState();
    _loadDetail();
  }

  @override
  void dispose() {
    for (final c in _answerCtrls.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _loadDetail({bool preserveForm = false}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final api = ref.read(apiClientProvider);
      final data = await api.get<Map<String, dynamic>>(
        '/mobile/jobs/${widget.jobIdOrSlug}/detail',
        screen: 'job_detail',
      );
      final map = Map<String, dynamic>.from(data);
      final jobId = (map['job'] as Map?)?['id']?.toString() ?? widget.jobIdOrSlug;
      final sites = (map['sites'] as List<dynamic>? ?? const []);
      final resumes = (map['candidate_resumes'] as List<dynamic>? ?? const []);
      final questions = (map['screening_questions'] as List<dynamic>? ?? const []);

      // Initialize text controllers for screening questions without clobbering existing answers!
      for (final q in questions.whereType<Map>()) {
        final qId = q['id'].toString();
        _answerCtrls.putIfAbsent(qId, () => TextEditingController());
      }

      if (!preserveForm) {
        if (sites.isNotEmpty && _selectedSiteId == null) {
          _selectedSiteId = (sites.first as Map)['site_id']?.toString();
        }
        if (resumes.isNotEmpty && _selectedResumeId == null) {
          _selectedResumeId = (resumes.first as Map)['id']?.toString();
        }
        // Restore any explicitly saved offline draft for this user & job
        final userId = ref.read(sessionProvider).bootstrap?.profile.userId;
        if (userId != null) {
          final draft = api.cacheStore.readApplicationDraft(userId, jobId);
          if (draft != null) {
            _selectedSiteId = draft['site_id']?.toString() ?? _selectedSiteId;
            _selectedResumeId = draft['resume_id']?.toString() ?? _selectedResumeId;
            final savedAnswers = draft['answers'] as Map<String, dynamic>? ?? {};
            for (final entry in savedAnswers.entries) {
              _answerCtrls.putIfAbsent(entry.key, () => TextEditingController()).text =
                  entry.value.toString();
            }
          }
        }
      }

      setState(() {
        _detail = map;
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _saveDraftLocally() async {
    final userId = ref.read(sessionProvider).bootstrap?.profile.userId;
    final jobId = (_detail?['job'] as Map?)?['id']?.toString();
    if (userId == null || jobId == null) return;
    await ref.read(apiClientProvider).cacheStore.writeApplicationDraft(userId, jobId, {
      'site_id': _selectedSiteId,
      'resume_id': _selectedResumeId,
      'answers': {for (final e in _answerCtrls.entries) e.key: e.value.text},
      'saved_at': DateTime.now().toIso8601String(),
    });
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Draft saved locally for this account.')),
      );
    }
  }

  Future<void> _submitApplication() async {
    final session = ref.read(sessionProvider);
    if (!session.isAuthenticated) {
      context.push('/login?redirect=/jobs/${widget.jobIdOrSlug}');
      return;
    }
    if (!ref.read(connectivityProvider)) return;

    final jobMap = Map<String, dynamic>.from(_detail!['job'] as Map);
    final jobId = jobMap['id'].toString();
    final versionId = jobMap['version_id']?.toString();
    final isResumeRequired = jobMap['apply_mode'] == 'RESUME_REQUIRED';

    if (isResumeRequired && (_selectedResumeId == null || _selectedResumeId!.isEmpty)) {
      setState(() => _applyFeedback = 'This job requires a resume. Please add one in Profile -> Resumes.');
      return;
    }

    setState(() {
      _submitting = true;
      _applyFeedback = null;
    });

    final api = ref.read(apiClientProvider);
    _activeIdempotencyKey ??= api.newIdempotencyKey('apply_$jobId');

    try {
      final answers = _answerCtrls.entries
          .where((e) => e.value.text.trim().isNotEmpty)
          .map((e) => {'question_id': e.key, 'answer': e.value.text.trim()})
          .toList();

      await api.post<Map<String, dynamic>>(
        '/jobs/$jobId/applications',
        data: {
          'job_version_id': versionId,
          if (_selectedSiteId != null) 'site_id': _selectedSiteId,
          if (_selectedResumeId != null) 'resume_id': _selectedResumeId,
          if (answers.isNotEmpty) 'answers': answers,
        },
        idempotencyKey: _activeIdempotencyKey,
        screen: 'job_apply',
      );

      final userId = session.bootstrap?.profile.userId;
      if (userId != null) {
        await api.cacheStore.clearApplicationDraft(userId, jobId);
      }
      _activeIdempotencyKey = null;
      _termsChangedReviewRequired = false;
      ref.invalidate(candidateApplicationsProvider);
      ref.invalidate(candidateHomeProvider);
      await _loadDetail();
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Application confirmed by server!')),
        );
      }
    } on ApiException catch (e) {
      if (e.code == 'JOB_VERSION_CHANGED') {
        // CRITICAL V3.0 REQUIREMENT: Preserve unfinished form input, refresh job terms,
        // and ask the candidate to review updated terms before submitting!
        _activeIdempotencyKey = null; // New version needs fresh submission key
        await _loadDetail(preserveForm: true);
        setState(() {
          _termsChangedReviewRequired = true;
          _applyFeedback = null;
        });
      } else {
        setState(() => _applyFeedback = '${e.code}: ${e.message}');
      }
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _respondToChangedTerms(String decision) async {
    final myApp = _detail?['my_application'] as Map?;
    final pending = _detail?['pending_terms_change'] as Map?;
    if (myApp == null || pending == null) return;
    await ref.read(apiClientProvider).post(
          '/me/applications/${myApp['id']}/terms-response',
          data: {
            'job_version_id': pending['current_version_id'],
            'decision': decision,
          },
          screen: 'terms_response',
        );
    await _loadDetail();
    ref.invalidate(candidateApplicationsProvider);
  }

  @override
  Widget build(BuildContext context) {
    final locale = ref.watch(localeProvider);
    final strings = ref.watch(stringsProvider);
    final isOnline = ref.watch(connectivityProvider);
    final cs = Theme.of(context).colorScheme;

    if (_loading) {
      return Scaffold(
        appBar: AppBar(title: Text(strings.t('job_terms_card'))),
        body: const AccessibleStateView(
          icon: Icons.work_outline,
          title: 'Loading job details...',
          message: 'Fetching verified job terms.',
          isLoading: true,
        ),
      );
    }

    if (_error != null || _detail == null) {
      return Scaffold(
        appBar: AppBar(title: Text(strings.t('job_terms_card'))),
        body: AccessibleStateView(
          icon: Icons.error_outline_rounded,
          title: 'Job unavailable',
          message: _error ?? 'Could not load job details.',
          actionLabel: strings.t('retry'),
          onAction: _loadDetail,
        ),
      );
    }

    final jobMap = Map<String, dynamic>.from(_detail!['job'] as Map);
    final job = JobSummary.fromJson(jobMap);
    final sites = (_detail!['sites'] as List<dynamic>? ?? const []).whereType<Map>().toList();
    final questions = (_detail!['screening_questions'] as List<dynamic>? ?? const []).whereType<Map>().toList();
    final resumes = (_detail!['candidate_resumes'] as List<dynamic>? ?? const []).whereType<Map>().toList();
    final myApp = _detail!['my_application'] as Map?;
    final pendingTerms = _detail!['pending_terms_change'] as Map?;
    final commute = _detail!['commute_fit'] as Map?;
    final isSaved = _detail!['is_saved'] == true;
    final canApply = jobMap['can_apply'] == true && !job.isExpired && myApp == null;

    return Scaffold(
      appBar: AppBar(
        title: Text(strings.t('job_terms_card')),
        actions: [
          IconButton(
            tooltip: isSaved ? 'Remove bookmark' : 'Save job',
            icon: Icon(isSaved ? Icons.bookmark_rounded : Icons.bookmark_border_rounded),
            onPressed: !isOnline
                ? null
                : () async {
                    final api = ref.read(apiClientProvider);
                    if (isSaved) {
                      await api.delete('/me/saved-jobs/${job.id}', screen: 'job_detail_save');
                    } else {
                      await api.put('/me/saved-jobs/${job.id}', screen: 'job_detail_save');
                    }
                    await _loadDetail(preserveForm: true);
                    ref.invalidate(savedJobsListProvider);
                  },
          ),
        ],
      ),
      body: Column(
        children: [
          if (!isOnline) OfflineBanner(strings: strings),
          Expanded(
            child: RefreshIndicator(
              onRefresh: () => _loadDetail(preserveForm: true),
              child: ListView(
                padding: const EdgeInsets.all(16),
                children: [
                  Text(job.localizedTitle(locale), style: Theme.of(context).textTheme.headlineSmall),
                  const SizedBox(height: 6),
                  InkWell(
                    onTap: job.hiringOrgSlug != null
                        ? () => context.push('/companies/${job.hiringOrgSlug}')
                        : null,
                    child: Row(
                      children: [
                        Text(
                          job.hiringOrgName,
                          style: Theme.of(context).textTheme.titleSmall?.copyWith(
                                color: cs.primary,
                                decoration: TextDecoration.underline,
                              ),
                        ),
                        const SizedBox(width: 8),
                        if (job.isVerified) VerifiedBadge(label: strings.t('verified_employer')),
                      ],
                    ),
                  ),
                  if (job.isExpired) ...[
                    const SizedBox(height: 12),
                    HighlightNoticeCard(
                      icon: Icons.event_busy_rounded,
                      title: strings.t('expired_job'),
                      body: 'This listing is no longer accepting applications.',
                    ),
                  ],
                  if (_termsChangedReviewRequired) ...[
                    const SizedBox(height: 12),
                    HighlightNoticeCard(
                      key: const Key('terms_changed_banner'),
                      icon: Icons.warning_amber_rounded,
                      title: strings.t('terms_changed_title'),
                      body: strings.t('terms_changed_body'),
                    ),
                  ],
                  if (pendingTerms != null) ...[
                    const SizedBox(height: 12),
                    HighlightNoticeCard(
                      icon: Icons.sync_problem_rounded,
                      title: 'Material Terms Updated (v${pendingTerms['current_version_no']})',
                      body: 'Review the updated Job Terms Card below and choose whether to continue or withdraw.',
                      action: Wrap(
                        spacing: 8,
                        children: [
                          FilledButton(
                            onPressed: isOnline ? () => _respondToChangedTerms('ACKNOWLEDGED_CONTINUE') : null,
                            child: const Text('Accept & Continue'),
                          ),
                          OutlinedButton(
                            onPressed: isOnline ? () => _respondToChangedTerms('WITHDRAWN_ON_CHANGE') : null,
                            child: const Text('Withdraw'),
                          ),
                        ],
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  // Section D1: Job Terms Card
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.all(14),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(strings.t('job_terms_card'), style: Theme.of(context).textTheme.titleMedium),
                          const Divider(height: 18),
                          _termRow(strings.t('fixed_pay'),
                              AppStrings.formatPayRange(job.fixedPayMinMinor, job.fixedPayMaxMinor, job.payPeriod)),
                          _termRow('Pay Basis', job.payBasis ?? '—'),
                          _termRow(strings.t('incentives'), job.incentiveDetails?.isNotEmpty == true ? job.incentiveDetails! : 'None declared'),
                          _termRow(strings.t('shift'), '${job.shiftType ?? '—'} • ${job.shiftDetails ?? ''}'),
                          _termRow('Weekly Offs', job.weeklyOffs ?? '—'),
                          _termRow('Work Mode', '${job.workMode ?? '—'} • ${job.employmentType ?? '—'}'),
                          _termRow('Openings', '${job.openings ?? 1}'),
                          _termRow('Version & Freshness',
                              'v${job.versionNo ?? 1} • Reconfirmed ${AppStrings.formatDateShort(job.lastReconfirmedAt)}'),
                        ],
                      ),
                    ),
                  ),
                  if (commute != null) ...[
                    const SizedBox(height: 12),
                    Card(
                      child: ListTile(
                        leading: Icon(Icons.directions_transit_outlined, color: cs.primary),
                        title: Text(
                          '~${commute['distance_km']} km (${commute['estimated_minutes']} min est.)',
                          style: const TextStyle(fontWeight: FontWeight.w700),
                        ),
                        subtitle: Text(commute['estimate_label']?.toString() ?? 'Locality distance estimate'),
                      ),
                    ),
                  ],
                  const SizedBox(height: 14),
                  Text('Description', style: Theme.of(context).textTheme.titleMedium),
                  const SizedBox(height: 6),
                  Text(
                    locale == 'hi' && (jobMap['description_hi']?.toString().isNotEmpty ?? false)
                        ? jobMap['description_hi'].toString()
                        : (jobMap['description']?.toString() ?? ''),
                  ),
                  if (myApp != null) ...[
                    const SizedBox(height: 16),
                    Card(
                      color: cs.primaryContainer,
                      child: ListTile(
                        leading: Icon(Icons.check_circle_rounded, color: cs.onPrimaryContainer),
                        title: Text('Already Applied (${myApp['status']})'),
                        subtitle: Text('Submitted ${AppStrings.formatDateShort(myApp['submitted_at']?.toString())}'),
                        trailing: TextButton(
                          onPressed: () => context.push('/applications/${myApp['id']}'),
                          child: const Text('Track'),
                        ),
                      ),
                    ),
                  ] else if (!job.isExpired) ...[
                    const SizedBox(height: 18),
                    Text('Application Form', style: Theme.of(context).textTheme.titleMedium),
                    const SizedBox(height: 8),
                    if (sites.isNotEmpty)
                      DropdownButtonFormField<String>(
                        initialValue: _selectedSiteId,
                        decoration: const InputDecoration(labelText: 'Preferred Worksite'),
                        items: sites
                            .map((s) => DropdownMenuItem(
                                  value: s['site_id'].toString(),
                                  child: Text('${s['label']} (${s['city_name'] ?? ''})'),
                                ))
                            .toList(),
                        onChanged: (v) => setState(() => _selectedSiteId = v),
                      ),
                    const SizedBox(height: 10),
                    if (resumes.isNotEmpty)
                      DropdownButtonFormField<String?>(
                        initialValue: _selectedResumeId,
                        decoration: InputDecoration(
                          labelText: job.isResumeRequired ? 'Resume (Required)' : 'Resume (Optional)',
                        ),
                        items: [
                          if (!job.isResumeRequired)
                            const DropdownMenuItem(value: null, child: Text('Apply without resume')),
                          ...resumes.map((r) => DropdownMenuItem(
                                value: r['id'].toString(),
                                child: Text('${r['label']} (${r['scan_status'] ?? 'OK'})'),
                              )),
                        ],
                        onChanged: (v) => setState(() => _selectedResumeId = v),
                      ),
                    for (final q in questions) ...[
                      const SizedBox(height: 10),
                      TextField(
                        key: Key('screening_q_${q['id']}'),
                        controller: _answerCtrls[q['id'].toString()],
                        decoration: InputDecoration(
                          labelText: (locale == 'hi' && (q['label_hi']?.toString().isNotEmpty ?? false))
                              ? q['label_hi'].toString()
                              : q['label'].toString(),
                        ),
                      ),
                    ],
                    if (_applyFeedback != null) ...[
                      const SizedBox(height: 10),
                      Text(_applyFeedback!, style: TextStyle(color: cs.error, fontWeight: FontWeight.w600)),
                    ],
                    const SizedBox(height: 10),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: TextButton.icon(
                        onPressed: _saveDraftLocally,
                        icon: const Icon(Icons.save_outlined, size: 18),
                        label: const Text('Save draft offline'),
                      ),
                    ),
                  ],
                  const SizedBox(height: 80),
                ],
              ),
            ),
          ),
        ],
      ),
      bottomNavigationBar: StickyActionBar(
        child: Row(
          children: [
            Expanded(
              child: FilledButton(
                key: const Key('job_apply_submit_btn'),
                onPressed: (!canApply || !isOnline || _submitting) ? null : _submitApplication,
                child: _submitting
                    ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(
                        !isOnline
                            ? strings.t('offline_submit_disabled')
                            : myApp != null
                                ? strings.t('applied')
                                : job.isExpired
                                    ? strings.t('expired_job')
                                    : _termsChangedReviewRequired
                                        ? 'Accept Updated Terms & Submit'
                                        : strings.t('apply_now'),
                      ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _termRow(String label, String value) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: 130,
            child: Text(label, style: Theme.of(context).textTheme.bodySmall),
          ),
          Expanded(
            child: Text(
              value,
              style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                    fontWeight: FontWeight.w600,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
          ),
        ],
      ),
    );
  }
}
