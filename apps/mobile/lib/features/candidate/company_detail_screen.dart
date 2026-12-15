import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/models/models.dart';
import '../../core/network/api_client.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';

class CompanyDetailScreen extends ConsumerStatefulWidget {
  const CompanyDetailScreen({super.key, required this.slug});
  final String slug;

  @override
  ConsumerState<CompanyDetailScreen> createState() => _CompanyDetailScreenState();
}

class _CompanyDetailScreenState extends ConsumerState<CompanyDetailScreen> {
  Map<String, dynamic>? _data;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final res = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/companies/${widget.slug}',
            screen: 'company_detail',
          );
      setState(() {
        _data = Map<String, dynamic>.from(res);
        _loading = false;
      });
    } on ApiException catch (e) {
      setState(() {
        _error = e.message;
        _loading = false;
      });
    }
  }

  Future<void> _blockOrg(String orgId) async {
    await ref.read(apiClientProvider).put('/me/blocked-orgs/$orgId', screen: 'block_org');
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Organization blocked. Their jobs will be hidden from your search.')),
      );
    }
  }

  Future<void> _reportOrg(String orgId) async {
    await ref.read(apiClientProvider).post(
          '/reports',
          data: {
            'target_type': 'ORGANIZATION',
            'target_id': orgId,
            'category': 'SUSPICIOUS_EMPLOYER',
            'description': 'Reported from KaamSetu mobile app',
          },
          screen: 'report_org',
        );
    if (mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Report submitted for Trust & Safety review.')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final locale = ref.watch(localeProvider);
    final strings = ref.watch(stringsProvider);
    final session = ref.watch(sessionProvider);

    if (_loading) {
      return Scaffold(
        appBar: AppBar(title: const Text('Company')),
        body: const AccessibleStateView(
          icon: Icons.business_outlined,
          title: 'Loading company profile...',
          message: 'Fetching verified employer details.',
          isLoading: true,
        ),
      );
    }

    if (_error != null || _data == null) {
      return Scaffold(
        appBar: AppBar(title: const Text('Company')),
        body: AccessibleStateView(
          icon: Icons.error_outline,
          title: 'Company unavailable',
          message: _error ?? 'Could not load company profile.',
          actionLabel: strings.t('retry'),
          onAction: _load,
        ),
      );
    }

    final org = Map<String, dynamic>.from(_data!['organization'] as Map? ?? _data!);
    final branches = (_data!['branches'] as List<dynamic>? ?? const []).whereType<Map>().toList();
    final jobs = (_data!['jobs'] as List<dynamic>? ?? const [])
        .whereType<Map>()
        .map((e) => JobSummary.fromJson(Map<String, dynamic>.from(e)))
        .toList();

    return Scaffold(
      appBar: AppBar(
        title: Text(org['display_name']?.toString() ?? 'Company'),
        actions: [
          if (session.isAuthenticated)
            PopupMenuButton<String>(
              onSelected: (v) {
                final id = org['id']?.toString();
                if (id == null) return;
                if (v == 'block') _blockOrg(id);
                if (v == 'report') _reportOrg(id);
              },
              itemBuilder: (_) => const [
                PopupMenuItem(value: 'block', child: Text('Block Organization')),
                PopupMenuItem(value: 'report', child: Text('Report Employer')),
              ],
            ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Row(
            children: [
              Expanded(
                child: Text(org['display_name']?.toString() ?? '',
                    style: Theme.of(context).textTheme.headlineSmall),
              ),
              if (org['status'] == 'VERIFIED') VerifiedBadge(label: strings.t('verified_employer')),
            ],
          ),
          if (org['verification_scope'] != null) ...[
            const SizedBox(height: 4),
            Text(
              'Verified: ${org['verification_scope']} (${AppStrings.formatDateShort(org['verified_at']?.toString())})',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ],
          const SizedBox(height: 10),
          Text(
            locale == 'hi' && (org['overview_hi']?.toString().isNotEmpty ?? false)
                ? org['overview_hi'].toString()
                : (org['overview']?.toString() ?? 'Verified employer on KaamSetu.'),
          ),
          if (branches.isNotEmpty) ...[
            const SizedBox(height: 16),
            Text('Branches (${branches.length})', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            ...branches.map((b) => Card(
                  margin: const EdgeInsets.only(bottom: 8),
                  child: ListTile(
                    leading: const Icon(Icons.store_mall_directory_outlined),
                    title: Text(b['label']?.toString() ?? ''),
                    subtitle: Text('${b['public_landmark'] ?? ''} • ${b['city_name'] ?? ''}'),
                  ),
                )),
          ],
          const SizedBox(height: 16),
          Text('Active Jobs (${jobs.length})', style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          ...jobs.map((j) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: JobCard(
                  job: j,
                  locale: locale,
                  strings: strings,
                  onTap: () => context.push('/jobs/${j.id}'),
                ),
              )),
        ],
      ),
    );
  }
}
