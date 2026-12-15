import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'core/router/app_router.dart';
import 'core/theme/app_theme.dart';
import 'features/auth/auth_controller.dart';

class KaamSetuApp extends ConsumerStatefulWidget {
  const KaamSetuApp({super.key});

  @override
  ConsumerState<KaamSetuApp> createState() => _KaamSetuAppState();
}

class _KaamSetuAppState extends ConsumerState<KaamSetuApp> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(sessionProvider.notifier).initialize());
  }

  @override
  Widget build(BuildContext context) {
    final router = ref.watch(appRouterProvider);
    final localeCode = ref.watch(localeProvider);
    final themeMode = ref.watch(themeModeProvider);

    return MaterialApp.router(
      title: 'KaamSetu',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(localeCode: localeCode),
      darkTheme: AppTheme.dark(localeCode: localeCode),
      themeMode: themeMode,
      locale: Locale(localeCode),
      supportedLocales: const [Locale('en'), Locale('hi')],
      localizationsDelegates: GlobalMaterialLocalizations.delegates,
      routerConfig: router,
    );
  }
}
