import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import '../../core/models/models.dart';
import '../../core/network/api_client.dart';
import '../../core/network/connectivity_service.dart';
import '../../core/network/request_metrics.dart';
import '../../core/widgets/shared_widgets.dart';
import '../auth/auth_controller.dart';
import 'candidate_providers.dart';

class ProfileScreen extends ConsumerStatefulWidget {
  const ProfileScreen({super.key});

  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  Future<void> _editProfileDialog(Map<String, dynamic> profile) async {
    final nameCtrl = TextEditingController(text: profile['display_name']?.toString() ?? '');
    final headlineCtrl = TextEditingController(text: profile['headline']?.toString() ?? '');
    final summaryCtrl = TextEditingController(text: profile['summary']?.toString() ?? '');
    final monthsCtrl = TextEditingController(text: (profile['years_equivalent_months'] ?? 0).toString());
    String? selectedCityId = profile['current_city_id']?.toString();

    List<Map<String, dynamic>> cities = [];
    try {
      final cityRes = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/taxonomy/cities',
            screen: 'profile_cities',
          );
      cities = (cityRes['cities'] as List<dynamic>? ?? const [])
          .whereType<Map>()
          .map((e) => Map<String, dynamic>.from(e))
          .toList();
    } catch (_) {}

    if (!mounted) return;
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocalState) => AlertDialog(
          title: const Text('Edit Personal Profile'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                TextField(controller: nameCtrl, decoration: const InputDecoration(labelText: 'Full Name *')),
                const SizedBox(height: 10),
                TextField(
                  controller: headlineCtrl,
                  decoration: const InputDecoration(labelText: 'Headline (e.g. Hindi Telecaller, 2 yrs)'),
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: monthsCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Total Experience (Months)'),
                ),
                if (cities.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String?>(
                    initialValue: cities.any((c) => c['id']?.toString() == selectedCityId) ? selectedCityId : null,
                    decoration: const InputDecoration(labelText: 'Current City'),
                    items: [
                      const DropdownMenuItem<String?>(value: null, child: Text('Not selected')),
                      ...cities.map(
                        (c) => DropdownMenuItem<String?>(
                          value: c['id']?.toString(),
                          child: Text(c['name']?.toString() ?? ''),
                        ),
                      ),
                    ],
                    onChanged: (v) => setLocalState(() => selectedCityId = v),
                  ),
                ],
                const SizedBox(height: 10),
                TextField(
                  controller: summaryCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(labelText: 'Professional Summary'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                final cleanName = nameCtrl.text.trim();
                if (cleanName.isEmpty) return;
                await ref.read(apiClientProvider).patch(
                  '/me',
                  data: {
                    'display_name': cleanName,
                    'headline': headlineCtrl.text.trim(),
                    'summary': summaryCtrl.text.trim(),
                    'current_city_id': selectedCityId,
                  },
                  screen: 'profile_edit',
                );
                await ref.read(apiClientProvider).patch(
                  '/me/candidate-profile',
                  data: {
                    'display_name': cleanName,
                    'headline': headlineCtrl.text.trim(),
                    'summary': summaryCtrl.text.trim(),
                    'years_equivalent_months': int.tryParse(monthsCtrl.text.trim()) ?? 0,
                    'current_city_id': ?selectedCityId,
                  },
                  screen: 'profile_edit',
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
    monthsCtrl.dispose();
    if (saved == true) {
      ref.invalidate(candidateProfileProvider);
      await ref.read(sessionProvider.notifier).refreshBootstrap(screen: 'profile_refresh');
    }
  }

  Future<void> _editSkillsAndRolesDialog(
    List<Map> currentSkills,
    List<Map> currentRoles,
  ) async {
    Map<String, dynamic> taxonomy = {};
    try {
      taxonomy = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/taxonomy/roles',
            screen: 'profile_taxonomy',
          );
    } catch (_) {}

    final allSkills = (taxonomy['skills'] as List<dynamic>? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    final allRoles = (taxonomy['roles'] as List<dynamic>? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();

    final selectedSkillIds = currentSkills.map((s) => s['skill_id'].toString()).toSet();
    final selectedRoleIds = currentRoles.map((r) => r['role_id'].toString()).toSet();

    if (!mounted) return;
    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocalState) => AlertDialog(
          title: const Text('Edit Skills & Desired Roles'),
          content: SizedBox(
            width: 360,
            child: SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  Text('Skills (${selectedSkillIds.length})', style: Theme.of(ctx).textTheme.titleSmall),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: allSkills.map((sk) {
                      final id = sk['id'].toString();
                      final isSelected = selectedSkillIds.contains(id);
                      return FilterChip(
                        label: Text(sk['label_en']?.toString() ?? ''),
                        selected: isSelected,
                        onSelected: (v) {
                          setLocalState(() {
                            if (v) {
                              selectedSkillIds.add(id);
                            } else {
                              selectedSkillIds.remove(id);
                            }
                          });
                        },
                      );
                    }).toList(),
                  ),
                  const Divider(height: 22),
                  Text('Desired Roles (${selectedRoleIds.length})', style: Theme.of(ctx).textTheme.titleSmall),
                  const SizedBox(height: 6),
                  Wrap(
                    spacing: 6,
                    runSpacing: 6,
                    children: allRoles.map((rl) {
                      final id = rl['id'].toString();
                      final isSelected = selectedRoleIds.contains(id);
                      return FilterChip(
                        label: Text(rl['label_en']?.toString() ?? ''),
                        selected: isSelected,
                        onSelected: (v) {
                          setLocalState(() {
                            if (v) {
                              selectedRoleIds.add(id);
                            } else {
                              selectedRoleIds.remove(id);
                            }
                          });
                        },
                      );
                    }).toList(),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                await ref.read(apiClientProvider).patch(
                  '/me/candidate-profile',
                  data: {
                    'skill_ids': selectedSkillIds.toList(),
                    'desired_role_ids': selectedRoleIds.toList(),
                  },
                  screen: 'profile_skills_save',
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (saved == true) {
      ref.invalidate(candidateProfileProvider);
    }
  }

  Future<void> _addExperienceDialog(List<Map> existingExp) async {
    final roleCtrl = TextEditingController();
    final employerCtrl = TextEditingController();
    final startCtrl = TextEditingController(text: '2024-01-01');
    final endCtrl = TextEditingController();
    final summaryCtrl = TextEditingController();

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Add Work Experience'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(controller: roleCtrl, decoration: const InputDecoration(labelText: 'Job Role / Title *')),
              const SizedBox(height: 8),
              TextField(controller: employerCtrl, decoration: const InputDecoration(labelText: 'Company / Employer *')),
              const SizedBox(height: 8),
              TextField(controller: startCtrl, decoration: const InputDecoration(labelText: 'Start Date (YYYY-MM-DD) *')),
              const SizedBox(height: 8),
              TextField(controller: endCtrl, decoration: const InputDecoration(labelText: 'End Date (optional, YYYY-MM-DD)')),
              const SizedBox(height: 8),
              TextField(controller: summaryCtrl, maxLines: 2, decoration: const InputDecoration(labelText: 'Key Responsibilities')),
            ],
          ),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              if (roleCtrl.text.trim().isEmpty || employerCtrl.text.trim().isEmpty || startCtrl.text.trim().isEmpty) {
                return;
              }
              final next = [
                ...existingExp.map((e) => {
                      'employer_text': e['employer_text'],
                      'role_text': e['role_text'],
                      'start_date': e['start_date'].toString().substring(0, 10),
                      'end_date': e['end_date']?.toString().substring(0, 10),
                      'summary': e['summary'] ?? '',
                    }),
                {
                  'employer_text': employerCtrl.text.trim(),
                  'role_text': roleCtrl.text.trim(),
                  'start_date': startCtrl.text.trim(),
                  'end_date': endCtrl.text.trim().isEmpty ? null : endCtrl.text.trim(),
                  'summary': summaryCtrl.text.trim(),
                },
              ];
              await ref.read(apiClientProvider).patch(
                '/me/candidate-profile',
                data: {'experience': next},
                screen: 'profile_exp_add',
              );
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Add'),
          ),
        ],
      ),
    );
    roleCtrl.dispose();
    employerCtrl.dispose();
    startCtrl.dispose();
    endCtrl.dispose();
    summaryCtrl.dispose();
    if (saved == true) ref.invalidate(candidateProfileProvider);
  }

  Future<void> _addEducationDialog(List<Map> existingEdu) async {
    String level = 'Graduate';
    final qualCtrl = TextEditingController();
    final instCtrl = TextEditingController();
    final yearCtrl = TextEditingController(text: '2024');

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocalState) => AlertDialog(
          title: const Text('Add Education'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: level,
                  decoration: const InputDecoration(labelText: 'Level'),
                  items: const ['10th', '12th', 'Diploma / ITI', 'Graduate', 'Postgraduate', 'Certification']
                      .map((l) => DropdownMenuItem(value: l, child: Text(l)))
                      .toList(),
                  onChanged: (v) => setLocalState(() => level = v ?? 'Graduate'),
                ),
                const SizedBox(height: 8),
                TextField(controller: qualCtrl, decoration: const InputDecoration(labelText: 'Degree / Qualification *')),
                const SizedBox(height: 8),
                TextField(controller: instCtrl, decoration: const InputDecoration(labelText: 'School / College *')),
                const SizedBox(height: 8),
                TextField(
                  controller: yearCtrl,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Completion Year (e.g. 2023)'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                if (qualCtrl.text.trim().isEmpty || instCtrl.text.trim().isEmpty) return;
                final next = [
                  ...existingEdu.map((ed) => {
                        'level': ed['level'],
                        'institution': ed['institution'],
                        'qualification': ed['qualification'],
                        'completion_year': ed['completion_year'],
                      }),
                  {
                    'level': level,
                    'institution': instCtrl.text.trim(),
                    'qualification': qualCtrl.text.trim(),
                    'completion_year': int.tryParse(yearCtrl.text.trim()),
                  },
                ];
                await ref.read(apiClientProvider).patch(
                  '/me/candidate-profile',
                  data: {'education': next},
                  screen: 'profile_edu_add',
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Add'),
            ),
          ],
        ),
      ),
    );
    qualCtrl.dispose();
    instCtrl.dispose();
    yearCtrl.dispose();
    if (saved == true) ref.invalidate(candidateProfileProvider);
  }

  Future<void> _addLanguageDialog(List<Map> existingLangs) async {
    Map<String, dynamic> taxonomy = {};
    try {
      taxonomy = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/taxonomy/roles',
            screen: 'profile_langs',
          );
    } catch (_) {}
    final allLangs = (taxonomy['languages'] as List<dynamic>? ?? const [])
        .whereType<Map>()
        .map((e) => Map<String, dynamic>.from(e))
        .toList();
    if (allLangs.isEmpty || !mounted) return;

    String langCode = allLangs.first['code'].toString();
    String proficiency = 'CONVERSATIONAL';

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocalState) => AlertDialog(
          title: const Text('Add Language'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                initialValue: langCode,
                decoration: const InputDecoration(labelText: 'Language'),
                items: allLangs
                    .map((l) => DropdownMenuItem(value: l['code'].toString(), child: Text('${l['label']} (${l['label_hi']})')))
                    .toList(),
                onChanged: (v) => setLocalState(() => langCode = v ?? langCode),
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: proficiency,
                decoration: const InputDecoration(labelText: 'Proficiency'),
                items: const ['BASIC', 'CONVERSATIONAL', 'FLUENT', 'NATIVE']
                    .map((p) => DropdownMenuItem(value: p, child: Text(p)))
                    .toList(),
                onChanged: (v) => setLocalState(() => proficiency = v ?? 'CONVERSATIONAL'),
              ),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                final existingMap = {
                  for (final l in existingLangs) l['language_code'].toString(): l['proficiency'].toString(),
                };
                existingMap[langCode] = proficiency;
                await ref.read(apiClientProvider).patch(
                  '/me/candidate-profile',
                  data: {
                    'languages': existingMap.entries.map((e) => {'code': e.key, 'proficiency': e.value}).toList(),
                  },
                  screen: 'profile_lang_add',
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Save'),
            ),
          ],
        ),
      ),
    );
    if (saved == true) ref.invalidate(candidateProfileProvider);
  }

  Future<void> _generateProfessionalResumeDialog(Map<String, dynamic> profile) async {
    String template = 'MODERN_EMERALD';
    final labelCtrl = TextEditingController(
      text: 'Professional Resume — ${profile['display_name'] ?? 'Candidate'}',
    );
    final objectiveCtrl = TextEditingController(text: profile['summary']?.toString() ?? '');

    final result = await showDialog<Map<String, dynamic>?>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocalState) => AlertDialog(
          title: const Text('Professional Resume Studio'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Automatically builds an ATS-ready Professional Resume from your profile details, skills, experience, education, and languages.',
                  style: TextStyle(fontSize: 12),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: template,
                  decoration: const InputDecoration(labelText: 'Resume Template'),
                  items: const [
                    DropdownMenuItem(value: 'MODERN_EMERALD', child: Text('Modern Emerald')),
                    DropdownMenuItem(value: 'EXECUTIVE_CLASSIC', child: Text('Executive Classic')),
                    DropdownMenuItem(value: 'ATS_COMPACT', child: Text('ATS Compact')),
                  ],
                  onChanged: (v) => setLocalState(() => template = v ?? 'MODERN_EMERALD'),
                ),
                const SizedBox(height: 10),
                TextField(controller: labelCtrl, decoration: const InputDecoration(labelText: 'Resume Label')),
                const SizedBox(height: 10),
                TextField(
                  controller: objectiveCtrl,
                  maxLines: 3,
                  decoration: const InputDecoration(labelText: 'Career Objective (optional)'),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancel')),
            FilledButton.icon(
              icon: const Icon(Icons.auto_awesome_rounded, size: 18),
              onPressed: () async {
                final res = await ref.read(apiClientProvider).post<Map<String, dynamic>>(
                  '/me/resumes/generate-professional',
                  data: {
                    'label': labelCtrl.text.trim(),
                    'template': template,
                    if (objectiveCtrl.text.trim().isNotEmpty) 'career_objective': objectiveCtrl.text.trim(),
                  },
                  screen: 'resume_generate_professional',
                  category: RequestCategory.fileTransfer,
                );
                if (ctx.mounted) Navigator.pop(ctx, res);
              },
              label: const Text('Generate & Save'),
            ),
          ],
        ),
      ),
    );
    labelCtrl.dispose();
    objectiveCtrl.dispose();

    if (result != null && mounted) {
      ref.invalidate(candidateProfileProvider);
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Professional Resume created and saved!')),
      );
      _showResumePreviewSheet(
        result['structured_resume'] as Map<String, dynamic>?,
        result['ats_text']?.toString() ?? '',
      );
    }
  }

  Future<void> _previewSavedResume(String resumeId) async {
    try {
      final res = await ref.read(apiClientProvider).get<Map<String, dynamic>>(
            '/me/resumes/$resumeId/preview',
            screen: 'resume_preview',
          );
      if (!mounted) return;
      _showResumePreviewSheet(
        res['structured_resume'] as Map<String, dynamic>?,
        res['ats_text']?.toString() ?? '',
      );
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  void _showResumePreviewSheet(Map<String, dynamic>? structured, String atsText) {
    final cand = Map<String, dynamic>.from(structured?['candidate'] as Map? ?? {});
    final contact = Map<String, dynamic>.from(structured?['contact'] as Map? ?? {});
    final skills = (structured?['skills'] as List<dynamic>? ?? const []).map((e) => e.toString()).toList();
    final languages = (structured?['languages'] as List<dynamic>? ?? const []).map((e) => e.toString()).toList();
    final exp = (structured?['experience'] as List<dynamic>? ?? const []).whereType<Map>().toList();
    final edu = (structured?['education'] as List<dynamic>? ?? const []).whereType<Map>().toList();

    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (ctx) => DraggableScrollableSheet(
        initialChildSize: 0.88,
        minChildSize: 0.5,
        maxChildSize: 0.96,
        expand: false,
        builder: (ctx, scrollCtrl) => Column(
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
              child: Row(
                children: [
                  const Icon(Icons.description_outlined),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Professional Resume Preview',
                      style: Theme.of(ctx).textTheme.titleMedium,
                    ),
                  ),
                  IconButton(onPressed: () => Navigator.pop(ctx), icon: const Icon(Icons.close)),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: structured == null
                  ? SingleChildScrollView(
                      controller: scrollCtrl,
                      padding: const EdgeInsets.all(16),
                      child: SelectableText(atsText.isEmpty ? 'No text stored.' : atsText),
                    )
                  : ListView(
                      controller: scrollCtrl,
                      padding: const EdgeInsets.all(16),
                      children: [
                        Container(
                          padding: const EdgeInsets.all(18),
                          decoration: BoxDecoration(
                            color: const Color(0xFF14604B),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                cand['display_name']?.toString() ?? 'Candidate',
                                style: const TextStyle(color: Colors.white, fontSize: 22, fontWeight: FontWeight.bold),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                cand['headline']?.toString() ?? '',
                                style: const TextStyle(color: Color(0xFFDFF5E7), fontSize: 14),
                              ),
                              const SizedBox(height: 8),
                              Text(
                                [
                                  cand['location']?.toString(),
                                  contact['phone']?.toString(),
                                  contact['email']?.toString(),
                                  cand['experience_label']?.toString(),
                                ].where((e) => e != null && e.isNotEmpty).join(' • '),
                                style: const TextStyle(color: Colors.white70, fontSize: 12),
                              ),
                            ],
                          ),
                        ),
                        const SizedBox(height: 16),
                        Text('PROFESSIONAL SUMMARY', style: Theme.of(ctx).textTheme.labelLarge),
                        const SizedBox(height: 4),
                        Text(cand['summary']?.toString() ?? ''),
                        if (skills.isNotEmpty) ...[
                          const Divider(height: 24),
                          Text('CORE SKILLS', style: Theme.of(ctx).textTheme.labelLarge),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: skills.map((s) => Chip(label: Text(s))).toList(),
                          ),
                        ],
                        if (exp.isNotEmpty) ...[
                          const Divider(height: 24),
                          Text('WORK EXPERIENCE', style: Theme.of(ctx).textTheme.labelLarge),
                          const SizedBox(height: 8),
                          ...exp.map((e) => Padding(
                                padding: const EdgeInsets.only(bottom: 10),
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      '${e['role']} — ${e['employer']}',
                                      style: const TextStyle(fontWeight: FontWeight.bold),
                                    ),
                                    Text(
                                      '${e['start_date']} to ${e['end_date'] ?? 'Present'}',
                                      style: Theme.of(ctx).textTheme.bodySmall,
                                    ),
                                    if ((e['summary']?.toString() ?? '').isNotEmpty)
                                      Text(e['summary'].toString()),
                                  ],
                                ),
                              )),
                        ],
                        if (edu.isNotEmpty) ...[
                          const Divider(height: 24),
                          Text('EDUCATION', style: Theme.of(ctx).textTheme.labelLarge),
                          const SizedBox(height: 8),
                          ...edu.map((ed) => Padding(
                                padding: const EdgeInsets.only(bottom: 6),
                                child: Text(
                                  '• ${ed['qualification']} (${ed['level']}) — ${ed['institution']}'
                                  '${ed['completion_year'] != null ? ' (${ed['completion_year']})' : ''}',
                                ),
                              )),
                        ],
                        if (languages.isNotEmpty) ...[
                          const Divider(height: 24),
                          Text('LANGUAGES', style: Theme.of(ctx).textTheme.labelLarge),
                          const SizedBox(height: 6),
                          Text(languages.join(' • ')),
                        ],
                      ],
                    ),
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _addResumeDialog() async {
    final labelCtrl = TextEditingController(text: 'Primary Resume');
    final textCtrl = TextEditingController(text: '2 years Hindi & English telecalling, CRM calling, customer support.');

    final saved = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Upload / Paste Resume Text'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text(
              'Uses backend private storage (DEMO_SCANNER locally; S3 presigned upload + ClamAV pending production credentials).',
              style: TextStyle(fontSize: 12),
            ),
            const SizedBox(height: 10),
            TextField(controller: labelCtrl, decoration: const InputDecoration(labelText: 'Resume Label')),
            const SizedBox(height: 10),
            TextField(controller: textCtrl, maxLines: 4, decoration: const InputDecoration(labelText: 'Resume Summary / Text')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              await ref.read(apiClientProvider).post(
                '/me/resumes',
                data: {
                  'label': labelCtrl.text.trim(),
                  'source_type': 'UPLOADED',
                  'raw_text': textCtrl.text.trim(),
                },
                screen: 'resume_upload',
                category: RequestCategory.fileTransfer,
              );
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Save Resume'),
          ),
        ],
      ),
    );
    labelCtrl.dispose();
    textCtrl.dispose();
    if (saved == true) {
      ref.invalidate(candidateProfileProvider);
    }
  }

  Future<void> _parseAndConfirmResume(String resumeId) async {
    try {
      final parsed = await ref.read(apiClientProvider).post<Map<String, dynamic>>(
            '/me/resumes/$resumeId/parse',
            screen: 'resume_parse',
          );
      if (!mounted) return;
      final confirm = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Confirm Parsed Suggestions (DEMO Parser)'),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('Headline: ${parsed['suggested_headline'] ?? '—'}'),
              Text('Experience: ${parsed['suggested_experience_months'] ?? 0} months'),
              const SizedBox(height: 8),
              const Text('Parsed suggestions are never auto-applied without your confirmation.'),
            ],
          ),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(
              onPressed: () async {
                final skills = (parsed['suggested_skills'] as List<dynamic>? ?? const [])
                    .whereType<Map>()
                    .map((s) => s['id'].toString())
                    .toList();
                await ref.read(apiClientProvider).post(
                  '/me/resumes/$resumeId/confirm-parsed',
                  data: {
                    'headline': parsed['suggested_headline'],
                    'years_equivalent_months': parsed['suggested_experience_months'],
                    'skill_ids': skills,
                  },
                  screen: 'resume_confirm',
                );
                if (ctx.mounted) Navigator.pop(ctx, true);
              },
              child: const Text('Confirm & Apply'),
            ),
          ],
        ),
      );
      if (confirm == true) ref.invalidate(candidateProfileProvider);
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  Future<void> _createSupportTicket() async {
    final subjCtrl = TextEditingController();
    final bodyCtrl = TextEditingController();
    final sent = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Account Support'),
        content: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            TextField(controller: subjCtrl, decoration: const InputDecoration(labelText: 'Subject')),
            const SizedBox(height: 8),
            TextField(controller: bodyCtrl, maxLines: 3, decoration: const InputDecoration(labelText: 'How can we help?')),
          ],
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(
            onPressed: () async {
              await ref.read(apiClientProvider).post(
                '/support/tickets',
                data: {
                  'category': 'ACCOUNT',
                  'subject': subjCtrl.text.trim().isEmpty ? 'Mobile Support Request' : subjCtrl.text.trim(),
                  'description': bodyCtrl.text.trim(),
                },
                screen: 'support_ticket',
              );
              if (ctx.mounted) Navigator.pop(ctx, true);
            },
            child: const Text('Submit'),
          ),
        ],
      ),
    );
    subjCtrl.dispose();
    bodyCtrl.dispose();
    if (sent == true && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Support ticket submitted.')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final session = ref.watch(sessionProvider);
    final isOnline = ref.watch(connectivityProvider);
    final locale = ref.watch(localeProvider);
    final themeMode = ref.watch(themeModeProvider);
    final strings = ref.watch(stringsProvider);

    if (!session.isAuthenticated) {
      return Scaffold(
        appBar: AppBar(title: Text(strings.t('tab_profile'))),
        body: AccessibleStateView(
          icon: Icons.person_outline_rounded,
          title: 'Sign in to manage your Profile',
          message: 'Save your skills, resumes, commute preferences, and privacy settings.',
          actionLabel: strings.t('sign_in'),
          onAction: () => context.push('/login?redirect=/profile'),
        ),
      );
    }

    final profileAsync = ref.watch(candidateProfileProvider);

    return Scaffold(
      appBar: AppBar(
        title: Text(strings.t('tab_profile')),
        actions: [
          IconButton(
            tooltip: strings.t('sign_out'),
            icon: const Icon(Icons.logout_rounded),
            onPressed: () async {
              await ref.read(sessionProvider.notifier).logout();
              if (context.mounted) context.go('/login');
            },
          ),
        ],
      ),
      body: Column(
        children: [
          if (!isOnline) OfflineBanner(strings: strings),
          Expanded(
            child: profileAsync.when(
              loading: () => const Center(child: CircularProgressIndicator()),
              error: (e, _) => AccessibleStateView(
                icon: Icons.error_outline,
                title: 'Could not load profile',
                message: e.toString(),
                actionLabel: strings.t('retry'),
                onAction: () => ref.invalidate(candidateProfileProvider),
              ),
              data: (data) {
                final profile = Map<String, dynamic>.from(data?['profile'] as Map? ?? {});
                final prefs = Map<String, dynamic>.from(data?['preferences'] as Map? ?? {});
                final skills = (data?['skills'] as List<dynamic>? ?? const []).whereType<Map>().toList();
                final desiredRoles = (data?['desired_roles'] as List<dynamic>? ?? const []).whereType<Map>().toList();
                final languages = (data?['languages'] as List<dynamic>? ?? const []).whereType<Map>().toList();
                final experience = (data?['experience'] as List<dynamic>? ?? const []).whereType<Map>().toList();
                final education = (data?['education'] as List<dynamic>? ?? const []).whereType<Map>().toList();
                final resumes = (data?['resumes'] as List<dynamic>? ?? const []).whereType<Map>().toList();
                final isOptIn = profile['discoverability'] == 'OPT_IN_SEARCH';

                return RefreshIndicator(
                  onRefresh: () async => ref.invalidate(candidateProfileProvider),
                  child: ListView(
                    padding: const EdgeInsets.all(14),
                    children: [
                      if (!(session.bootstrap?.profile.onboardingCompleted ?? false))
                        Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: HighlightNoticeCard(
                            icon: Icons.rocket_launch_outlined,
                            title: 'Complete your profile onboarding',
                            body: 'Add your headline, city, and skills to unlock commute estimates & your Professional Resume.',
                            action: FilledButton(
                              onPressed: isOnline ? () => _editProfileDialog(profile) : null,
                              child: const Text('Complete Now'),
                            ),
                          ),
                        ),
                      // Profile summary card
                      Card(
                        child: ListTile(
                          leading: CircleAvatar(
                            child: Text((profile['display_name']?.toString() ?? 'C').substring(0, 1).toUpperCase()),
                          ),
                          title: Text(profile['display_name']?.toString() ?? 'Candidate'),
                          subtitle: Text(
                            [
                              profile['headline']?.toString(),
                              profile['city_name']?.toString(),
                            ].where((e) => e != null && e.isNotEmpty).join(' • ').isEmpty
                                ? 'Tap edit to set your headline & city'
                                : [
                                    profile['headline']?.toString(),
                                    profile['city_name']?.toString(),
                                  ].where((e) => e != null && e.isNotEmpty).join(' • '),
                          ),
                          trailing: IconButton(
                            key: const Key('edit_profile_btn'),
                            icon: const Icon(Icons.edit_outlined),
                            onPressed: isOnline ? () => _editProfileDialog(profile) : null,
                          ),
                        ),
                      ),
                      const SizedBox(height: 10),

                      // Server-gated Recruiter Mode switcher
                      if (session.canAccessRecruiter)
                        Card(
                          color: Theme.of(context).colorScheme.primaryContainer,
                          child: ListTile(
                            leading: const Icon(Icons.business_center_rounded),
                            title: Text(strings.t('recruiter_mode')),
                            subtitle: Text('Authorized for ${session.bootstrap!.organizations.length} organization(s)'),
                            trailing: FilledButton(
                              key: const Key('switch_to_recruiter_btn'),
                              onPressed: () {
                                ref.read(sessionProvider.notifier).switchMode(AppMode.recruiter);
                                context.go('/recruiter/overview');
                              },
                              child: const Text('Switch'),
                            ),
                          ),
                        ),
                      const SizedBox(height: 12),

                      // Professional Resume Studio CTA Card
                      Card(
                        color: Theme.of(context).colorScheme.secondaryContainer,
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  const Icon(Icons.auto_awesome_rounded),
                                  const SizedBox(width: 8),
                                  Expanded(
                                    child: Text(
                                      'Professional Resume Builder',
                                      style: Theme.of(context).textTheme.titleMedium,
                                    ),
                                  ),
                                ],
                              ),
                              const SizedBox(height: 6),
                              const Text(
                                'Generate an ATS-ready Professional Resume directly from your details, skills, experience & education.',
                                style: TextStyle(fontSize: 12),
                              ),
                              const SizedBox(height: 10),
                              FilledButton.icon(
                                key: const Key('generate_professional_resume_btn'),
                                onPressed: isOnline ? () => _generateProfessionalResumeDialog(profile) : null,
                                icon: const Icon(Icons.description_outlined, size: 18),
                                label: const Text('Create Professional Resume'),
                              ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),

                      // Skills, Desired Roles, Languages, Experience & Education
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text('Skills (${skills.length}) & Roles (${desiredRoles.length})',
                                      style: Theme.of(context).textTheme.titleSmall),
                                  const Spacer(),
                                  TextButton.icon(
                                    onPressed: isOnline ? () => _editSkillsAndRolesDialog(skills, desiredRoles) : null,
                                    icon: const Icon(Icons.edit_outlined, size: 16),
                                    label: const Text('Edit'),
                                  ),
                                ],
                              ),
                              if (skills.isEmpty)
                                const Text('No skills added yet.')
                              else
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 6,
                                  children: skills.map((s) => Chip(label: Text(s['label_en']?.toString() ?? ''))).toList(),
                                ),
                              const Divider(height: 22),
                              Row(
                                children: [
                                  Text('Work Experience (${experience.length})', style: Theme.of(context).textTheme.titleSmall),
                                  const Spacer(),
                                  TextButton.icon(
                                    onPressed: isOnline ? () => _addExperienceDialog(experience) : null,
                                    icon: const Icon(Icons.add, size: 16),
                                    label: const Text('Add'),
                                  ),
                                ],
                              ),
                              if (experience.isEmpty) const Text('No work history listed yet.'),
                              ...experience.map((e) => Padding(
                                    padding: const EdgeInsets.only(bottom: 4),
                                    child: Text(
                                      '• ${e['role_text'] ?? ''} at ${e['employer_text'] ?? ''} '
                                      '(${e['start_date']?.toString().substring(0, 10) ?? ''})',
                                    ),
                                  )),
                              const Divider(height: 22),
                              Row(
                                children: [
                                  Text('Education (${education.length})', style: Theme.of(context).textTheme.titleSmall),
                                  const Spacer(),
                                  TextButton.icon(
                                    onPressed: isOnline ? () => _addEducationDialog(education) : null,
                                    icon: const Icon(Icons.add, size: 16),
                                    label: const Text('Add'),
                                  ),
                                ],
                              ),
                              if (education.isEmpty) const Text('No education added yet.'),
                              ...education.map((e) => Padding(
                                    padding: const EdgeInsets.only(bottom: 4),
                                    child: Text(
                                      '• ${e['qualification'] ?? ''} (${e['level'] ?? ''}) — ${e['institution'] ?? ''}'
                                      '${e['completion_year'] != null ? ' (${e['completion_year']})' : ''}',
                                    ),
                                  )),
                              const Divider(height: 22),
                              Row(
                                children: [
                                  Text('Languages (${languages.length})', style: Theme.of(context).textTheme.titleSmall),
                                  const Spacer(),
                                  TextButton.icon(
                                    onPressed: isOnline ? () => _addLanguageDialog(languages) : null,
                                    icon: const Icon(Icons.add, size: 16),
                                    label: const Text('Add'),
                                  ),
                                ],
                              ),
                              if (languages.isEmpty)
                                const Text('No languages added yet.')
                              else
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 6,
                                  children: languages
                                      .map((l) => Chip(label: Text('${l['label'] ?? l['language_code']} (${l['proficiency']})')))
                                      .toList(),
                                ),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),

                      // Resumes
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(14),
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text('Saved Resumes (${resumes.length})', style: Theme.of(context).textTheme.titleSmall),
                                  const Spacer(),
                                  TextButton.icon(
                                    onPressed: isOnline ? _addResumeDialog : null,
                                    icon: const Icon(Icons.upload_file_outlined, size: 18),
                                    label: const Text('Upload Text'),
                                  ),
                                ],
                              ),
                              if (resumes.isEmpty)
                                const Text('Tap "Create Professional Resume" above to build your first resume.')
                              else
                                ...resumes.map((r) => ListTile(
                                      contentPadding: EdgeInsets.zero,
                                      title: Text(r['label']?.toString() ?? 'Resume'),
                                      subtitle: Text(
                                        '${r['source_type'] == 'BUILDER' ? 'Professional Builder' : 'Uploaded'} • '
                                        'Scan: ${r['scan_status'] ?? 'CLEAN_DEMO'} • v${r['version'] ?? 1}',
                                      ),
                                      trailing: Wrap(
                                        spacing: 2,
                                        children: [
                                          IconButton(
                                            tooltip: 'Preview Resume',
                                            icon: const Icon(Icons.visibility_outlined, size: 20),
                                            onPressed: isOnline ? () => _previewSavedResume(r['id'].toString()) : null,
                                          ),
                                          TextButton(
                                            onPressed: isOnline ? () => _parseAndConfirmResume(r['id'].toString()) : null,
                                            child: const Text('Parse'),
                                          ),
                                          IconButton(
                                            icon: const Icon(Icons.delete_outline, size: 20),
                                            onPressed: isOnline
                                                ? () async {
                                                    await ref.read(apiClientProvider).delete('/me/resumes/${r['id']}', screen: 'resume_delete');
                                                    ref.invalidate(candidateProfileProvider);
                                                  }
                                                : null,
                                          ),
                                        ],
                                      ),
                                    )),
                            ],
                          ),
                        ),
                      ),
                      const SizedBox(height: 12),

                      // Privacy, Language, Theme & Account Support
                      Card(
                        child: Column(
                          children: [
                            SwitchListTile(
                              title: const Text('Opt-in Talent Search Discoverability'),
                              subtitle: const Text('Private by default. Only verified employers can invite opt-in profiles.'),
                              value: isOptIn,
                              onChanged: !isOnline
                                  ? null
                                  : (v) async {
                                      await ref.read(apiClientProvider).patch(
                                        '/me/candidate-profile',
                                        data: {'discoverability': v ? 'OPT_IN_SEARCH' : 'PRIVATE'},
                                        screen: 'privacy_toggle',
                                      );
                                      await ref.read(apiClientProvider).patch(
                                        '/me/preferences',
                                        data: {'outreach_enabled': v},
                                        screen: 'privacy_toggle',
                                      );
                                      ref.invalidate(candidateProfileProvider);
                                    },
                            ),
                            SwitchListTile(
                              title: const Text('Recruiter Outreach Allowed'),
                              value: prefs['outreach_enabled'] == true,
                              onChanged: !isOnline
                                  ? null
                                  : (v) async {
                                      await ref.read(apiClientProvider).patch(
                                        '/me/preferences',
                                        data: {'outreach_enabled': v},
                                        screen: 'privacy_toggle',
                                      );
                                      ref.invalidate(candidateProfileProvider);
                                    },
                            ),
                            ListTile(
                              leading: const Icon(Icons.translate_rounded),
                              title: const Text('Language / भाषा'),
                              trailing: SegmentedButton<String>(
                                segments: const [
                                  ButtonSegment(value: 'en', label: Text('EN')),
                                  ButtonSegment(value: 'hi', label: Text('हिंदी')),
                                ],
                                selected: {locale},
                                onSelectionChanged: (v) {
                                  ref.read(localeProvider.notifier).setLocale(v.first);
                                  if (isOnline) {
                                    ref.read(apiClientProvider).patch('/me', data: {'locale': v.first}, screen: 'locale');
                                  }
                                },
                              ),
                            ),
                            ListTile(
                              leading: const Icon(Icons.brightness_6_outlined),
                              title: const Text('Appearance'),
                              trailing: SegmentedButton<ThemeMode>(
                                segments: const [
                                  ButtonSegment(value: ThemeMode.light, label: Text('Light')),
                                  ButtonSegment(value: ThemeMode.dark, label: Text('Dark')),
                                ],
                                selected: {themeMode == ThemeMode.dark ? ThemeMode.dark : ThemeMode.light},
                                onSelectionChanged: (v) => ref.read(themeModeProvider.notifier).setMode(v.first),
                              ),
                            ),
                            ListTile(
                              leading: const Icon(Icons.download_outlined),
                              title: const Text('Export My Data (Privacy Request)'),
                              onTap: !isOnline
                                  ? null
                                  : () async {
                                      await ref.read(apiClientProvider).post(
                                        '/me/privacy-requests',
                                        data: {'request_type': 'EXPORT'},
                                        screen: 'privacy_export',
                                      );
                                      if (context.mounted) {
                                        ScaffoldMessenger.of(context).showSnackBar(
                                          const SnackBar(content: Text('Privacy data export generated.')),
                                        );
                                      }
                                    },
                            ),
                            ListTile(
                              leading: const Icon(Icons.support_agent_outlined),
                              title: const Text('Account Support'),
                              trailing: const Icon(Icons.chevron_right),
                              onTap: isOnline ? _createSupportTicket : null,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}
