import 'package:flutter/foundation.dart';

class AppConfig {
  const AppConfig({
    required this.apiBaseUrl,
    required this.webBaseUrl,
    this.enableDemoShortcuts = true,
  });

  final String apiBaseUrl;
  final String webBaseUrl;
  final bool enableDemoShortcuts;

  /// Defaults to Android emulator loopback (`10.0.2.2`) on Android, `127.0.0.1` elsewhere.
  /// Override via `--dart-define=API_BASE_URL=https://api.staging.kaamsetu.in/api/v1`.
  factory AppConfig.fromEnvironment() {
    const definedApi = String.fromEnvironment('API_BASE_URL');
    const definedWeb = String.fromEnvironment('WEB_BASE_URL');
    const definedDemo = bool.fromEnvironment('ENABLE_DEMO_SHORTCUTS', defaultValue: true);

    final defaultHost = (!kIsWeb && defaultTargetPlatform == TargetPlatform.android)
        ? '10.0.2.2'
        : '127.0.0.1';

    return AppConfig(
      apiBaseUrl: definedApi.isNotEmpty ? definedApi : 'http://$defaultHost:4000/api/v1',
      webBaseUrl: definedWeb.isNotEmpty ? definedWeb : 'http://$defaultHost:3000',
      enableDemoShortcuts: definedDemo,
    );
  }
}
