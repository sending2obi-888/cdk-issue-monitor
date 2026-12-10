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
  final _multiIssueCtrl = TextEditingController();
  final _linkCtrl = TextEditingController();

  late String _platform; // 'Website' | 'Mobile App'
  int? _urgency; // null (Unranked) | 1..5
  bool _userChangedPlatformInDraft = false;
  final List<StagedUploadFile> _stagedFiles = <StagedUploadFile>[];
  List<ParsedTicketDraft> _parsedDrafts = <ParsedTicketDraft>[];
  bool _submitting = false;
  bool _parsingMulti = false;
  bool _requestingPerm = false;

  Color _urgencyBg(int u) {
    switch (u) {
      case 1:
        return const Color(0xFFECFDF5);
      case 2:
        return const Color(0xFFEFF6FF);
      case 3:
        return const Color(0xFFFEFCE8);
      case 4:
        return const Color(0xFFFFF7ED);
      default:
        return const Color(0xFFFEF2F2);
    }
  }

  Color _urgencyFg(int u) {
    switch (u) {
      case 1:
        return const Color(0xFF065F46);
      case 2:
        return const Color(0xFF1E40AF);
      case 3:
        return const Color(0xFF854D0E);
      case 4:
        return const Color(0xFF9A3412);
      default:
        return const Color(0xFF991B1B);
    }
  }

  @override
  void initState() {
    super.initState();
    _platform = CdkSyncService.instance.defaultNextPlatform;
    CdkSyncService.instance.addListener(_onSyncChanged);
  }

  void _onSyncChanged() {
    if (!mounted) return;
    if (!_userChangedPlatformInDraft && !_submitting && !_parsingMulti) {
      final nextDefault = CdkSyncService.instance.defaultNextPlatform;
      if (_platform != nextDefault) {
        setState(() => _platform = nextDefault);
        return;
      }
    }
    setState(() {});
  }

  @override
  void dispose() {
    CdkSyncService.instance.removeListener(_onSyncChanged);
    _descCtrl.dispose();
    _multiIssueCtrl.dispose();
    _linkCtrl.dispose();
    super.dispose();
  }

  Future<void> _requestGeminiPermissionExplicit() async {
    if (_requestingPerm) return;
    setState(() => _requestingPerm = true);
    try {
      final granted =
          await CdkSyncService.instance.requestGeminiPermission();
      if (!mounted) return;
      final email = CdkSyncService.instance.userEmail;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            granted
                ? 'Google Gemini permission granted for $email!'
                : (CdkSyncService.instance.lastError ??
                    'Google Gemini permission was not granted.'),
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => _requestingPerm = false);
    }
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

  Future<void> _previewMultiIssueSplit() async {
    final raw = _multiIssueCtrl.text.trim();
    if (raw.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Enter multiple issues or a numbered list in the Multi-Issue field first.',
          ),
        ),
      );
      return;
    }

    setState(() => _parsingMulti = true);
    try {
      final drafts =
          await CdkSyncService.instance.parseMultiIssuesWithGemini(
        rawText: raw,
        defaultPlatform: _platform,
      );
      if (!mounted) return;
      setState(() {
        _parsedDrafts =
            drafts.map((d) => d.copyWith(urgency: _urgency)).toList();
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Gemini parsed ${drafts.length} separate ${drafts.length == 1 ? 'ticket' : 'tickets'} (separator numbers scrubbed). Review below or tap Create All.',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('$e')),
      );
    } finally {
      if (mounted) setState(() => _parsingMulti = false);
    }
  }

  Future<void> _createFromDrafts(List<ParsedTicketDraft> drafts) async {
    if (drafts.isEmpty) return;
    final evidenceLink = _linkCtrl.text.trim();
    if (evidenceLink.isNotEmpty &&
        !evidenceLink.startsWith('http://') &&
        !evidenceLink.startsWith('https://')) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content:
              Text('Evidence link should start with http:// or https://'),
        ),
      );
      return;
    }

    setState(() => _submitting = true);
    try {
      final createdList = await CdkSyncService.instance.submitBatchIssues(
        drafts: drafts,
        sharedEvidenceLink: evidenceLink,
        sharedUrgency: _urgency,
        sharedFiles: List<StagedUploadFile>.from(_stagedFiles),
      );
      if (!mounted || createdList.isEmpty) return;

      _multiIssueCtrl.clear();
      _linkCtrl.clear();
      final lastPlatform = createdList.last.platform;
      setState(() {
        _parsedDrafts = <ParsedTicketDraft>[];
        _platform = lastPlatform;
        _urgency = null;
        _userChangedPlatformInDraft = false;
        _stagedFiles.clear();
      });

      final firstCode = createdList.first.issueCode;
      final lastCode = createdList.last.issueCode;
      final rangeLabel = createdList.length == 1
          ? firstCode
          : '$firstCode – $lastCode';

      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Created ${createdList.length} separate ${createdList.length == 1 ? 'ticket' : 'tickets'} ($rangeLabel) & synced to Google Drive!',
          ),
          action: SnackBarAction(
            label: 'View Issues',
            onPressed: () => widget.onIssueCreated(createdList.last.id),
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to create parsed tickets: $e')),
      );
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  Future<void> _parseAndCreateMultiIssuesDirectly() async {
    final raw = _multiIssueCtrl.text.trim();
    if (raw.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Please describe multiple issues or enter numbered issues in the Multi-Issue field.',
          ),
        ),
      );
      return;
    }

    // If user already previewed drafts and didn't clear them, create those directly;
    // otherwise parse fresh via Gemini with the logged-in Gmail account's OAuth token.
    if (_parsedDrafts.isNotEmpty) {
      await _createFromDrafts(_parsedDrafts);
      return;
    }

    setState(() => _parsingMulti = true);
    List<ParsedTicketDraft> drafts = const <ParsedTicketDraft>[];
    try {
      drafts = await CdkSyncService.instance.parseMultiIssuesWithGemini(
        rawText: raw,
        defaultPlatform: _platform,
      );
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('$e')),
        );
      }
      if (mounted) setState(() => _parsingMulti = false);
      return;
    }
    if (mounted) setState(() => _parsingMulti = false);
    if (!mounted || drafts.isEmpty) return;

    await _createFromDrafts(drafts);
  }

  Future<void> _submit() async {
    // If single-issue field is empty while multi-issue field has text, parse & create multi-issues seamlessly
    if (_descCtrl.text.trim().isEmpty && _multiIssueCtrl.text.trim().isNotEmpty) {
      await _parseAndCreateMultiIssuesDirectly();
      return;
    }

    if (!_formKey.currentState!.validate()) return;
    setState(() => _submitting = true);

    try {
      final chosenPlatform = _platform;
      final created = await CdkSyncService.instance.submitNewIssue(
        platform: chosenPlatform,
        description: _descCtrl.text.trim(),
        evidenceLink: _linkCtrl.text.trim(),
        urgency: _urgency,
        files: List<StagedUploadFile>.from(_stagedFiles),
      );
      if (!mounted) return;

      _descCtrl.clear();
      _linkCtrl.clear();
      setState(() {
        // Default next issue to the platform used in this issue while allowing changes
        _platform = created.platform;
        _urgency = null;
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
    final svc = CdkSyncService.instance;
    final busyAny = _submitting || _parsingMulti;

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
                  'Record a single issue or paste multiple / sequentially numbered issues to have Google Gemini split them into separate tickets using your signed-in Gmail account.',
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

                        // Optional Urgency Rank (1 = Not Urgent -> 5 = Urgent)
                        Row(
                          mainAxisAlignment: MainAxisAlignment.spaceBetween,
                          children: [
                            Flexible(
                              child: Text(
                                'Urgency Rank (Optional • 1 = Not Urgent → 5 = Urgent)',
                                style: Theme.of(context)
                                    .textTheme
                                    .titleSmall
                                    ?.copyWith(fontWeight: FontWeight.w700),
                              ),
                            ),
                            Text(
                              'Defaults to Unranked',
                              style: TextStyle(
                                fontSize: 11.5,
                                color: cs.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                        Wrap(
                          spacing: 8,
                          runSpacing: 8,
                          children: [
                            ChoiceChip(
                              label: const Text('Unranked'),
                              selected: _urgency == null,
                              onSelected: busyAny
                                  ? null
                                  : (_) => setState(() => _urgency = null),
                            ),
                            ...List.generate(5, (index) {
                              final u = index + 1;
                              final active = _urgency == u;
                              return ChoiceChip(
                                label: Text(
                                    '$u • ${CdkIssue.urgencyLabels[u]}'),
                                selected: active,
                                selectedColor: _urgencyBg(u),
                                labelStyle: TextStyle(
                                  fontWeight: active
                                      ? FontWeight.w700
                                      : FontWeight.w600,
                                  color: active ? _urgencyFg(u) : cs.onSurface,
                                ),
                                onSelected: busyAny
                                    ? null
                                    : (_) => setState(() {
                                          _urgency = active ? null : u;
                                        }),
                              );
                            }),
                          ],
                        ),
                        const SizedBox(height: 22),

                        // 2. Description of a Single Issue
                        Text(
                          '2. Description of the Issue (Single Ticket)',
                          style: Theme.of(context)
                              .textTheme
                              .titleSmall
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 8),
                        TextFormField(
                          controller: _descCtrl,
                          minLines: 3,
                          maxLines: 7,
                          decoration: const InputDecoration(
                            hintText:
                                'Describe what happened, affected CDK module or screen, error messages, and steps to reproduce...',
                            border: OutlineInputBorder(),
                          ),
                          validator: (v) {
                            if ((v == null || v.trim().isEmpty) &&
                                _multiIssueCtrl.text.trim().isEmpty) {
                              return 'Please enter an issue description (or use the Multi-Issue Gemini field below).';
                            }
                            return null;
                          },
                        ),
                        const SizedBox(height: 22),

                        // Multi-Issue Bulk Input (Google Gemini)
                        _buildGeminiMultiIssueSection(context, cs, svc, busyAny),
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
                          child: LayoutBuilder(
                            builder: (context, constraints) {
                              final narrow = constraints.maxWidth < 460;
                              final infoRow = Row(
                                children: [
                                  Icon(Icons.cloud_upload_outlined,
                                      color: cs.primary),
                                  const SizedBox(width: 12),
                                  Expanded(
                                    child: Text(
                                      'Attach screenshots, photos, PDFs, or logs directly to your Google Drive.',
                                      style:
                                          Theme.of(context).textTheme.bodySmall,
                                    ),
                                  ),
                                ],
                              );
                              final uploadButton = OutlinedButton.icon(
                                onPressed: busyAny ? null : _pickFiles,
                                icon: const Icon(Icons.attach_file_rounded,
                                    size: 18),
                                label:
                                    const Text('Upload Images or Documents'),
                              );
                              if (narrow) {
                                return Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    infoRow,
                                    const SizedBox(height: 12),
                                    uploadButton,
                                  ],
                                );
                              }
                              return Row(
                                children: [
                                  Expanded(child: infoRow),
                                  const SizedBox(width: 12),
                                  uploadButton,
                                ],
                              );
                            },
                          ),
                        ),

                        if (_stagedFiles.isNotEmpty) ...[
                          const SizedBox(height: 12),
                          Wrap(
                            spacing: 8,
                            runSpacing: 8,
                            children: List.generate(_stagedFiles.length, (idx) {
                              final f = _stagedFiles[idx];
                              Widget leading = const Icon(
                                  Icons.insert_drive_file_outlined,
                                  size: 18);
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
                                onDeleted: busyAny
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
                              onPressed: busyAny ? null : _submit,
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

  Widget _buildGeminiMultiIssueSection(
    BuildContext context,
    ColorScheme cs,
    CdkSyncService svc,
    bool busyAny,
  ) {
    final emailLabel =
        svc.userEmail.isNotEmpty ? svc.userEmail : 'signed-in Gmail account';

    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: cs.primaryContainer.withValues(alpha: 0.18),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: cs.primary.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 10,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(Icons.auto_awesome_rounded,
                      size: 19, color: cs.primary),
                  const SizedBox(width: 8),
                  Flexible(
                    child: Text(
                      'Multi-Issue Bulk Input (Google Gemini)',
                      style: Theme.of(context)
                          .textTheme
                          .titleSmall
                          ?.copyWith(fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
              if (svc.geminiPermissionGranted)
                Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                  decoration: BoxDecoration(
                    color: Colors.green.withValues(alpha: 0.14),
                    borderRadius: BorderRadius.circular(999),
                    border:
                        Border.all(color: Colors.green.withValues(alpha: 0.4)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.verified_rounded,
                          size: 14, color: Colors.green),
                      const SizedBox(width: 5),
                      Text(
                        'Gemini Token Active ($emailLabel)',
                        style: const TextStyle(
                          fontSize: 11.5,
                          fontWeight: FontWeight.w600,
                          color: Color(0xFF166534),
                        ),
                      ),
                    ],
                  ),
                )
              else
                OutlinedButton.icon(
                  onPressed:
                      _requestingPerm ? null : _requestGeminiPermissionExplicit,
                  icon: _requestingPerm
                      ? const SizedBox(
                          width: 14,
                          height: 14,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.lock_open_rounded, size: 15),
                  label: const Text('Grant Gemini Permission'),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            'Describe multiple issues in one block or enter sequentially numbered issues (e.g., "1. ... 2. ... 3. ..."). Google Gemini uses OAuth tokens from $emailLabel to split them into separate tickets and scrubs all leading issue numbers.',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(
                  color: cs.onSurfaceVariant,
                  height: 1.4,
                ),
          ),
          if (!svc.geminiPermissionGranted) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: cs.surface,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: cs.outlineVariant),
              ),
              child: Row(
                children: [
                  Icon(Icons.privacy_tip_outlined,
                      size: 18, color: cs.primary),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'Permission needed: Tap "Grant Gemini Permission" (or "Parse & Create Separate Tickets") to authorize Google Gemini access on $emailLabel.',
                      style: const TextStyle(fontSize: 12),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          TextField(
            controller: _multiIssueCtrl,
            minLines: 4,
            maxLines: 9,
            onChanged: (_) {
              if (_parsedDrafts.isNotEmpty) {
                setState(() => _parsedDrafts = <ParsedTicketDraft>[]);
              }
            },
            decoration: InputDecoration(
              filled: true,
              fillColor: cs.surface,
              hintText:
                  'Example:\n1. Service lane RO lookup freezes for 30s on CDK Website\n2. Mobile App push login loops back to sign-in screen\n3. Parts invoice PDF export throws 500 error',
              border: const OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            alignment: WrapAlignment.end,
            children: [
              OutlinedButton.icon(
                onPressed: busyAny ? null : _previewMultiIssueSplit,
                icon: _parsingMulti
                    ? const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.preview_outlined, size: 17),
                label: Text(_parsingMulti
                    ? 'Parsing with Gemini…'
                    : 'Preview Split Tickets'),
              ),
              FilledButton.tonalIcon(
                onPressed: busyAny ? null : _parseAndCreateMultiIssuesDirectly,
                icon: (_parsingMulti || _submitting)
                    ? const SizedBox(
                        width: 15,
                        height: 15,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : const Icon(Icons.auto_awesome_rounded, size: 17),
                label: Text(
                  _parsedDrafts.isNotEmpty
                      ? 'Create All ${_parsedDrafts.length} Separate Tickets'
                      : 'Parse & Create Separate Tickets',
                ),
              ),
            ],
          ),
          if (_parsedDrafts.isNotEmpty) ...[
            const SizedBox(height: 14),
            const Divider(),
            const SizedBox(height: 8),
            Text(
              'Parsed Tickets Preview (${_parsedDrafts.length} — Leading Numbers Scrubbed)',
              style: Theme.of(context)
                  .textTheme
                  .labelLarge
                  ?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            ...List.generate(_parsedDrafts.length, (idx) {
              final draft = _parsedDrafts[idx];
              return Container(
                margin: const EdgeInsets.only(bottom: 8),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: cs.surface,
                  borderRadius: BorderRadius.circular(10),
                  border: Border.all(color: cs.outlineVariant),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 8, vertical: 2),
                          decoration: BoxDecoration(
                            color: cs.primaryContainer,
                            borderRadius: BorderRadius.circular(6),
                          ),
                          child: Text(
                            'Ticket ${idx + 1}',
                            style: TextStyle(
                              fontSize: 11.5,
                              fontWeight: FontWeight.w700,
                              color: cs.onPrimaryContainer,
                            ),
                          ),
                        ),
                        const SizedBox(width: 8),
                        ChoiceChip(
                          label: const Text('Website',
                              style: TextStyle(fontSize: 11.5)),
                          selected: draft.platform == 'Website',
                          visualDensity: VisualDensity.compact,
                          onSelected: busyAny
                              ? null
                              : (_) => setState(() {
                                    _parsedDrafts[idx] =
                                        draft.copyWith(platform: 'Website');
                                  }),
                        ),
                        const SizedBox(width: 6),
                        ChoiceChip(
                          label: const Text('Mobile App',
                              style: TextStyle(fontSize: 11.5)),
                          selected: draft.platform == 'Mobile App',
                          visualDensity: VisualDensity.compact,
                          onSelected: busyAny
                              ? null
                              : (_) => setState(() {
                                    _parsedDrafts[idx] =
                                        draft.copyWith(platform: 'Mobile App');
                                  }),
                        ),
                        const Spacer(),
                        IconButton(
                          tooltip: 'Remove ticket from batch',
                          visualDensity: VisualDensity.compact,
                          onPressed: busyAny
                              ? null
                              : () => setState(
                                  () => _parsedDrafts.removeAt(idx)),
                          icon: const Icon(Icons.close_rounded, size: 17),
                        ),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      draft.description,
                      style: const TextStyle(fontSize: 13.5, height: 1.4),
                    ),
                    if (draft.evidenceLink.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(
                        '🔗 ${draft.evidenceLink}',
                        style: TextStyle(
                            fontSize: 12, color: cs.primary),
                      ),
                    ],
                  ],
                ),
              );
            }),
          ],
        ],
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
          color: selected
              ? cs.primaryContainer.withValues(alpha: 0.35)
              : cs.surface,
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
