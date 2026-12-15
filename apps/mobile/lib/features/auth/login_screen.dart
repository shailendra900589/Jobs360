import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/network/api_client.dart';
import '../../core/widgets/shared_widgets.dart';
import 'auth_controller.dart';

class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key, this.redirectTo});
  final String? redirectTo;

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  String _channel = 'PHONE'; // PHONE or EMAIL
  final _identityCtrl = TextEditingController(text: '+919876543210');
  final _otpCtrl = TextEditingController();
  final _nameCtrl = TextEditingController();
  String? _challengeId;
  String? _demoNotice;
  String? _error;
  bool _busy = false;

  @override
  void dispose() {
    _identityCtrl.dispose();
    _otpCtrl.dispose();
    _nameCtrl.dispose();
    super.dispose();
  }

  Future<void> _sendOtp() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final res = await ref.read(sessionProvider.notifier).startOtp(
            type: _channel,
            value: _identityCtrl.text,
          );
      setState(() {
        _challengeId = res['challenge_id']?.toString();
        _demoNotice = res['demo_otp_code'] != null
            ? 'Demo OTP adapter active — use code: ${res['demo_otp_code']}'
            : 'Verification code sent to ${res['masked_target']}';
        if (res['demo_otp_code'] != null) {
          _otpCtrl.text = res['demo_otp_code'].toString();
        }
      });
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _verifyOtp() async {
    if (_challengeId == null) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(sessionProvider.notifier).verifyOtp(
            challengeId: _challengeId!,
            code: _otpCtrl.text,
            displayName: _nameCtrl.text,
          );
      if (!mounted) return;
      _navigateAfterLogin();
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _quickDemoLogin(String type, String value) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final start = await ref.read(sessionProvider.notifier).startOtp(type: type, value: value);
      await ref.read(sessionProvider.notifier).verifyOtp(
            challengeId: start['challenge_id'].toString(),
            code: (start['demo_otp_code'] ?? '123456').toString(),
          );
      if (!mounted) return;
      _navigateAfterLogin();
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _navigateAfterLogin() {
    final target = widget.redirectTo;
    if (target != null && target.isNotEmpty && target != '/login') {
      context.go(target);
      return;
    }
    context.go('/discover');
  }

  @override
  Widget build(BuildContext context) {
    final strings = ref.watch(stringsProvider);
    final locale = ref.watch(localeProvider);
    final session = ref.watch(sessionProvider);
    final config = ref.watch(appConfigProvider);
    final cs = Theme.of(context).colorScheme;

    return Scaffold(
      appBar: AppBar(
        title: Text(strings.t('brand')),
        actions: [
          TextButton(
            onPressed: () => ref.read(localeProvider.notifier).setLocale(locale == 'en' ? 'hi' : 'en'),
            child: Text(locale == 'en' ? 'हिंदी' : 'EN'),
          ),
        ],
      ),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(20),
          children: [
            Text(strings.t('sign_in'), style: Theme.of(context).textTheme.headlineSmall),
            const SizedBox(height: 6),
            Text(strings.t('tagline'), style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: cs.onSurfaceVariant)),
            if (session.revocationNotice != null) ...[
              const SizedBox(height: 12),
              HighlightNoticeCard(
                icon: Icons.security_rounded,
                title: 'Session Notice',
                body: session.revocationNotice!,
              ),
            ],
            const SizedBox(height: 18),
            SegmentedButton<String>(
              segments: [
                ButtonSegment(value: 'PHONE', label: Text(strings.t('phone_otp')), icon: const Icon(Icons.phone_android)),
                ButtonSegment(value: 'EMAIL', label: Text(strings.t('email_otp')), icon: const Icon(Icons.email_outlined)),
              ],
              selected: {_channel},
              onSelectionChanged: (v) {
                setState(() {
                  _channel = v.first;
                  _challengeId = null;
                  _demoNotice = null;
                  _identityCtrl.text = _channel == 'PHONE' ? '+919876543210' : 'ravi@demo.kaamsetu.in';
                });
              },
            ),
            const SizedBox(height: 14),
            TextField(
              key: const Key('login_identity_field'),
              controller: _identityCtrl,
              keyboardType: _channel == 'PHONE' ? TextInputType.phone : TextInputType.emailAddress,
              decoration: InputDecoration(
                labelText: _channel == 'PHONE' ? 'Phone (+91...)' : 'Email address',
              ),
            ),
            const SizedBox(height: 12),
            if (_challengeId == null)
              FilledButton(
                key: const Key('login_send_otp_btn'),
                onPressed: _busy ? null : _sendOtp,
                child: _busy
                    ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(strings.t('send_otp')),
              )
            else ...[
              if (_demoNotice != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: HighlightNoticeCard(
                    icon: Icons.info_outline_rounded,
                    title: 'OTP Challenge Ready',
                    body: _demoNotice!,
                  ),
                ),
              TextField(
                key: const Key('login_otp_field'),
                controller: _otpCtrl,
                keyboardType: TextInputType.number,
                decoration: const InputDecoration(labelText: '6-digit OTP Code'),
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _nameCtrl,
                decoration: const InputDecoration(labelText: 'Display Name (optional for new accounts)'),
              ),
              const SizedBox(height: 12),
              FilledButton(
                key: const Key('login_verify_otp_btn'),
                onPressed: _busy ? null : _verifyOtp,
                child: _busy
                    ? const SizedBox(width: 20, height: 20, child: CircularProgressIndicator(strokeWidth: 2))
                    : Text(strings.t('verify_otp')),
              ),
              TextButton(
                onPressed: _busy ? null : () => setState(() => _challengeId = null),
                child: const Text('Change phone / email'),
              ),
            ],
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(_error!, style: TextStyle(color: cs.error, fontWeight: FontWeight.w600)),
            ],
            if (config.enableDemoShortcuts) ...[
              const SizedBox(height: 24),
              const Divider(),
              const SizedBox(height: 12),
              Text(strings.t('demo_quick_login'), style: Theme.of(context).textTheme.titleSmall),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  OutlinedButton(
                    onPressed: _busy ? null : () => _quickDemoLogin('EMAIL', 'ravi@demo.kaamsetu.in'),
                    child: const Text('Ravi (Candidate)'),
                  ),
                  OutlinedButton(
                    onPressed: _busy ? null : () => _quickDemoLogin('EMAIL', 'employer@demo.kaamsetu.in'),
                    child: const Text('MetroKart (Recruiter)'),
                  ),
                  OutlinedButton(
                    onPressed: _busy ? null : () => _quickDemoLogin('EMAIL', 'hr@bharatfin.demo.in'),
                    child: const Text('BharatFin (Recruiter 2)'),
                  ),
                  OutlinedButton(
                    onPressed: _busy ? null : () => _quickDemoLogin('EMAIL', 'agency@talentbridge.demo.in'),
                    child: const Text('TalentBridge (Agency)'),
                  ),
                ],
              ),
            ],
            const SizedBox(height: 18),
            TextButton(
              onPressed: () => context.go('/discover'),
              child: const Text('Browse public jobs without signing in'),
            ),
          ],
        ),
      ),
    );
  }
}
