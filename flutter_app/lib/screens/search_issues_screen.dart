import 'package:material_ui/material_ui.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';
import '../models/cdk_issue.dart';
import '../services/cdk_sync_service.dart';

class SearchIssuesScreen extends StatefulWidget {
  final String? initialSelectedIssueId;
  final VoidCallback? onDetailClosed;

  const SearchIssuesScreen({
    super.key,
    this.initialSelectedIssueId,
    this.onDetailClosed,
  });

  @override
  State<SearchIssuesScreen> createState() => SearchIssuesScreenState();
}

class SearchIssuesScreenState extends State<SearchIssuesScreen> {
  final _searchCtrl = TextEditingController();
  final _noteCtrl = TextEditingController();
  final _editDescCtrl = TextEditingController();

  String _platformFilter = 'All';
  String _statusFilter = 'All';
  String _urgencyFilter = 'All'; // 'All' | '1'..'5' | 'high' | 'unranked'
  String _sortBy = 'newest'; // 'newest' | 'urgency_desc' | 'urgency_asc'
  String? _selectedIssueId;
  String? _editingDescIssueId;
  bool _mobileDetailOpen = false;
  bool _isWideWorkspace = false;
  bool _savingNote = false;
  bool _savingDesc = false;

  bool get isMobileIssueDetailOpen => !_isWideWorkspace && _mobileDetailOpen;

  /// Closes the selected issue detail view on mobile/single-pane layouts and returns
  /// to the issue list. Returns `true` if detail was open and closed, `false` if
  /// the user is already viewing the issue list.
  bool closeMobileIssueDetailIfOpen() {
    final hasMatchingIssues =
        _filteredIssues(CdkSyncService.instance.issues).isNotEmpty;
    if (!_isWideWorkspace && _mobileDetailOpen && hasMatchingIssues) {
      setState(() {
        _editingDescIssueId = null;
        _mobileDetailOpen = false;
      });
      widget.onDetailClosed?.call();
      return true;
    }
    if (_mobileDetailOpen && !hasMatchingIssues) {
      _mobileDetailOpen = false;
    }
    return false;
  }

  @override
  void initState() {
    super.initState();
    _selectedIssueId = widget.initialSelectedIssueId;
    if (widget.initialSelectedIssueId != null) {
      _mobileDetailOpen = true;
    }
  }

  @override
  void didUpdateWidget(covariant SearchIssuesScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialSelectedIssueId != null &&
        widget.initialSelectedIssueId != oldWidget.initialSelectedIssueId) {
      setState(() {
        _selectedIssueId = widget.initialSelectedIssueId;
        _editingDescIssueId = null;
        _mobileDetailOpen = true;
      });
    }
  }

  @override
  void dispose() {
    _searchCtrl.dispose();
    _noteCtrl.dispose();
    _editDescCtrl.dispose();
    super.dispose();
  }

  String _formatIso(String raw) {
    final dt = DateTime.tryParse(raw)?.toLocal();
    if (dt == null) return raw;
    return DateFormat('MMM d, yyyy • h:mm a').format(dt);
  }

  Color _statusBg(String status) {
    switch (status) {
      case 'In Progress':
        return const Color(0xFFFEF3C7);
      case 'Unresolved':
        return const Color(0xFFFEE2E2);
      case 'Resolved':
        return const Color(0xFFD1FAE5);
      default:
        return const Color(0xFFDBEAFE);
    }
  }

  Color _statusFg(String status) {
    switch (status) {
      case 'In Progress':
        return const Color(0xFF92400E);
      case 'Unresolved':
        return const Color(0xFF991B1B);
      case 'Resolved':
        return const Color(0xFF065F46);
      default:
        return const Color(0xFF1E40AF);
    }
  }

  Color _urgencyBg(int? urgency, ColorScheme cs) {
    switch (urgency) {
      case 1:
        return const Color(0xFFECFDF5);
      case 2:
        return const Color(0xFFEFF6FF);
      case 3:
        return const Color(0xFFFEFCE8);
      case 4:
        return const Color(0xFFFFF7ED);
      case 5:
        return const Color(0xFFFEF2F2);
      default:
        return cs.surfaceContainerHighest;
    }
  }

  Color _urgencyFg(int? urgency, ColorScheme cs) {
    switch (urgency) {
      case 1:
        return const Color(0xFF065F46);
      case 2:
        return const Color(0xFF1E40AF);
      case 3:
        return const Color(0xFF854D0E);
      case 4:
        return const Color(0xFF9A3412);
      case 5:
        return const Color(0xFF991B1B);
      default:
        return cs.onSurfaceVariant;
    }
  }

  List<CdkIssue> _filteredIssues(List<CdkIssue> all) {
    final q = _searchCtrl.text.trim().toLowerCase();
    final filtered = all.where((issue) {
      if (_platformFilter != 'All' && issue.platform != _platformFilter) {
        return false;
      }
      if (_statusFilter != 'All' && issue.status != _statusFilter) {
        return false;
      }
      final u = CdkIssue.normalizeUrgency(issue.urgency);
      if (_urgencyFilter != 'All') {
        if (_urgencyFilter == 'unranked') {
          if (u != null) return false;
        } else if (_urgencyFilter == 'high') {
          if ((u ?? 0) < 4) return false;
        } else {
          final targetU = CdkIssue.normalizeUrgency(_urgencyFilter);
          if (targetU != null && u != targetU) return false;
        }
      }
      if (q.isNotEmpty) {
        final notesText = issue.notes
            .map((n) => '${n.text} ${n.authorName} ${n.authorEmail}')
            .join(' ');
        final attText = issue.attachments.map((a) => a.name).join(' ');
        final urgText =
            u != null ? 'urgency $u ${CdkIssue.urgencyLabels[u]}' : 'unranked';
        final hay = [
          issue.issueCode,
          issue.platform,
          issue.status,
          urgText,
          issue.description,
          issue.evidenceLink,
          issue.createdByEmail,
          notesText,
          attText,
        ].join(' ').toLowerCase();
        if (!hay.contains(q)) return false;
      }
      return true;
    }).toList();

    if (_sortBy == 'urgency_desc') {
      filtered.sort((a, b) {
        final ua = a.urgency ?? -1;
        final ub = b.urgency ?? -1;
        if (ub != ua) return ub.compareTo(ua);
        return b.issueNumber.compareTo(a.issueNumber);
      });
    } else if (_sortBy == 'urgency_asc') {
      filtered.sort((a, b) {
        final ua = a.urgency ?? 99;
        final ub = b.urgency ?? 99;
        if (ua != ub) return ua.compareTo(ub);
        return b.issueNumber.compareTo(a.issueNumber);
      });
    }

    return filtered;
  }

  Future<void> _openExternalUrl(String url) async {
    if (url.trim().isEmpty) return;
    final uri = Uri.tryParse(url.trim());
    if (uri != null) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    }
  }

  Future<void> _submitNote(String issueId) async {
    final txt = _noteCtrl.text.trim();
    if (txt.isEmpty) return;
    setState(() => _savingNote = true);
    try {
      await CdkSyncService.instance.addNoteToIssue(issueId, txt);
      _noteCtrl.clear();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
            content:
                Text('Note added & synced automatically to Drive and Sheet.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to add note: $e')),
      );
    } finally {
      if (mounted) setState(() => _savingNote = false);
    }
  }

  Future<void> _saveEditedDescription(CdkIssue issue) async {
    final nextDesc = _editDescCtrl.text.trim();
    if (nextDesc.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Issue description cannot be empty.')),
      );
      return;
    }
    if (nextDesc == issue.description) {
      setState(() => _editingDescIssueId = null);
      return;
    }

    setState(() => _savingDesc = true);
    try {
      await CdkSyncService.instance.updateIssueDescription(issue.id, nextDesc);
      if (!mounted) return;
      setState(() => _editingDescIssueId = null);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '${issue.issueCode} description updated & synced to Google Drive and Sheet!',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Failed to update description: $e')),
      );
    } finally {
      if (mounted) setState(() => _savingDesc = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: CdkSyncService.instance,
      builder: (context, _) {
        final cs = Theme.of(context).colorScheme;
        final allIssues = CdkSyncService.instance.issues;
        final filtered = _filteredIssues(allIssues);

        CdkIssue? selected;
        if (filtered.isNotEmpty) {
          selected = filtered.firstWhere(
            (i) => i.id == _selectedIssueId,
            orElse: () => filtered.first,
          );
          _selectedIssueId = selected.id;
        }

        final isCompactPhone = MediaQuery.sizeOf(context).width < 560;

        return Padding(
          padding: EdgeInsets.fromLTRB(
            isCompactPhone ? 12 : 20,
            isCompactPhone ? 12 : 20,
            isCompactPhone ? 12 : 20,
            24,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // Search & Filter Toolbar
              Card(
                elevation: 0,
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                  side: BorderSide(color: cs.outlineVariant),
                ),
                child: Padding(
                  padding: const EdgeInsets.all(14),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Wrap(
                        spacing: 12,
                        runSpacing: 8,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          ConstrainedBox(
                            constraints: const BoxConstraints(
                                minWidth: 200, maxWidth: 420),
                            child: TextField(
                              controller: _searchCtrl,
                              onChanged: (_) => setState(() {}),
                              decoration: const InputDecoration(
                                isDense: true,
                                prefixIcon: Icon(Icons.search_rounded),
                                hintText:
                                    'Search ID, description, urgency, notes...',
                                border: OutlineInputBorder(),
                              ),
                            ),
                          ),
                          DropdownButton<String>(
                            value: _platformFilter,
                            isDense: true,
                            style:
                                TextStyle(fontSize: 13, color: cs.onSurface),
                            items: const [
                              DropdownMenuItem(
                                  value: 'All', child: Text('All Platforms')),
                              DropdownMenuItem(
                                  value: 'Website', child: Text('CDK Website')),
                              DropdownMenuItem(
                                  value: 'Mobile App',
                                  child: Text('CDK Mobile App')),
                            ],
                            onChanged: (v) => setState(
                                () => _platformFilter = v ?? 'All'),
                          ),
                          DropdownButton<String>(
                            value: _urgencyFilter,
                            isDense: true,
                            style:
                                TextStyle(fontSize: 13, color: cs.onSurface),
                            items: const [
                              DropdownMenuItem(
                                  value: 'All', child: Text('All Urgencies')),
                              DropdownMenuItem(
                                  value: '5', child: Text('5 — Urgent')),
                              DropdownMenuItem(
                                  value: '4', child: Text('4 — High')),
                              DropdownMenuItem(
                                  value: '3', child: Text('3 — Moderate')),
                              DropdownMenuItem(
                                  value: '2', child: Text('2 — Low')),
                              DropdownMenuItem(
                                  value: '1', child: Text('1 — Not Urgent')),
                              DropdownMenuItem(
                                  value: 'high',
                                  child: Text('4–5 (High/Urgent)')),
                              DropdownMenuItem(
                                  value: 'unranked', child: Text('Unranked')),
                            ],
                            onChanged: (v) => setState(
                                () => _urgencyFilter = v ?? 'All'),
                          ),
                          DropdownButton<String>(
                            value: _sortBy,
                            isDense: true,
                            style:
                                TextStyle(fontSize: 13, color: cs.onSurface),
                            items: const [
                              DropdownMenuItem(
                                  value: 'newest',
                                  child: Text('Newest First')),
                              DropdownMenuItem(
                                  value: 'urgency_desc',
                                  child: Text('Urgency 5 → 1')),
                              DropdownMenuItem(
                                  value: 'urgency_asc',
                                  child: Text('Urgency 1 → 5')),
                            ],
                            onChanged: (v) =>
                                setState(() => _sortBy = v ?? 'newest'),
                          ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: Row(
                          children: [
                            'All',
                            ...CdkIssue.allStatuses,
                          ].map((st) {
                            final count = st == 'All'
                                ? allIssues.length
                                : allIssues
                                    .where((i) => i.status == st)
                                    .length;
                            return Padding(
                              padding: const EdgeInsets.only(right: 8),
                              child: ChoiceChip(
                                label: Text('$st ($count)'),
                                selected: _statusFilter == st,
                                onSelected: (_) =>
                                    setState(() => _statusFilter = st),
                              ),
                            );
                          }).toList(),
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 14),

              // Workspace
              Expanded(
                child: filtered.isEmpty
                    ? Center(
                        child: Text(
                          allIssues.isEmpty
                              ? 'No CDK issues logged yet. Submit an issue on Page 1.'
                              : 'No issues match your current search or filter.',
                          style: TextStyle(color: cs.onSurfaceVariant),
                        ),
                      )
                    : LayoutBuilder(
                        builder: (context, constraints) {
                          final isWide = constraints.maxWidth >= 860;
                          _isWideWorkspace = isWide;
                          if (isWide) {
                            return Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                SizedBox(
                                  width: 370,
                                  child: _buildIssueList(filtered),
                                ),
                                const SizedBox(width: 18),
                                Expanded(
                                  child: selected != null
                                      ? _buildIssueDetail(selected)
                                      : const SizedBox.shrink(),
                                ),
                              ],
                            );
                          }

                          if (_mobileDetailOpen && selected != null) {
                            return Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                TextButton.icon(
                                  onPressed: closeMobileIssueDetailIfOpen,
                                  icon: const Icon(Icons.arrow_back_rounded),
                                  label: const Text('Back to Issue List'),
                                ),
                                Expanded(child: _buildIssueDetail(selected)),
                              ],
                            );
                          }

                          return _buildIssueList(filtered);
                        },
                      ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _buildIssueList(List<CdkIssue> list) {
    final cs = Theme.of(context).colorScheme;
    return ListView.separated(
      itemCount: list.length,
      separatorBuilder: (_, _) => const SizedBox(height: 10),
      itemBuilder: (context, idx) {
        final item = list[idx];
        final isSel = item.id == _selectedIssueId;
        return InkWell(
          borderRadius: BorderRadius.circular(12),
          onTap: () => setState(() {
            if (_selectedIssueId != item.id) {
              _editingDescIssueId = null;
            }
            _selectedIssueId = item.id;
            _mobileDetailOpen = true;
          }),
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(
              color: isSel
                  ? cs.primaryContainer.withValues(alpha: 0.3)
                  : cs.surface,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(
                color: isSel ? cs.primary : cs.outlineVariant,
                width: isSel ? 1.6 : 1.0,
              ),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  mainAxisAlignment: MainAxisAlignment.spaceBetween,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Flexible(
                      child: Wrap(
                        spacing: 6,
                        runSpacing: 4,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: [
                          Text(
                            item.issueCode,
                            style: const TextStyle(
                                fontWeight: FontWeight.w700, fontSize: 13),
                          ),
                          Container(
                            padding: const EdgeInsets.symmetric(
                                horizontal: 7, vertical: 2),
                            decoration: BoxDecoration(
                              color: cs.surfaceContainerHighest,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              item.platform,
                              style: const TextStyle(
                                  fontSize: 11, fontWeight: FontWeight.w600),
                            ),
                          ),
                          _buildUrgencyPill(item.urgency, cs, compact: true),
                        ],
                      ),
                    ),
                    const SizedBox(width: 6),
                    _buildStatusPill(item.status),
                  ],
                ),
                const SizedBox(height: 8),
                Text(
                  item.description,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 14),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        _formatIso(item.updatedAt),
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                            fontSize: 11, color: cs.onSurfaceVariant),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Text(
                      '${item.notes.length} notes • ${item.attachments.length} files',
                      style: TextStyle(
                          fontSize: 11, color: cs.onSurfaceVariant),
                    ),
                  ],
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _buildStatusPill(String status) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 3),
      decoration: BoxDecoration(
        color: _statusBg(status),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        status,
        style: TextStyle(
          color: _statusFg(status),
          fontSize: 11.5,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }

  Widget _buildUrgencyPill(
    int? urgency,
    ColorScheme cs, {
    bool compact = false,
  }) {
    final u = CdkIssue.normalizeUrgency(urgency);
    final label = u == null
        ? 'Unranked'
        : (compact
            ? '$u/5 • ${CdkIssue.urgencyLabels[u]}'
            : 'Urgency $u • ${CdkIssue.urgencyLabels[u]}');
    return Container(
      padding: EdgeInsets.symmetric(
        horizontal: compact ? 7 : 10,
        vertical: compact ? 2 : 3,
      ),
      decoration: BoxDecoration(
        color: _urgencyBg(u, cs),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: _urgencyFg(u, cs),
          fontSize: compact ? 10.8 : 11.5,
          fontWeight: u == null ? FontWeight.w600 : FontWeight.w700,
        ),
      ),
    );
  }

  Widget _buildIssueDetail(CdkIssue issue) {
    final cs = Theme.of(context).colorScheme;
    final currentUrgency = CdkIssue.normalizeUrgency(issue.urgency);
    return Card(
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: cs.outlineVariant),
      ),
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(22),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                Flexible(
                  child: Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(
                        issue.issueCode,
                        style: Theme.of(context)
                            .textTheme
                            .titleLarge
                            ?.copyWith(fontWeight: FontWeight.w800),
                      ),
                      Chip(
                        label: Text('CDK ${issue.platform}'),
                        visualDensity: VisualDensity.compact,
                      ),
                      _buildStatusPill(issue.status),
                      _buildUrgencyPill(currentUrgency, cs),
                    ],
                  ),
                ),
              ],
            ),
            Text(
              'Reported ${_formatIso(issue.createdAt)}${issue.createdByEmail.isNotEmpty ? ' by ${issue.createdByEmail}' : ''}',
              style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
            ),
            const Divider(height: 28),

            // Urgency Rank Selector: 1 (Not Urgent) -> 5 (Urgent) or Unranked
            Text(
              'URGENCY RANK (1 = NOT URGENT → 5 = URGENT)',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.6,
                color: cs.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                ChoiceChip(
                  label: const Text('Unranked'),
                  selected: currentUrgency == null,
                  onSelected: (_) {
                    if (_urgencyFilter != 'All' &&
                        _urgencyFilter != 'unranked') {
                      setState(() => _urgencyFilter = 'All');
                    }
                    CdkSyncService.instance.updateIssueUrgency(issue.id, null);
                  },
                ),
                ...List.generate(5, (idx) {
                  final u = idx + 1;
                  final active = currentUrgency == u;
                  return ChoiceChip(
                    label: Text('$u • ${CdkIssue.urgencyLabels[u]}'),
                    selected: active,
                    selectedColor: _urgencyBg(u, cs),
                    labelStyle: TextStyle(
                      fontWeight: active ? FontWeight.w700 : FontWeight.w600,
                      color: active ? _urgencyFg(u, cs) : cs.onSurface,
                    ),
                    onSelected: (_) {
                      final nextVal = active ? null : u;
                      if (_urgencyFilter != 'All') {
                        final targetFilter =
                            CdkIssue.normalizeUrgency(_urgencyFilter);
                        if ((_urgencyFilter == 'unranked' &&
                                nextVal != null) ||
                            (_urgencyFilter == 'high' &&
                                (nextVal ?? 0) < 4) ||
                            (targetFilter != null &&
                                targetFilter != nextVal)) {
                          setState(() => _urgencyFilter = 'All');
                        }
                      }
                      CdkSyncService.instance
                          .updateIssueUrgency(issue.id, nextVal);
                    },
                  );
                }),
              ],
            ),
            const Divider(height: 28),

            // Target Platform Switcher: Website vs Mobile App
            Text(
              'TARGET PLATFORM',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.6,
                color: cs.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: ['Website', 'Mobile App'].map((pl) {
                final active = issue.platform == pl;
                return ChoiceChip(
                  avatar: Icon(
                    pl == 'Website'
                        ? Icons.desktop_windows_rounded
                        : Icons.smartphone_rounded,
                    size: 16,
                  ),
                  label: Text('CDK $pl'),
                  selected: active,
                  onSelected: (_) {
                    if (_platformFilter != 'All' && _platformFilter != pl) {
                      setState(() => _platformFilter = 'All');
                    }
                    CdkSyncService.instance.updateIssuePlatform(issue.id, pl);
                  },
                );
              }).toList(),
            ),
            const Divider(height: 28),

            // Status Selector: Open, In Progress, Unresolved, Resolved
            Text(
              'MARK ISSUE STATUS',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.6,
                color: cs.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: CdkIssue.allStatuses.map((st) {
                final active = issue.status == st;
                return ChoiceChip(
                  label: Text(st),
                  selected: active,
                  selectedColor: _statusBg(st),
                  labelStyle: TextStyle(
                    fontWeight: active ? FontWeight.w700 : FontWeight.w600,
                    color: active ? _statusFg(st) : cs.onSurface,
                  ),
                  onSelected: (_) =>
                      CdkSyncService.instance.updateIssueStatus(issue.id, st),
                );
              }).toList(),
            ),
            const Divider(height: 28),

            SizedBox(
              width: double.infinity,
              child: Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                runSpacing: 4,
                children: [
                  Text(
                    'ISSUE DESCRIPTION',
                    style: TextStyle(
                      fontSize: 11.5,
                      fontWeight: FontWeight.w700,
                      letterSpacing: 0.6,
                      color: cs.onSurfaceVariant,
                    ),
                  ),
                  if (_editingDescIssueId != issue.id)
                    TextButton.icon(
                      onPressed: () {
                        setState(() {
                          _editingDescIssueId = issue.id;
                          _editDescCtrl.text = issue.description;
                        });
                      },
                      icon: const Icon(Icons.edit_outlined, size: 16),
                      label: const Text('Edit Description'),
                    ),
                ],
              ),
            ),
            const SizedBox(height: 8),
            if (_editingDescIssueId == issue.id)
              Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  TextField(
                    controller: _editDescCtrl,
                    minLines: 3,
                    maxLines: 8,
                    autofocus: true,
                    decoration: const InputDecoration(
                      hintText: 'Update the issue description...',
                      border: OutlineInputBorder(),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      OutlinedButton(
                        onPressed: _savingDesc
                            ? null
                            : () => setState(() => _editingDescIssueId = null),
                        child: const Text('Cancel'),
                      ),
                      FilledButton.icon(
                        onPressed: _savingDesc
                            ? null
                            : () => _saveEditedDescription(issue),
                        icon: _savingDesc
                            ? const SizedBox(
                                width: 15,
                                height: 15,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                  color: Colors.white,
                                ),
                              )
                            : const Icon(Icons.check_rounded, size: 17),
                        label: Text(
                            _savingDesc ? 'Saving…' : 'Save Description'),
                      ),
                    ],
                  ),
                ],
              )
            else
              SelectableText(
                issue.description,
                style: const TextStyle(fontSize: 15, height: 1.5),
              ),

            if (issue.evidenceLink.isNotEmpty) ...[
              const Divider(height: 28),
              Text(
                'EVIDENCE LINK',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                  color: cs.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 8),
              OutlinedButton.icon(
                onPressed: () => _openExternalUrl(issue.evidenceLink),
                icon: const Icon(Icons.open_in_new_rounded, size: 16),
                label: Text(
                  issue.evidenceLink,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
            ],

            if (issue.attachments.isNotEmpty) ...[
              const Divider(height: 28),
              Text(
                'UPLOADED IMAGES & DOCUMENTS (${issue.attachments.length})',
                style: TextStyle(
                  fontSize: 11.5,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                  color: cs.onSurfaceVariant,
                ),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 10,
                runSpacing: 10,
                children: issue.attachments.map((att) {
                  return ActionChip(
                    avatar: Icon(
                      att.isImage
                          ? Icons.image_outlined
                          : Icons.description_outlined,
                      size: 18,
                    ),
                    label: Text(att.name),
                    onPressed: () => _openExternalUrl(
                      att.webViewLink.isNotEmpty
                          ? att.webViewLink
                          : CdkSyncService.instance.attachmentPreviewUrl(att),
                    ),
                  );
                }).toList(),
              ),
            ],

            const Divider(height: 28),
            Text(
              'ISSUE NOTES (${issue.notes.length})',
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
                letterSpacing: 0.6,
                color: cs.onSurfaceVariant,
              ),
            ),
            const SizedBox(height: 10),
            if (issue.notes.isEmpty)
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: Text(
                  'No notes added yet. Any note added below syncs automatically across devices and your Google Sheet.',
                  style: TextStyle(fontSize: 13, color: cs.onSurfaceVariant),
                ),
              )
            else
              Column(
                children: issue.notes.map((n) {
                  return Container(
                    width: double.infinity,
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: cs.surfaceContainerLowest,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: cs.outlineVariant),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                n.authorName,
                                overflow: TextOverflow.ellipsis,
                                style: const TextStyle(
                                    fontWeight: FontWeight.w700, fontSize: 12),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Text(
                              _formatIso(n.createdAt),
                              style: TextStyle(
                                  fontSize: 11, color: cs.onSurfaceVariant),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        SelectableText(n.text),
                      ],
                    ),
                  );
                }).toList(),
              ),

            const SizedBox(height: 6),
            TextField(
              controller: _noteCtrl,
              minLines: 2,
              maxLines: 4,
              decoration: const InputDecoration(
                hintText:
                    'Add a new note (automatically syncs to Google Drive & Google Sheet)...',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 10),
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton.icon(
                onPressed:
                    _savingNote ? null : () => _submitNote(issue.id),
                icon: const Icon(Icons.add_comment_rounded, size: 17),
                label: Text(_savingNote ? 'Syncing Note…' : 'Add Note'),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
