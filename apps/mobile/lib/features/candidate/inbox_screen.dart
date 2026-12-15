import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/l10n/app_strings.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'candidate_providers.dart';

class InboxScreen extends ConsumerStatefulWidget {
  const InboxScreen({super.key, this.initialConversationId});
  final String? initialConversationId;

  @override
  ConsumerState<InboxScreen> createState() => _InboxScreenState();
}

class _InboxScreenState extends ConsumerState<InboxScreen> {
  String? _activeConvoId;
  List<Map<String, dynamic>> _messages = [];
  bool _loadingMsgs = false;
  final _msgCtrl = TextEditingController();

  @override
  void initState() {
    super.initState();
    if (widget.initialConversationId != null) {
      _openConversation(widget.initialConversationId!);
    }
  }

  @override
  void dispose() {
    _msgCtrl.dispose();
    super.dispose();
  }

  Future<void> _openConversation(String convoId) async {
    setState(() {
      _activeConvoId = convoId;
      _loadingMsgs = true;
    });
    try {
      final res = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/conversations/$convoId/messages',
            screen: 'conversation_messages',
          );
      setState(() {
        _messages = (res['items'] as List<dynamic>? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList();
        _loadingMsgs = false;
      });
    } on ApiException catch (e) {
      setState(() => _loadingMsgs = false);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
      }
    }
  }

  Future<void> _sendMessage() async {
    final text = _msgCtrl.text.trim();
    if (text.isEmpty || _activeConvoId == null || !ref.read(connectivityProvider)) return;
    final api = ref.read(apiClientProvider);
    final clientMsgId = api.newIdempotencyKey('msg');
    await api.post(
      '/conversations/$_activeConvoId/messages',
      data: {'body': text, 'client_message_id': clientMsgId},
      idempotencyKey: clientMsgId,
      screen: 'send_message',
    );
    _msgCtrl.clear();
    await _openConversation(_activeConvoId!);
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final isOnline = ref.watch(connectivityProvider);
    final strings = ref.watch(stringsProvider);

    if (!session.isAuthenticated) {
      return Scaffold(
        appBar: AppBar(title: Text(strings.t('tab_inbox'))),
        body: AccessibleStateView(
          icon: Icons.chat_bubble_outline_rounded,
          title: 'Sign in for Recruiter Invites & Messages',
          message: 'Control who can contact you with revocable Contact Consent Grants.',
          actionLabel: strings.t('sign_in'),
          onAction: () => context.push('/login?redirect=/inbox'),
        ),
      );
    }

    if (_activeConvoId != null) {
      return Scaffold(
        appBar: AppBar(
          leading: IconButton(
            icon: const Icon(Icons.arrow_back),
            onPressed: () => setState(() => _activeConvoId = null),
          ),
          title: const Text('Conversation'),
          actions: [
            IconButton(
              icon: const Icon(Icons.refresh),
              onPressed: () => _openConversation(_activeConvoId!),
            ),
          ],
        ),
        body: Column(
          children: [
            if (!isOnline) OfflineBanner(strings: strings),
            Expanded(
              child: _loadingMsgs
                  ? const Center(child: CircularProgressIndicator())
                  : ListView.builder(
                      padding: const EdgeInsets.all(14),
                      itemCount: _messages.length,
                      itemBuilder: (_, i) {
                        final m = _messages[i];
                        final isMe = m['sender_user_id'] == session.bootstrap?.profile.userId;
                        return Align(
                          alignment: isMe ? Alignment.centerRight : Alignment.centerLeft,
                          child: Container(
                            margin: const EdgeInsets.only(bottom: 8),
                            padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                            decoration: BoxDecoration(
                              color: isMe
                                  ? Theme.of(context).colorScheme.primaryContainer
                                  : Theme.of(context).colorScheme.surfaceContainerHighest,
                              borderRadius: BorderRadius.circular(12),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Text(m['body']?.toString() ?? ''),
                                const SizedBox(height: 2),
                                Text(
                                  AppStrings.formatDateTimeShort(m['sent_at']?.toString()),
                                  style: Theme.of(context).textTheme.labelSmall,
                                ),
                              ],
                            ),
                          ),
                        );
                      },
                    ),
            ),
            StickyActionBar(
              child: Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: _msgCtrl,
                      decoration: const InputDecoration(hintText: 'Write a message...'),
                    ),
                  ),
                  const SizedBox(width: 8),
                  IconButton.filled(
                    onPressed: isOnline ? _sendMessage : null,
                    icon: const Icon(Icons.send_rounded),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    }

    return DefaultTabController(
      length: 3,
      child: Scaffold(
        appBar: AppBar(
          title: Text(strings.t('tab_inbox')),
          actions: [
            IconButton(
              icon: const Icon(Icons.refresh),
              onPressed: () {
                ref.invalidate(conversationsProvider);
                ref.invalidate(candidateInvitesProvider);
                ref.invalidate(contactGrantsProvider);
              },
            ),
          ],
          bottom: const TabBar(
            tabs: [
              Tab(text: 'Messages'),
              Tab(text: 'Invitations'),
              Tab(text: 'Contact Consent'),
            ],
          ),
        ),
        body: Column(
          children: [
            if (!isOnline) OfflineBanner(strings: strings),
            Expanded(
              child: TabBarView(
                children: [
                  // Tab 1: Conversations
                  ref.watch(conversationsProvider).when(
                        loading: () => const Center(child: CircularProgressIndicator()),
                        error: (e, _) => AccessibleStateView(icon: Icons.error_outline, title: 'Error', message: e.toString()),
                        data: (convos) => convos.isEmpty
                            ? const AccessibleStateView(
                                icon: Icons.forum_outlined,
                                title: 'No conversations yet',
                                message: 'Messages with verified recruiters appear here once you apply or accept an invitation.',
                              )
                            : ListView.separated(
                                padding: const EdgeInsets.all(14),
                                itemCount: convos.length,
                                separatorBuilder: (_, _) => const SizedBox(height: 8),
                                itemBuilder: (_, i) {
                                  final c = convos[i];
                                  return Card(
                                    child: ListTile(
                                      leading: const Icon(Icons.chat_outlined),
                                      title: Text(c['org_name']?.toString() ?? 'Employer Conversation'),
                                      subtitle: Text(c['job_title']?.toString() ?? c['last_message']?.toString() ?? 'Tap to view'),
                                      trailing: const Icon(Icons.chevron_right),
                                      onTap: () => _openConversation(c['id'].toString()),
                                    ),
                                  );
                                },
                              ),
                      ),

                  // Tab 2: Sourcing Invitations
                  ref.watch(candidateInvitesProvider).when(
                        loading: () => const Center(child: CircularProgressIndicator()),
                        error: (e, _) => AccessibleStateView(icon: Icons.error_outline, title: 'Error', message: e.toString()),
                        data: (invites) => invites.isEmpty
                            ? const AccessibleStateView(
                                icon: Icons.mail_outline,
                                title: 'No recruiter invitations',
                                message: 'Enable opt-in discoverability in Profile -> Privacy to receive invitations from verified employers.',
                              )
                            : ListView.separated(
                                padding: const EdgeInsets.all(14),
                                itemCount: invites.length,
                                separatorBuilder: (_, _) => const SizedBox(height: 8),
                                itemBuilder: (_, i) {
                                  final inv = invites[i];
                                  final status = inv['status']?.toString() ?? 'SENT';
                                  return Card(
                                    child: Padding(
                                      padding: const EdgeInsets.all(14),
                                      child: Column(
                                        crossAxisAlignment: CrossAxisAlignment.start,
                                        children: [
                                          Text(inv['job_title']?.toString() ?? 'Role Invitation',
                                              style: Theme.of(context).textTheme.titleMedium),
                                          Text('${inv['org_name'] ?? ''} • $status'),
                                          if (inv['message'] != null) Text(inv['message'].toString()),
                                          if (status == 'SENT') ...[
                                            const SizedBox(height: 8),
                                            Wrap(
                                              spacing: 8,
                                              children: [
                                                FilledButton(
                                                  onPressed: isOnline
                                                      ? () async {
                                                          await ref.read(apiClientProvider).post(
                                                            '/me/invites/${inv['id']}/respond',
                                                            data: {'decision': 'ACCEPTED'},
                                                            screen: 'invite_respond',
                                                          );
                                                          ref.invalidate(candidateInvitesProvider);
                                                        }
                                                      : null,
                                                  child: const Text('Accept'),
                                                ),
                                                OutlinedButton(
                                                  onPressed: isOnline
                                                      ? () async {
                                                          await ref.read(apiClientProvider).post(
                                                            '/me/invites/${inv['id']}/respond',
                                                            data: {'decision': 'DECLINED'},
                                                            screen: 'invite_respond',
                                                          );
                                                          ref.invalidate(candidateInvitesProvider);
                                                        }
                                                      : null,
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
                              ),
                      ),

                  // Tab 3: Contact Consent Grants (Section D5)
                  ref.watch(contactGrantsProvider).when(
                        loading: () => const Center(child: CircularProgressIndicator()),
                        error: (e, _) => AccessibleStateView(icon: Icons.error_outline, title: 'Error', message: e.toString()),
                        data: (grants) => grants.isEmpty
                            ? const AccessibleStateView(
                                icon: Icons.privacy_tip_outlined,
                                title: 'No active contact grants',
                                message: 'Your phone & contact info stay hidden from employers until you explicitly grant consent.',
                              )
                            : ListView.separated(
                                padding: const EdgeInsets.all(14),
                                itemCount: grants.length,
                                separatorBuilder: (_, _) => const SizedBox(height: 8),
                                itemBuilder: (_, i) {
                                  final g = grants[i];
                                  final revoked = g['revoked_at'] != null;
                                  return Card(
                                    child: ListTile(
                                      leading: Icon(revoked ? Icons.block : Icons.verified_user_outlined),
                                      title: Text(g['org_name']?.toString() ?? 'Employer Contact Grant'),
                                      subtitle: Text(
                                        revoked
                                            ? 'Revoked on ${AppStrings.formatDateShort(g['revoked_at']?.toString())}'
                                            : 'Channel: ${g['channel']} • Expires ${AppStrings.formatDateShort(g['expires_at']?.toString())}',
                                      ),
                                      trailing: revoked
                                          ? null
                                          : TextButton(
                                              onPressed: isOnline
                                                  ? () async {
                                                      await ref.read(apiClientProvider).delete(
                                                            '/me/contact-grants/${g['id']}',
                                                            screen: 'revoke_contact_grant',
                                                          );
                                                      ref.invalidate(contactGrantsProvider);
                                                    }
                                                  : null,
                                              child: const Text('Revoke'),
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
