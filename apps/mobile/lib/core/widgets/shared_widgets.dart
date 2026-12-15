import 'package:material_ui/material_ui.dart';
import '../l10n/app_strings.dart';
import '../models/models.dart';
import '../theme/app_theme.dart';

class OfflineBanner extends StatelessWidget {
  const OfflineBanner({super.key, required this.strings});
  final AppStrings strings;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Semantics(
      liveRegion: true,
      label: strings.t('offline_banner'),
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        color: cs.secondaryContainer,
        child: Row(
          children: [
            Icon(Icons.cloud_off_rounded, size: 18, color: cs.onSecondaryContainer),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                strings.t('offline_banner'),
                style: Theme.of(context).textTheme.bodySmall?.copyWith(
                      color: cs.onSecondaryContainer,
                      fontWeight: FontWeight.w600,
                    ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class VerifiedBadge extends StatelessWidget {
  const VerifiedBadge({super.key, required this.label});
  final String label;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: cs.primaryContainer,
        borderRadius: BorderRadius.circular(8),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.verified_rounded, size: 14, color: cs.onPrimaryContainer),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              label,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: cs.onPrimaryContainer,
                    fontWeight: FontWeight.w700,
                  ),
            ),
          ),
        ],
      ),
    );
  }
}

class SalaryShiftChips extends StatelessWidget {
  const SalaryShiftChips({
    super.key,
    required this.job,
    required this.strings,
  });

  final JobSummary job;
  final AppStrings strings;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final payText = AppStrings.formatPayRange(job.fixedPayMinMinor, job.fixedPayMaxMinor, job.payPeriod);

    return Wrap(
      spacing: 6,
      runSpacing: 6,
      children: [
        _pill(
          context,
          icon: Icons.currency_rupee_rounded,
          label: payText,
          bg: cs.secondaryContainer,
          fg: cs.onSecondaryContainer,
          tabular: true,
        ),
        if (job.shiftType != null)
          _pill(
            context,
            icon: Icons.schedule_rounded,
            label: job.shiftDetails?.isNotEmpty == true ? job.shiftDetails! : job.shiftType!,
            bg: cs.surfaceContainerHighest.withValues(alpha: 0.45),
            fg: cs.onSurface,
          ),
        if (job.workMode != null)
          _pill(
            context,
            icon: Icons.work_outline_rounded,
            label: job.workMode!,
            bg: cs.surfaceContainerHighest.withValues(alpha: 0.45),
            fg: cs.onSurface,
          ),
        _pill(
          context,
          icon: job.isResumeRequired ? Icons.description_outlined : Icons.flash_on_rounded,
          label: job.isResumeRequired ? strings.t('resume_required') : strings.t('resume_optional'),
          bg: job.isResumeRequired
              ? cs.surfaceContainerHighest.withValues(alpha: 0.45)
              : cs.primaryContainer,
          fg: job.isResumeRequired ? cs.onSurface : cs.onPrimaryContainer,
        ),
      ],
    );
  }

  Widget _pill(
    BuildContext context, {
    required IconData icon,
    required String label,
    required Color bg,
    required Color fg,
    bool tabular = false,
  }) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(8)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 13, color: fg),
          const SizedBox(width: 4),
          Flexible(
            child: Text(
              label,
              maxLines: 2,
              overflow: TextOverflow.ellipsis,
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: fg,
                    fontWeight: FontWeight.w600,
                    fontFeatures: tabular ? const [FontFeature.tabularFigures()] : null,
                  ),
            ),
          ),
        ],
      ),
    );
  }
}

class JobCard extends StatelessWidget {
  const JobCard({
    super.key,
    required this.job,
    required this.locale,
    required this.strings,
    required this.onTap,
    this.isSaved = false,
    this.isCompared = false,
    this.onToggleSave,
    this.onToggleCompare,
  });

  final JobSummary job;
  final String locale;
  final AppStrings strings;
  final VoidCallback onTap;
  final bool isSaved;
  final bool isCompared;
  final VoidCallback? onToggleSave;
  final VoidCallback? onToggleCompare;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final locationParts = [
      if (job.localityName != null && job.localityName!.isNotEmpty) job.localityName!,
      if (job.cityName != null && job.cityName!.isNotEmpty) job.cityName!,
    ];

    return Semantics(
      button: true,
      label: '${job.localizedTitle(locale)}, ${job.hiringOrgName}',
      child: Card(
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            job.localizedTitle(locale),
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                          const SizedBox(height: 3),
                          Text(
                            job.hiringOrgName,
                            style: Theme.of(context).textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w600),
                          ),
                        ],
                      ),
                    ),
                    if (onToggleSave != null)
                      IconButton(
                        tooltip: isSaved ? 'Remove saved job' : 'Save job',
                        constraints: const BoxConstraints(minWidth: 44, minHeight: 44),
                        icon: Icon(
                          isSaved ? Icons.bookmark_rounded : Icons.bookmark_border_rounded,
                          color: isSaved ? cs.primary : cs.onSurfaceVariant,
                        ),
                        onPressed: onToggleSave,
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: [
                    if (job.isVerified) VerifiedBadge(label: strings.t('verified_employer')),
                    if (job.isExpired)
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                        decoration: BoxDecoration(
                          color: cs.errorContainer,
                          borderRadius: BorderRadius.circular(8),
                        ),
                        child: Text(
                          strings.t('expired_job'),
                          style: Theme.of(context).textTheme.labelSmall?.copyWith(color: cs.onErrorContainer),
                        ),
                      ),
                    if (job.isSponsored)
                      Text('Sponsored', style: Theme.of(context).textTheme.labelSmall),
                    if (job.postedByAgency && job.postingOrgName != null)
                      Text('via ${job.postingOrgName}', style: Theme.of(context).textTheme.labelSmall),
                  ],
                ),
                const SizedBox(height: 10),
                SalaryShiftChips(job: job, strings: strings),
                const SizedBox(height: 10),
                Row(
                  children: [
                    if (locationParts.isNotEmpty) ...[
                      Icon(Icons.location_on_outlined, size: 15, color: cs.onSurfaceVariant),
                      const SizedBox(width: 4),
                      Expanded(
                        child: Text(
                          locationParts.join(', '),
                          overflow: TextOverflow.ellipsis,
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ),
                    ] else
                      const Spacer(),
                    if (job.distanceKm != null)
                      Padding(
                        padding: const EdgeInsets.only(left: 8),
                        child: Text(
                          '~${job.distanceKm!.toStringAsFixed(1)} km${job.estimatedCommuteMin != null ? ' • ${job.estimatedCommuteMin}m' : ''}',
                          style: Theme.of(context).textTheme.labelSmall?.copyWith(
                                color: cs.primary,
                                fontFeatures: const [FontFeature.tabularFigures()],
                              ),
                        ),
                      ),
                  ],
                ),
                if (job.lastReconfirmedAt != null || onToggleCompare != null) ...[
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      if (job.lastReconfirmedAt != null)
                        Expanded(
                          child: Text(
                            'Reconfirmed ${AppStrings.formatDateShort(job.lastReconfirmedAt)}',
                            style: Theme.of(context).textTheme.labelSmall,
                            overflow: TextOverflow.ellipsis,
                          ),
                        )
                      else
                        const Spacer(),
                      if (onToggleCompare != null)
                        TextButton.icon(
                          style: TextButton.styleFrom(
                            minimumSize: const Size(44, 36),
                            padding: const EdgeInsets.symmetric(horizontal: 8),
                          ),
                          onPressed: onToggleCompare,
                          icon: Icon(
                            isCompared ? Icons.check_box_rounded : Icons.compare_arrows_rounded,
                            size: 16,
                          ),
                          label: Text(strings.t('compare')),
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class RecruiterSummaryCard extends StatelessWidget {
  const RecruiterSummaryCard({
    super.key,
    required this.label,
    required this.value,
    required this.icon,
    this.accentColor,
    this.subtitle,
  });

  final String label;
  final String value;
  final IconData icon;
  final Color? accentColor;
  final String? subtitle;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final color = accentColor ?? cs.primary;
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              children: [
                Icon(icon, size: 18, color: color),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    label,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.labelMedium?.copyWith(color: cs.onSurfaceVariant),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 8),
            Text(
              value,
              style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                    color: color,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
            ),
            if (subtitle != null) ...[
              const SizedBox(height: 2),
              Text(subtitle!, style: Theme.of(context).textTheme.labelSmall),
            ],
          ],
        ),
      ),
    );
  }
}

class StatusTimeline extends StatelessWidget {
  const StatusTimeline({
    super.key,
    required this.steps,
    required this.currentStep,
  });

  final List<String> steps;
  final String currentStep;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    final activeIdx = steps.indexOf(currentStep);
    return Wrap(
      spacing: 6,
      runSpacing: 6,
      children: [
        for (int i = 0; i < steps.length; i++)
          Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
            decoration: BoxDecoration(
              color: i == activeIdx
                  ? cs.primary
                  : (activeIdx >= 0 && i < activeIdx)
                      ? cs.primaryContainer
                      : cs.surfaceContainerHighest.withValues(alpha: 0.4),
              borderRadius: BorderRadius.circular(8),
            ),
            child: Text(
              steps[i].replaceAll('_', ' '),
              style: Theme.of(context).textTheme.labelSmall?.copyWith(
                    color: i == activeIdx
                        ? cs.onPrimary
                        : (activeIdx >= 0 && i < activeIdx)
                            ? cs.onPrimaryContainer
                            : cs.onSurfaceVariant,
                    fontWeight: i == activeIdx ? FontWeight.w700 : FontWeight.w500,
                  ),
            ),
          ),
      ],
    );
  }
}

class StickyActionBar extends StatelessWidget {
  const StickyActionBar({super.key, required this.child});
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return SafeArea(
      top: false,
      child: Container(
        padding: const EdgeInsets.fromLTRB(16, 10, 16, 12),
        decoration: BoxDecoration(
          color: cs.surface,
          border: Border(top: BorderSide(color: cs.outline)),
        ),
        child: child,
      ),
    );
  }
}

class AccessibleStateView extends StatelessWidget {
  const AccessibleStateView({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.actionLabel,
    this.onAction,
    this.isLoading = false,
  });

  final IconData icon;
  final String title;
  final String message;
  final String? actionLabel;
  final VoidCallback? onAction;
  final bool isLoading;

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (isLoading)
              const CircularProgressIndicator()
            else
              Icon(icon, size: 44, color: cs.primary),
            const SizedBox(height: 14),
            Text(title, textAlign: TextAlign.center, style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 6),
            Text(message, textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
            if (actionLabel != null && onAction != null) ...[
              const SizedBox(height: 16),
              FilledButton(onPressed: onAction, child: Text(actionLabel!)),
            ],
          ],
        ),
      ),
    );
  }
}

/// Amber highlight banner for warnings, changed terms, or pending backend features.
class HighlightNoticeCard extends StatelessWidget {
  const HighlightNoticeCard({
    super.key,
    required this.icon,
    required this.title,
    required this.body,
    this.action,
  });

  final IconData icon;
  final String title;
  final String body;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final bg = isDark ? AppColors.darkAmberBg : AppColors.amberHighlight;
    final fg = isDark ? AppColors.darkAmberText : AppColors.amberText;

    return Semantics(
      liveRegion: true,
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: bg,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: fg.withValues(alpha: 0.25)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(icon, size: 20, color: fg),
                const SizedBox(width: 8),
                Expanded(
                  child: Text(
                    title,
                    style: Theme.of(context).textTheme.titleSmall?.copyWith(color: fg, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 6),
            Text(body, style: Theme.of(context).textTheme.bodySmall?.copyWith(color: fg)),
            if (action != null) ...[
              const SizedBox(height: 10),
              action!,
            ],
          ],
        ),
      ),
    );
  }
}
