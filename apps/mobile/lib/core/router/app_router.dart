import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../features/auth/auth_controller.dart';
import '../../features/auth/login_screen.dart';
import '../../features/candidate/activity_screen.dart';
import '../../features/candidate/company_detail_screen.dart';
import '../../features/candidate/discover_screen.dart';
import '../../features/candidate/inbox_screen.dart';
import '../../features/candidate/job_detail_screen.dart';
import '../../features/candidate/profile_screen.dart';
import '../../features/candidate/saved_screen.dart';
import '../../features/recruiter/recruiter_applicants_screen.dart';
import '../../features/recruiter/recruiter_interviews_screen.dart';
import '../../features/recruiter/recruiter_jobs_screen.dart';
import '../../features/recruiter/recruiter_more_screen.dart';
import '../../features/recruiter/recruiter_overview_screen.dart';

/// Listenable bridge so GoRouter re-evaluates route guards whenever auth/role state changes.
class _RouterRefreshNotifier extends ChangeNotifier {
  _RouterRefreshNotifier(Ref ref) {
    _sub = ref.listen<SessionState>(sessionProvider, (_, _) {
      notifyListeners();
    });
  }
  late final ProviderSubscription<SessionState> _sub;

  @override
  void dispose() {
    _sub.close();
    super.dispose();
  }
}

final appRouterProvider = Provider<GoRouter>((ref) {
  final refreshListenable = _RouterRefreshNotifier(ref);
  ref.onDispose(refreshListenable.dispose);

  return GoRouter(
    initialLocation: '/discover',
    refreshListenable: refreshListenable,
    redirect: (context, state) {
      final session = ref.read(sessionProvider);
      final loc = state.uri.path;

      final isProtectedCandidateDeepLink = loc.startsWith('/applications/') ||
          loc.startsWith('/interviews/') ||
          loc.startsWith('/messages/');
      final isRecruiterRoute = loc.startsWith('/recruiter');

      // Block unauthenticated access to protected deep links & recruiter routes
      if ((isProtectedCandidateDeepLink || isRecruiterRoute) && !session.isAuthenticated) {
        return '/login?redirect=${Uri.encodeComponent(state.uri.toString())}';
      }

      // Strictly enforce server-granted Recruiter role on every /recruiter/* route
      if (isRecruiterRoute && !session.canAccessRecruiter) {
        return '/discover';
      }

      return null;
    },
    routes: [
      GoRoute(
        path: '/login',
        builder: (ctx, state) => LoginScreen(redirectTo: state.uri.queryParameters['redirect']),
      ),

      // Candidate 5-Tab Shell: Discover, Saved, Activity, Inbox, Profile
      StatefulShellRoute.indexedStack(
        builder: (ctx, state, navShell) => _CandidateShell(navigationShell: navShell),
        branches: [
          StatefulShellBranch(routes: [
            GoRoute(path: '/discover', builder: (_, _) => const DiscoverScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/saved', builder: (_, _) => const SavedScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/activity', builder: (_, _) => const ActivityScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/inbox', builder: (_, _) => const InboxScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/profile', builder: (_, _) => const ProfileScreen()),
          ]),
        ],
      ),

      // Recruiter 5-Tab Shell: Overview, Jobs, Applicants, Interviews, More
      StatefulShellRoute.indexedStack(
        builder: (ctx, state, navShell) => _RecruiterShell(navigationShell: navShell),
        branches: [
          StatefulShellBranch(routes: [
            GoRoute(path: '/recruiter/overview', builder: (_, _) => const RecruiterOverviewScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/recruiter/jobs', builder: (_, _) => const RecruiterJobsScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/recruiter/applicants', builder: (_, _) => const RecruiterApplicantsScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/recruiter/interviews', builder: (_, _) => const RecruiterInterviewsScreen()),
          ]),
          StatefulShellBranch(routes: [
            GoRoute(path: '/recruiter/more', builder: (_, _) => const RecruiterMoreScreen()),
          ]),
        ],
      ),

      // Deep links (re-check access upon opening!)
      GoRoute(
        path: '/jobs/:id',
        builder: (_, state) => JobDetailScreen(jobIdOrSlug: state.pathParameters['id']!),
      ),
      GoRoute(
        path: '/companies/:slug',
        builder: (_, state) => CompanyDetailScreen(slug: state.pathParameters['slug']!),
      ),
      GoRoute(
        path: '/applications/:id',
        builder: (_, state) => _DeepLinkAccessGate(
          child: ActivityScreen(initialApplicationId: state.pathParameters['id']),
        ),
      ),
      GoRoute(
        path: '/interviews/:id',
        builder: (_, state) => _DeepLinkAccessGate(
          child: ActivityScreen(initialInterviewId: state.pathParameters['id']),
        ),
      ),
      GoRoute(
        path: '/messages/:conversationId',
        builder: (_, state) => _DeepLinkAccessGate(
          child: InboxScreen(initialConversationId: state.pathParameters['conversationId']),
        ),
      ),
    ],
  );
});

/// Rechecks live server permissions on protected deep link entry.
class _DeepLinkAccessGate extends ConsumerStatefulWidget {
  const _DeepLinkAccessGate({required this.child});
  final Widget child;

  @override
  ConsumerState<_DeepLinkAccessGate> createState() => _DeepLinkAccessGateState();
}

class _DeepLinkAccessGateState extends ConsumerState<_DeepLinkAccessGate> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() {
      ref.read(sessionProvider.notifier).refreshBootstrap(screen: 'deep_link_recheck');
    });
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

class _CandidateShell extends ConsumerWidget {
  const _CandidateShell({required this.navigationShell});
  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final strings = ref.watch(stringsProvider);
    final counts = ref.watch(sessionProvider).bootstrap?.counts;

    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: navigationShell.currentIndex,
        onDestinationSelected: (i) => navigationShell.goBranch(i, initialLocation: i == navigationShell.currentIndex),
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.explore_outlined),
            selectedIcon: const Icon(Icons.explore_rounded),
            label: strings.t('tab_discover'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.bookmark_border_rounded),
            selectedIcon: const Icon(Icons.bookmark_rounded),
            label: strings.t('tab_saved'),
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: (counts?.activityBadge ?? 0) > 0,
              label: Text('${counts?.activityBadge ?? 0}'),
              child: const Icon(Icons.assignment_outlined),
            ),
            selectedIcon: const Icon(Icons.assignment_rounded),
            label: strings.t('tab_activity'),
          ),
          NavigationDestination(
            icon: Badge(
              isLabelVisible: (counts?.inboxBadge ?? 0) > 0,
              label: Text('${counts?.inboxBadge ?? 0}'),
              child: const Icon(Icons.chat_bubble_outline_rounded),
            ),
            selectedIcon: const Icon(Icons.chat_bubble_rounded),
            label: strings.t('tab_inbox'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.person_outline_rounded),
            selectedIcon: const Icon(Icons.person_rounded),
            label: strings.t('tab_profile'),
          ),
        ],
      ),
    );
  }
}

class _RecruiterShell extends ConsumerWidget {
  const _RecruiterShell({required this.navigationShell});
  final StatefulNavigationShell navigationShell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final strings = ref.watch(stringsProvider);

    return Scaffold(
      body: navigationShell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: navigationShell.currentIndex,
        onDestinationSelected: (i) => navigationShell.goBranch(i, initialLocation: i == navigationShell.currentIndex),
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.dashboard_outlined),
            selectedIcon: const Icon(Icons.dashboard_rounded),
            label: strings.t('tab_overview'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.work_outline_rounded),
            selectedIcon: const Icon(Icons.work_rounded),
            label: strings.t('tab_jobs'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.people_outline_rounded),
            selectedIcon: const Icon(Icons.people_rounded),
            label: strings.t('tab_applicants'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.event_available_outlined),
            selectedIcon: const Icon(Icons.event_available_rounded),
            label: strings.t('tab_interviews'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.more_horiz_rounded),
            selectedIcon: const Icon(Icons.menu_rounded),
            label: strings.t('tab_more'),
          ),
        ],
      ),
    );
  }
}
