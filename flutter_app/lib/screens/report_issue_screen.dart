import 'dart:convert';
import 'package:material_ui/material_ui.dart';
import '../models/cdk_issue.dart';
import '../services/cdk_sync_service.dart';

class ReportIssueScreen extends StatefulWidget {
  final void Function(String createdIssueId) onIssueCreated;

  const ReportIssueScreen({
    super.key,
    required this.onIssueCreated,
  });

  @override
  State<ReportIssueScreen> createState() => _ReportIssueScreenState();
}

class _ReportIssueScreenState extends State<ReportIssueScreen> {
  final _formKey = GlobalKey<FormState>();
  final _descCtrl = TextEditingController();
  final _linkCtrl = TextEditingController();

  late String _platform; // 'Website' | 'Mobile App'
  bool _userChangedPlatformInDraft = false;
  final List<StagedUploadFile> _stagedFiles = <StagedUploadFile>[];
  bool _submitting = false;

  @override
  void initState() {
    super.initState();
    _platform = CdkSyncService.instance.defaultNextPlatform;
    CdkSyncService.instance.addListener(_onSyncChanged);
  }

  void _onSyncChanged() {
    if (!mounted || _userChangedPlatformInDraft || _submitting) return;
    final nextDefault = CdkSyncService.instance.defaultNextPlatform;
    if (_platform != nextDefault) {
      setState(() => _platform = nextDefault);
    }
  }

  @override
  void dispose() {
    CdkSyncService.instance.removeListener(_onSyncChanged);
    _descCtrl.dispose();
    _linkCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickFiles() async {
    try {
      final picked = await CdkSyncService.instance.pickFilesForUpload();
      if (!mounted || picked.isEmpty) return;
      setState(() {
        _stagedFiles.addAll(picked);
      });
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not attach file: $e')),
      );
    }
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate()) return;
    setState(() => _submitting = true);

    try {
      final chosenPlatform = _platform;
      final created = await CdkSyncService.instance.submitNewIssue(
        platform: chosenPlatform,
        description: _descCtrl.text.trim(),
        evidenceLink: _linkCtrl.text.trim(),
        files: List<StagedUploadFile>.from(_stagedFiles),
      );
      if (!mounted) return;

      _descCtrl.clear();
      _linkCtrl.clear();
      setState(() {
        // Default next issue to the platform used in this issue while allowing changes
        _platform = created.platform;
        _userChangedPlatformInDraft = false;
        _stagedFiles.clear();
      });

      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
              '${created.issueCode} saved to Google Drive & synced to your Google Sheet!'),
          action: SnackBarAction(
            label: 'View Issue',
            onPressed: () => widget.onIssueCreated(created.id),
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to submit issue: $e')),
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;

    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 740),
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 24, 20, 48),
          child: Form(
            key: _formKey,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Log a CDK Issue',
                  style: Theme.of(context).textTheme.headlineSmall?.copyWith(
                        fontWeight: FontWeight.w700,
                        letterSpacing: -0.4,
                      ),
                ),
                const SizedBox(height: 6),
                Text(
                  'Record an issue with CDK\'s website or mobile app. All details and attachments save directly to your Google Drive and sync automatically to your Google Spreadsheet.',
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(
                        color: cs.onSurfaceVariant,
                      ),
                ),
                const SizedBox(height: 22),
                Card(
                  elevation: 0,
                  shape: RoundedRectangleBorder(
                    borderRadius: BorderRadius.circular(16),
                    side: BorderSide(color: cs.outlineVariant),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(22),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        // 1. Website vs Mobile App
                        Text(
                          '1. Target Platform',
                          style: Theme.of(context)
                              .textTheme
                              .titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 10),
                        LayoutBuilder(
                          builder: (context, constraints) {
                            final wide = constraints.maxWidth > 460;
                            final cards = [
                              _PlatformChoiceCard(
                                title: 'CDK Website',
                                subtitle: 'Browser portal & desktop DMS modules',
                                icon: Icons.desktop_windows_rounded,
                                selected: _platform == 'Website',
                                onTap: () => setState(() {
                                  _platform = 'Website';
                                  _userChangedPlatformInDraft = true;
                                }),
                              ),
                              _PlatformChoiceCard(
                                title: 'CDK Mobile App',
                                subtitle: 'iOS & Android mobile app workflows',
                                icon: Icons.smartphone_rounded,
                                selected: _platform == 'Mobile App',
                                onTap: () => setState(() {
                                  _platform = 'Mobile App';
                                  _userChangedPlatformInDraft = true;
                                }),
                              ),
                            ];
                            if (wide) {
                              return Row(
                                children: [
                                  Expanded(child: cards[0]),
                                  const SizedBox(width: 12),
                                  Expanded(child: cards[1]),
                                ],
                              );
                            }
                            return Column(
                              children: [
                                cards[0],
                                const SizedBox(height: 10),
                                cards[1],
                              ],
                            );
                          },
                        ),
                        const SizedBox(height: 22),

                        // 2. Description of the issue
                        Text(
                          '2. Description of the Issue',
                          style: Theme.of(context)
                              .textTheme
                              .titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 8),
                        TextFormField(
                          controller: _descCtrl,
                          minLines: 4,
                          maxLines: 8,
                          decoration: const InputDecoration(
                            hintText:
                                'Describe what happened, affected CDK module or screen, error messages, and steps to reproduce...',
                            border: OutlineInputBorder(),
                          ),
                          validator: (v) {
                            if (v == null || v.trim().isEmpty) {
                              return 'Please enter a description of the issue.';
                            }
                            return null;
                          },
                        ),
                        const SizedBox(height: 22),

                        // 3. Link to evidence of the issue
                        Text(
                          '3. Link to Evidence of the Issue',
                          style: Theme.of(context)
                              .textTheme
                              .titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 8),
                        TextFormField(
                          controller: _linkCtrl,
                          keyboardType: TextInputType.url,
                          decoration: const InputDecoration(
                            prefixIcon: Icon(Icons.link_rounded),
                            hintText:
                                'https://... (affected CDK URL, video recording, or support ticket)',
                            border: OutlineInputBorder(),
                          ),
                          validator: (v) {
                            final t = (v ?? '').trim();
                            if (t.isNotEmpty &&
                                !t.startsWith('http://') &&
                                !t.startsWith('https://')) {
                              return 'Evidence link should start with http:// or https://';
                            }
                            return null;
                          },
                        ),
                        const SizedBox(height: 22),

                        // 4. Upload Images or Documents
                        Text(
                          '4. Upload Images or Documents',
                          style: Theme.of(context)
                              .textTheme
                              .titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 8),
                        Container(
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: cs.surfaceContainerLowest,
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: cs.outlineVariant),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.cloud_upload_outlined,
                                  color: cs.primary),
                              const SizedBox(width: 12),
                              Expanded(
                                child: Text(
                                  'Attach screenshots, photos, PDFs, or logs directly to your Google Drive.',
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                              ),
                              const SizedBox(width: 12),
                              OutlinedButton.icon(
                                onPressed: _submitting ? null : _pickFiles,
                                icon: const Icon(Icons.attach_file_rounded,
                                    size: 18),
                                label: const Text(
                                    'Upload Images or Documents'),
                              ),
                            ],
                          ),
                        ),

                        if (_stagedFiles.isNotEmpty) ...[
                          const SizedBox(height: 12),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: List.generate(_stagedFiles.length, (idx) {
                              final f = _stagedFiles[idx];
                              Widget leading =
                                  const Icon(Icons.insert_drive_file_outlined, size: 18);
                              if (f.isImage) {
                                try {
                                  leading = ClipRRect(
                                    borderRadius: BorderRadius.circular(4),
                                    child: Image.memory(
                                      base64Decode(f.base64),
                                      width: 24,
                                      height: 24,
                                      fit: BoxFit.cover,
                                    ),
                                  );
                                } catch (_) {}
                              }
                              return InputChip(
                                avatar: leading,
                                label: Text('${f.name} (${f.formattedSize})'),
                                onDeleted: _submitting
                                    ? null
                                    : () => setState(
                                        () => _stagedFiles.removeAt(idx)),
                              );
                            }),
                          ),
                        ],

                        const SizedBox(height: 26),
                        const Divider(),
                        const SizedBox(height: 12),
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Expanded(
                              child: Text(
                                'Saved to Google Drive & Google Sheets',
                                style: Theme.of(context)
                                    .textTheme
                                    .bodySmall
                                    ?.copyWith(color: cs.onSurfaceVariant),
                              ),
                            ),
                            FilledButton.icon(
                              onPressed: _submitting ? null : _submit,
                              icon: _submitting
                                  ? const SizedBox(
                                      width: 16,
                                      height: 16,
                                      child: CircularProgressIndicator(
                                          strokeWidth: 2, color: Colors.white),
                                    )
                                  : const Icon(Icons.check_rounded, size: 18),
                              label: Text(_submitting
                                  ? 'Saving to Drive…'
                                  : 'Submit Issue'),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _PlatformChoiceCard extends StatelessWidget {
  final String title;
  final String subtitle;
  final IconData icon;
  final bool selected;
  final VoidCallback onTap;

  const _PlatformChoiceCard({
    required this.title,
    required this.subtitle,
    required this.icon,
    required this.selected,
    required this.onTap,
  });

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return InkWell(
      borderRadius: BorderRadius.circular(12),
      onTap: onTap,
      child: AnimatedContainer(
        duration: const Duration(milliseconds: 150),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: selected ? cs.primaryContainer.withValues(alpha: 0.35) : cs.surface,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(
            color: selected ? cs.primary : cs.outlineVariant,
            width: selected ? 1.8 : 1.0,
          ),
        ),
        child: Row(
          children: [
            Container(
              width: 38,
              height: 38,
              decoration: BoxDecoration(
                color: selected ? cs.primary : cs.surfaceContainerHighest,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Icon(
                icon,
                size: 20,
                color: selected ? cs.onPrimary : cs.onSurfaceVariant,
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    title,
                    style: Theme.of(context)
                        .textTheme
                        .titleSmall
                        ?.copyWith(fontWeight: FontWeight.w700),
                  ),
                  Text(
                    subtitle,
                    style: Theme.of(context)
                        .textTheme
                        .bodySmall
                        ?.copyWith(color: cs.onSurfaceVariant),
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
