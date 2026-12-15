import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/models/models.dart';
import '../auth/auth_controller.dart';

/// All recruiter providers watch `session.selectedOrgId` and `session.orgSwitchVersion`.
/// Switching orgs or losing recruiter access immediately invalidates every recruiter provider.
/// Recruiter records are NEVER stored in persistent offline caches.

final recruiterOverviewProvider = FutureProvider<RecruiterOverviewData?>((ref) async {
  final session = ref.watch(sessionProvider);
  final orgId = session.selectedOrgId;
  if (!session.isAuthenticated || !session.canAccessRecruiter || orgId == null) return null;

  final api = ref.watch(apiClientProvider);
  final data = await api.get<Map<String, dynamic>>(
    '/mobile/recruiter/overview',
    query: {'org_id': orgId},
    screen: 'recruiter_overview',
    scopedToOrg: true,
    expectedOrgId: orgId,
  );
  return RecruiterOverviewData.fromJson(Map<String, dynamic>.from(data));
});

final recruiterJobsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  final orgId = session.selectedOrgId;
  if (!session.isAuthenticated || !session.canAccessRecruiter || orgId == null) return [];

  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>(
    '/organizations/$orgId/jobs',
    screen: 'recruiter_jobs',
    scopedToOrg: true,
    expectedOrgId: orgId,
  );
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final recruiterApplicantsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  final orgId = session.selectedOrgId;
  if (!session.isAuthenticated || !session.canAccessRecruiter || orgId == null) return [];

  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>(
    '/organizations/$orgId/applications',
    screen: 'recruiter_applicants',
    scopedToOrg: true,
    expectedOrgId: orgId,
  );
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final recruiterSlotsProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  final orgId = session.selectedOrgId;
  if (!session.isAuthenticated || !session.canAccessRecruiter || orgId == null) return [];

  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>(
    '/organizations/$orgId/interview-slots',
    screen: 'recruiter_interviews',
    scopedToOrg: true,
    expectedOrgId: orgId,
  );
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});

final recruiterJoiningQueueProvider = FutureProvider<List<Map<String, dynamic>>>((ref) async {
  final session = ref.watch(sessionProvider);
  final orgId = session.selectedOrgId;
  if (!session.isAuthenticated || !session.canAccessRecruiter || orgId == null) return [];

  final api = ref.watch(apiClientProvider);
  final res = await api.get<Map<String, dynamic>>(
    '/organizations/$orgId/joining-cases',
    screen: 'recruiter_joining',
    scopedToOrg: true,
    expectedOrgId: orgId,
  );
  return (res['items'] as List<dynamic>? ?? const [])
      .whereType<Map>()
      .map((e) => Map<String, dynamic>.from(e))
      .toList();
});
