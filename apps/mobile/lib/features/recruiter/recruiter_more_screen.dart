import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';
import '../../core/models/models.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'recruiter_providers.dart';

class RecruiterMoreScreen extends ConsumerWidget {
  const RecruiterMoreScreen({super.key});

  Future<void> _editPersonalProfile(BuildContext context, WidgetRef ref) async {
    final bootstrap = ref.read(sessionProvider).bootstrap;
    final nameCtrl = TextEditingController(text: bootstrap?.profile.displayName ?? '');
    final headlineCtrl = TextEditingController(text: bootstrap?.profile.headline ?? '');
    final summaryCtrl = TextEditingController();
    String selectedLocale = ref.read(localeProvider);

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocalState) => AlertDialog(
          title: const Text('Edit My Personal Profile'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Full Name *')),
                const SizedBox(height: 10),
                TextField(controller: headlineCtrl, decoration: const InputDecoration(labelText: 'Title / Headline')),
                const SizedBox(height: 10),
                TextField(controller: summaryCtrl, maxLines: 2, decoration: const InputDecoration(labelText: 'Bio / Summary')),
                const SizedBox(height: 10),
                DropdownButtonFormField<String>(
                  initialValue: selectedLocale,
                  decoration: const InputDecoration(labelText: 'Language'),
                  items: const [
                    DropdownMenuItem(value: 'en', child: Text('English')),
                    DropdownMenuItem(value: 'hi', child: Text('हिंदी (Hindi)')),
                  ],
                  onChanged: (v) => setLocalState(() => selectedLocale = v ?? 'en'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                if (nameCtrl.text.trim().isEmpty) return;
                await ref.read(apiClientProvider).patch(
                  '/me',
                  data: {
                    'display_name': nameCtrl.text.trim(),
                    'headline': headlineCtrl.text.trim(),
                    if (summaryCtrl.text.trim().isNotEmpty) 'summary': summaryCtrl.text.trim(),
                    'locale': selectedLocale,
                  },
                  screen: 'recruiter_edit_profile',
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    nameCtrl.dispose();
    headlineCtrl.dispose();
    summaryCtrl.dispose();

    if (saved == true) {
      ref.read(localeProvider.notifier).setLocale(selectedLocale);
      await ref.read(sessionProvider.notifier).refreshBootstrap(screen: 'recruiter_profile_refresh');
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Personal profile updated!')));
      }
    }
  }

  Future<void> _editOrgProfile(BuildContext context, WidgetRef ref, OrgMembershipSummary org) async {
    Map<String, dynamic> orgDetail = {};
    try {
      final res = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/organizations/${org.orgId}',
            screen: 'recruiter_org_fetch',
          );
      orgDetail = Map<String, dynamic>.from(res['organization'] as Map? ?? {});
    } catch (_) {}

    if (!context.mounted) return;
    final nameCtrl = TextEditingController(text: orgDetail['display_name']?.toString() ?? org.displayName);
    final webCtrl = TextEditingController(text: orgDetail['website']?.toString() ?? '');
    final overviewCtrl = TextEditingController(text: orgDetail['overview']?.toString() ?? '');

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Edit Organization Profile'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Company Display Name *')),
              const SizedBox(height: 10),
              TextField(controller: webCtrl, decoration: const InputDecoration(labelText: 'Website URL')),
              const SizedBox(height: 10),
              TextField(controller: overviewCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'Company Overview')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              if (nameCtrl.text.trim().isEmpty) return;
              await ref.read(apiClientProvider).patch(
                '/organizations/${org.orgId}',
                data: {
                  'display_name': nameCtrl.text.trim(),
                  'website': webCtrl.text.trim(),
                  'overview': overviewCtrl.text.trim(),
                },
                screen: 'recruiter_org_edit',
              );
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Save'),
          ),
        ],
      ),
    );
    nameCtrl.dispose();
    webCtrl.dispose();
    overviewCtrl.dispose();

    if (saved == true) {
      await ref.read(sessionProvider.notifier).refreshBootstrap(screen: 'recruiter_org_refresh');
      ref.invalidate(recruiterOverviewProvider);
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Organization profile updated!')));
      }
    }
  }

  Future<void> _openWebHandoff(BuildContext context, Map<String, dynamic>? spec, String title) async {
    if (spec == null || spec['allowed'] != true || spec['url'] == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Your current server role does not permit opening $title.')),
      );
      return;
    }
    final uri = Uri.tryParse(spec['url'].toString());
    if (uri == null) return;
    final launched = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!launched && context.mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Open in browser: ${spec['url']}')),
      );
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final strings = ref.watch(stringsProvider);
    final session = ref.watch(sessionProvider);
    final activeOrg = session.selectedOrg;
    final isOrgOwner = activeOrg != null && activeOrg.isOrgOwner;
    final overview = ref.watch(recruiterOverviewProvider).valueOrNull;
    final handoffs = overview?.webHandoffs ?? const <String, dynamic>{};

    return Scaffold(
      appBar: AppBar(title: Text(strings.t('tab_more'))),
      body: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          // Universal Profile Editing for Recruiters, Employers, Agencies & Admins
          Card(
            child: Column(
              children: [
                ListTile(
                  key: const Key('recruiter_edit_personal_profile_tile'),
                  leading: const Icon(Icons.person_outline_rounded),
                  title: const Text('Edit My Personal Profile'),
                  subtitle: Text(
                    '${session.bootstrap?.profile.displayName ?? 'User'} • '
                    '${session.bootstrap?.profile.headline ?? 'Update name, headline & language'}',
                  ),
                  trailing: const Icon(Icons.edit_outlined),
                  onTap: () => _editPersonalProfile(context, ref),
                ),
                if (isOrgOwner) ...[
                  const Divider(height: 1),
                  ListTile(
                    key: const Key('recruiter_edit_org_profile_tile'),
                    leading: const Icon(Icons.business_outlined),
                    title: const Text('Edit Organization Profile'),
                    subtitle: Text('${activeOrg.displayName} • Brand overview & website'),
                    trailing: const Icon(Icons.edit_outlined),
                    onTap: () => _editOrgProfile(context, ref, activeOrg),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),

          // Mode switcher back to Candidate
          Card(
            child: ListTile(
              leading: const Icon(Icons.person_search_rounded),
              title: Text(strings.t('candidate_mode')),
              subtitle: const Text('Switch back to Candidate discovery, profile & Professional Resume'),
              trailing: FilledButton.tonal(
                onPressed: () {
                  ref.read(sessionProvider.notifier).switchMode(AppMode.candidate);
                  context.go('/discover');
                },
                child: const Text('Switch'),
              ),
            ),
          ),
          const SizedBox(height: 16),

          Text('Authenticated Web Handoffs (Dense / Admin Workflows)',
              style: Theme.of(context).textTheme.titleMedium),
          const SizedBox(height: 8),
          _handoffTile(
            context,
            title: 'Billing, Plans & GST Invoices',
            subtitle: 'Web Handoff • Demo Hosted Checkout active locally',
            spec: handoffs['billing_setup'] as Map<String, dynamic>?,
            icon: Icons.receipt_long_outlined,
          ),
          _handoffTile(
            context,
            title: 'Agency Grants & Branch Scopes',
            subtitle: 'Web Handoff • Requires ORG_OWNER role',
            spec: handoffs['agency_grants'] as Map<String, dynamic>?,
            icon: Icons.handshake_outlined,
          ),
          _handoffTile(
            context,
            title: 'Bulk CSV Import & ATS/HRMS Sync',
            subtitle: 'Web Handoff • CSV_HRMS_PILOT connector & conflict queue',
            spec: handoffs['ats_csv_sync'] as Map<String, dynamic>?,
            icon: Icons.sync_alt_rounded,
          ),
          _handoffTile(
            context,
            title: 'Platform Moderation & Admin Console',
            subtitle: 'Web Handoff • Requires PLATFORM_ADMIN role',
            spec: handoffs['platform_moderation'] as Map<String, dynamic>?,
            icon: Icons.admin_panel_settings_outlined,
          ),
          const SizedBox(height: 14),

          // Explicitly unavailable / pending backend features
          HighlightNoticeCard(
            icon: Icons.pending_actions_rounded,
            title: strings.t('pending_backend'),
            body: 'Live vendor ATS/HRMS API sync (Darwinbox, Zoho Recruit, Keka), live FCM/APNs push delivery, '
                'and S3 presigned virus-scanned resume uploads remain marked PENDING until live provider credentials are configured.',
          ),
          const SizedBox(height: 16),

          OutlinedButton.icon(
            onPressed: () async {
              await ref.read(sessionProvider.notifier).logout();
              if (context.mounted) context.go('/login');
            },
            icon: const Icon(Icons.logout_rounded),
            label: Text(strings.t('sign_out')),
          ),
        ],
      ),
    );
  }

  Widget _handoffTile(
    BuildContext context, {
    required String title,
    required String subtitle,
    required Map<String, dynamic>? spec,
    required IconData icon,
  }) {
    final allowed = spec?['allowed'] == true;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      child: ListTile(
        leading: Icon(icon),
        title: Text(title),
        subtitle: Text(allowed ? subtitle : '$subtitle • Role not granted'),
        trailing: Chip(
          label: Text(allowed ? 'WEB' : 'RESTRICTED'),
        ),
        onTap: () => _openWebHandoff(context, spec, title),
      ),
    );
  }
}
