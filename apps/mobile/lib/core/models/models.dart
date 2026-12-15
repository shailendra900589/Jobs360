enum AppMode { candidate, recruiter }

class OrgMembershipSummary {
  const OrgMembershipSummary({
    required this.orgId,
    required this.membershipId,
    required this.displayName,
    required this.slug,
    required this.orgType,
    required this.orgStatus,
    required this.roles,
    required this.isOrgOwner,
    this.verificationScope,
    this.allowedBranchIds,
  });

  final String orgId;
  final String membershipId;
  final String displayName;
  final String slug;
  final String orgType;
  final String orgStatus;
  final List<String> roles;
  final bool isOrgOwner;
  final String? verificationScope;
  final List<String>? allowedBranchIds;

  bool get isVerified => orgStatus == 'VERIFIED';

  factory OrgMembershipSummary.fromJson(Map<String, dynamic> j) => OrgMembershipSummary(
        orgId: (j['org_id'] ?? j['id'] ?? '').toString(),
        membershipId: (j['membership_id'] ?? '').toString(),
        displayName: (j['display_name'] ?? 'Organization').toString(),
        slug: (j['slug'] ?? '').toString(),
        orgType: (j['org_type'] ?? j['type'] ?? 'COMPANY').toString(),
        orgStatus: (j['org_status'] ?? j['status'] ?? 'UNVERIFIED').toString(),
        verificationScope: j['verification_scope']?.toString(),
        roles: (j['roles'] as List<dynamic>? ?? const []).map((e) => e.toString()).toList(),
        isOrgOwner: j['is_org_owner'] == true ||
            (j['roles'] as List<dynamic>? ?? const []).contains('ORG_OWNER'),
        allowedBranchIds: j['allowed_branch_ids'] == null
            ? null
            : (j['allowed_branch_ids'] as List<dynamic>).map((e) => e.toString()).toList(),
      );
}

class ProfileSummary {
  const ProfileSummary({
    required this.userId,
    required this.displayName,
    required this.discoverability,
    required this.status,
    required this.platformRole,
    required this.onboardingCompleted,
    this.headline,
    this.cityName,
    this.cityNameHi,
  });

  final String userId;
  final String displayName;
  final String? headline;
  final String? cityName;
  final String? cityNameHi;
  final String discoverability;
  final String status;
  final String platformRole;
  final bool onboardingCompleted;

  factory ProfileSummary.fromJson(Map<String, dynamic> j) => ProfileSummary(
        userId: (j['user_id'] ?? j['id'] ?? '').toString(),
        displayName: (j['display_name'] ?? 'Candidate').toString(),
        headline: j['headline']?.toString(),
        cityName: j['city_name']?.toString(),
        cityNameHi: j['city_name_hi']?.toString(),
        discoverability: (j['discoverability'] ?? 'PRIVATE').toString(),
        status: (j['status'] ?? 'ACTIVE').toString(),
        platformRole: (j['platform_role'] ?? 'USER').toString(),
        onboardingCompleted: j['onboarding_completed'] == true,
      );
}

class BootstrapCounts {
  const BootstrapCounts({
    this.unreadNotifications = 0,
    this.recentConversations = 0,
    this.pendingInvites = 0,
    this.pendingOffers = 0,
    this.pendingJoiningConfirmations = 0,
  });

  final int unreadNotifications;
  final int recentConversations;
  final int pendingInvites;
  final int pendingOffers;
  final int pendingJoiningConfirmations;

  int get activityBadge => pendingOffers + pendingJoiningConfirmations;
  int get inboxBadge => pendingInvites + recentConversations;

  factory BootstrapCounts.fromJson(Map<String, dynamic>? j) => BootstrapCounts(
        unreadNotifications: (j?['unread_notifications'] as num?)?.toInt() ?? 0,
        recentConversations: (j?['recent_conversations'] as num?)?.toInt() ?? 0,
        pendingInvites: (j?['pending_invites'] as num?)?.toInt() ?? 0,
        pendingOffers: (j?['pending_offers'] as num?)?.toInt() ?? 0,
        pendingJoiningConfirmations: (j?['pending_joining_confirmations'] as num?)?.toInt() ?? 0,
      );
}

class MobileBootstrap {
  const MobileBootstrap({
    required this.profile,
    required this.allowedModes,
    required this.organizations,
    required this.locale,
    required this.counts,
    required this.featureFlags,
    this.selectedOrgId,
  });

  final ProfileSummary profile;
  final List<AppMode> allowedModes;
  final List<OrgMembershipSummary> organizations;
  final String? selectedOrgId;
  final String locale;
  final BootstrapCounts counts;
  final Map<String, dynamic> featureFlags;

  bool get canUseRecruiterMode =>
      allowedModes.contains(AppMode.recruiter) && organizations.isNotEmpty;

  factory MobileBootstrap.fromJson(Map<String, dynamic> j) {
    final modesRaw = (j['allowed_modes'] as List<dynamic>? ?? const ['CANDIDATE']);
    final modes = modesRaw
        .map((m) => m.toString() == 'RECRUITER' ? AppMode.recruiter : AppMode.candidate)
        .toList();
    return MobileBootstrap(
      profile: ProfileSummary.fromJson(Map<String, dynamic>.from(j['profile_summary'] as Map? ?? {})),
      allowedModes: modes,
      organizations: (j['organizations'] as List<dynamic>? ?? const [])
          .whereType<Map>()
          .map((e) => OrgMembershipSummary.fromJson(Map<String, dynamic>.from(e)))
          .toList(),
      selectedOrgId: j['selected_org_id']?.toString(),
      locale: j['locale']?.toString() == 'hi' ? 'hi' : 'en',
      counts: BootstrapCounts.fromJson(
        j['counts'] is Map ? Map<String, dynamic>.from(j['counts'] as Map) : null,
      ),
      featureFlags: Map<String, dynamic>.from(j['feature_flags'] as Map? ?? {}),
    );
  }
}

class JobSummary {
  const JobSummary({
    required this.id,
    required this.publicSlug,
    required this.title,
    required this.hiringOrgName,
    required this.hiringOrgStatus,
    this.versionId,
    this.versionNo,
    this.titleHi,
    this.hiringOrgSlug,
    this.hiringOrgId,
    this.postedByAgency = false,
    this.postingOrgName,
    this.fixedPayMinMinor,
    this.fixedPayMaxMinor,
    this.payPeriod,
    this.payBasis,
    this.incentiveDetails,
    this.shiftType,
    this.shiftDetails,
    this.weeklyOffs,
    this.workMode,
    this.employmentType,
    this.applyMode,
    this.openings,
    this.isSponsored = false,
    this.status = 'PUBLISHED',
    this.lastReconfirmedAt,
    this.expiresAt,
    this.cityName,
    this.localityName,
    this.distanceKm,
    this.estimatedCommuteMin,
    this.fitScorePct,
    this.raw = const {},
  });

  final String id;
  final String publicSlug;
  final String? versionId;
  final int? versionNo;
  final String title;
  final String? titleHi;
  final String hiringOrgName;
  final String? hiringOrgSlug;
  final String? hiringOrgId;
  final String hiringOrgStatus;
  final bool postedByAgency;
  final String? postingOrgName;
  final num? fixedPayMinMinor;
  final num? fixedPayMaxMinor;
  final String? payPeriod;
  final String? payBasis;
  final String? incentiveDetails;
  final String? shiftType;
  final String? shiftDetails;
  final String? weeklyOffs;
  final String? workMode;
  final String? employmentType;
  final String? applyMode;
  final int? openings;
  final bool isSponsored;
  final String status;
  final String? lastReconfirmedAt;
  final String? expiresAt;
  final String? cityName;
  final String? localityName;
  final double? distanceKm;
  final int? estimatedCommuteMin;
  final int? fitScorePct;
  final Map<String, dynamic> raw;

  bool get isVerified => hiringOrgStatus == 'VERIFIED';
  bool get isResumeRequired => applyMode == 'RESUME_REQUIRED';
  bool get isExpired {
    if (status == 'EXPIRED' || status == 'CLOSED' || status == 'SUSPENDED') return true;
    if (expiresAt == null) return false;
    final dt = DateTime.tryParse(expiresAt!);
    return dt != null && dt.isBefore(DateTime.now());
  }

  String localizedTitle(String locale) =>
      locale == 'hi' && titleHi != null && titleHi!.trim().isNotEmpty ? titleHi! : title;

  factory JobSummary.fromJson(Map<String, dynamic> j) {
    final site = j['primary_site'] is Map ? Map<String, dynamic>.from(j['primary_site'] as Map) : null;
    final commute = j['commute_fit'] is Map ? Map<String, dynamic>.from(j['commute_fit'] as Map) : null;
    final fit = j['fit_explanation'] is Map ? Map<String, dynamic>.from(j['fit_explanation'] as Map) : null;
    return JobSummary(
      id: (j['id'] ?? '').toString(),
      publicSlug: (j['public_slug'] ?? j['id'] ?? '').toString(),
      versionId: (j['version_id'] ?? j['live_version_id'])?.toString(),
      versionNo: (j['version_no'] as num?)?.toInt(),
      title: (j['title'] ?? 'Job Listing').toString(),
      titleHi: j['title_hi']?.toString(),
      hiringOrgName: (j['hiring_org_name'] ?? j['org_name'] ?? 'Employer').toString(),
      hiringOrgSlug: j['hiring_org_slug']?.toString(),
      hiringOrgId: j['hiring_org_id']?.toString(),
      hiringOrgStatus: (j['hiring_org_status'] ?? j['org_status'] ?? '').toString(),
      postedByAgency: j['posted_by_agency'] == true,
      postingOrgName: j['posting_org_name']?.toString(),
      fixedPayMinMinor: j['fixed_pay_min_minor'] as num?,
      fixedPayMaxMinor: j['fixed_pay_max_minor'] as num?,
      payPeriod: j['pay_period']?.toString(),
      payBasis: j['pay_basis']?.toString(),
      incentiveDetails: j['incentive_details']?.toString(),
      shiftType: j['shift_type']?.toString(),
      shiftDetails: j['shift_details']?.toString(),
      weeklyOffs: j['weekly_offs']?.toString(),
      workMode: j['work_mode']?.toString(),
      employmentType: j['employment_type']?.toString(),
      applyMode: j['apply_mode']?.toString(),
      openings: (j['openings'] as num?)?.toInt(),
      isSponsored: j['is_sponsored'] == true,
      status: (j['status'] ?? 'PUBLISHED').toString(),
      lastReconfirmedAt: j['last_reconfirmed_at']?.toString(),
      expiresAt: j['expires_at']?.toString(),
      cityName: (site?['city_name'] ?? j['city_name'])?.toString(),
      localityName: (site?['locality_name'] ?? j['locality_name'])?.toString(),
      distanceKm: (commute?['distance_km'] as num?)?.toDouble(),
      estimatedCommuteMin: (commute?['estimated_minutes'] as num?)?.toInt(),
      fitScorePct: (fit?['score_pct'] as num?)?.toInt(),
      raw: j,
    );
  }
}

class RecruiterOverviewData {
  const RecruiterOverviewData({
    required this.organization,
    required this.branches,
    required this.metrics,
    required this.branchCampaigns,
    required this.overdueActions,
    required this.joiningDisputes,
    required this.webHandoffs,
  });

  final Map<String, dynamic> organization;
  final List<Map<String, dynamic>> branches;
  final Map<String, dynamic> metrics;
  final List<Map<String, dynamic>> branchCampaigns;
  final List<Map<String, dynamic>> overdueActions;
  final List<Map<String, dynamic>> joiningDisputes;
  final Map<String, dynamic> webHandoffs;

  int get approvedTarget => (metrics['approved_target'] as num?)?.toInt() ?? 0;
  int get pendingJoining => (metrics['pending_joining'] as num?)?.toInt() ?? 0;
  int get verifiedJoins => (metrics['verified_joins'] as num?)?.toInt() ?? 0;
  int get activeJobs => (metrics['active_jobs'] as num?)?.toInt() ?? 0;
  int get openApplicants => (metrics['open_applicants'] as num?)?.toInt() ?? 0;
  int get upcomingInterviews => (metrics['upcoming_interviews'] as num?)?.toInt() ?? 0;

  factory RecruiterOverviewData.fromJson(Map<String, dynamic> j) => RecruiterOverviewData(
        organization: Map<String, dynamic>.from(j['organization'] as Map? ?? {}),
        branches: (j['branches'] as List<dynamic>? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList(),
        metrics: Map<String, dynamic>.from(j['metrics'] as Map? ?? {}),
        branchCampaigns: (j['branch_campaigns'] as List<dynamic>? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList(),
        overdueActions: (j['overdue_actions'] as List<dynamic>? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList(),
        joiningDisputes: (j['joining_disputes'] as List<dynamic>? ?? const [])
            .whereType<Map>()
            .map((e) => Map<String, dynamic>.from(e))
            .toList(),
        webHandoffs: Map<String, dynamic>.from(j['web_handoffs'] as Map? ?? {}),
      );
}
