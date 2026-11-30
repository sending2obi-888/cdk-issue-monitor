import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import '../models/cdk_gemini_insights.dart';
import '../models/cdk_issue.dart';
import '../services/cdk_sync_service.dart';

class GeminiInsightsScreen extends StatefulWidget {
  final void Function(String issueId)? onJumpToIssue;

  const GeminiInsightsScreen({
    super.key,
    this.onJumpToIssue,
  });

  @override
  State<GeminiInsightsScreen> createState() => _GeminiInsightsScreenState();
}

class _GeminiInsightsScreenState extends State<GeminiInsightsScreen> {
  String _platformScope = 'All Platforms'; // 'All Platforms' | 'Website' | 'Mobile App'
  bool _includeResolved = false;
  bool _analyzing = false;
  bool _requestingPerm = false;

  Future<void> _grantPermission() async {
    if (_requestingPerm) return;
    setState(() => _requestingPerm = true);
    try {
      final ok = await CdkSyncService.instance.requestGeminiPermission();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            ok
                ? 'Google Gemini permission active for ${CdkSyncService.instance.userEmail}!'
                : (CdkSyncService.instance.lastError ??
                    'Gemini permission was not granted.'),
          ),
        ),
      );
    } finally {
      if (mounted) setState(() => _requestingPerm = false);
    }
  }

  Future<void> _runAnalysis() async {
    if (_analyzing) return;
    setState(() => _analyzing = true);
    try {
      await CdkSyncService.instance.generateGeminiIssueInsights(
        platformScope: _platformScope,
        includeResolved: _includeResolved,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Gemini causal analysis, coding fixes & CRM UI methodology updated and synced to Google Drive!',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('$e')),
      );
    } finally {
      if (mounted) setState(() => _analyzing = false);
    }
  }

  Future<void> _copyMarkdownBrief(CdkGeminiInsightsReport report) async {
    await Clipboard.setData(ClipboardData(text: report.toMarkdownBrief()));
    if (!mounted) return;
    ScaffoldMessenger.of(context).showSnackBar(
      const SnackBar(
        content: Text('Copied full CDK Engineering & UI Brief to clipboard!'),
      ),
    );
  }

  void _openIssueByCode(String code, List<CdkIssue> allIssues) {
    if (widget.onJumpToIssue == null) return;
    final clean = code.trim().toUpperCase();
    for (final issue in allIssues) {
      if (issue.issueCode.toUpperCase() == clean) {
        widget.onJumpToIssue!(issue.id);
        return;
      }
    }
  }

  String _formatTimestamp(String iso) {
    final dt = DateTime.tryParse(iso);
    if (dt == null) return iso;
    return DateFormat('MMM d, y • h:mm a').format(dt.toLocal());
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: CdkSyncService.instance,
      builder: (context, _) {
        final svc = CdkSyncService.instance;
        final cs = Theme.of(context).colorScheme;
        final allIssues = svc.issues;
        final matchingCount = allIssues.where((iss) {
          if (!_includeResolved && iss.status == 'Resolved') return false;
          if (_platformScope == 'Website' && iss.platform != 'Website') {
            return false;
          }
          if (_platformScope == 'Mobile App' && iss.platform != 'Mobile App') {
            return false;
          }
          return true;
        }).length;

        final report = svc.latestInsightsReport;
        final emailLabel = svc.userEmail.isNotEmpty
            ? svc.userEmail
            : 'signed-in Gmail account';

        return Align(
          alignment: Alignment.topCenter,
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 980),
            child: SingleChildScrollView(
              padding: const EdgeInsets.fromLTRB(20, 24, 20, 56),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  // Header + Preston Automotive Group CRM Context Badge
                  Wrap(
                    spacing: 12,
                    runSpacing: 8,
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              Icon(Icons.psychology_rounded,
                                  color: cs.primary, size: 26),
                              const SizedBox(width: 8),
                              Flexible(
                                child: Text(
                                  'Gemini CRM Diagnostics & UI Lab',
                                  style: Theme.of(context)
                                      .textTheme
                                      .headlineSmall
                                      ?.copyWith(
                                        fontWeight: FontWeight.w700,
                                        letterSpacing: -0.4,
                                      ),
                                ),
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Multi-location CRM root-cause synthesis, fastest coding fixes, and core UI methodology for Preston Automotive Group dealerships.',
                            style: Theme.of(context)
                                .textTheme
                                .bodyMedium
                                ?.copyWith(color: cs.onSurfaceVariant),
                          ),
                        ],
                      ),
                      Container(
                        padding: const EdgeInsets.symmetric(
                            horizontal: 12, vertical: 6),
                        decoration: BoxDecoration(
                          color: const Color(0xFF12233D),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: const Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(Icons.storefront_rounded,
                                size: 15, color: Colors.white),
                            SizedBox(width: 6),
                            Text(
                              'Preston Automotive Group • Multi-Rooftop CRM',
                              style: TextStyle(
                                color: Colors.white,
                                fontSize: 11.5,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 18),

                  // Controls & Gemini Permission Card
                  Card(
                    elevation: 0,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(16),
                      side: BorderSide(color: cs.outlineVariant),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Wrap(
                            spacing: 12,
                            runSpacing: 12,
                            alignment: WrapAlignment.spaceBetween,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: [
                              Wrap(
                                spacing: 10,
                                runSpacing: 10,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  DropdownButtonHideUnderline(
                                    child: Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 12),
                                      decoration: BoxDecoration(
                                        borderRadius: BorderRadius.circular(10),
                                        border:
                                            Border.all(color: cs.outlineVariant),
                                      ),
                                      child: DropdownButton<String>(
                                        value: _platformScope,
                                        onChanged: _analyzing
                                            ? null
                                            : (v) {
                                                if (v != null) {
                                                  setState(
                                                      () => _platformScope = v);
                                                }
                                              },
                                        items: const [
                                          DropdownMenuItem(
                                            value: 'All Platforms',
                                            child: Text('All CDK Platforms'),
                                          ),
                                          DropdownMenuItem(
                                            value: 'Website',
                                            child: Text('CDK Website Only'),
                                          ),
                                          DropdownMenuItem(
                                            value: 'Mobile App',
                                            child: Text('CDK Mobile App Only'),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                  FilterChip(
                                    label: const Text('Include Resolved Issues'),
                                    selected: _includeResolved,
                                    onSelected: _analyzing
                                        ? null
                                        : (v) => setState(
                                            () => _includeResolved = v),
                                  ),
                                  Text(
                                    '$matchingCount ${matchingCount == 1 ? 'issue' : 'issues'} in scope',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontWeight: FontWeight.w600,
                                      color: cs.onSurfaceVariant,
                                    ),
                                  ),
                                ],
                              ),
                              Wrap(
                                spacing: 10,
                                runSpacing: 8,
                                crossAxisAlignment: WrapCrossAlignment.center,
                                children: [
                                  if (!svc.geminiPermissionGranted)
                                    OutlinedButton.icon(
                                      onPressed: _requestingPerm
                                          ? null
                                          : _grantPermission,
                                      icon: const Icon(Icons.lock_open_rounded,
                                          size: 16),
                                      label:
                                          const Text('Grant Gemini Permission'),
                                    ),
                                  if (report != null)
                                    OutlinedButton.icon(
                                      onPressed: () =>
                                          _copyMarkdownBrief(report),
                                      icon: const Icon(Icons.copy_rounded,
                                          size: 16),
                                      label: const Text('Copy Brief'),
                                    ),
                                  FilledButton.icon(
                                    onPressed: _analyzing ? null : _runAnalysis,
                                    icon: _analyzing
                                        ? const SizedBox(
                                            width: 16,
                                            height: 16,
                                            child: CircularProgressIndicator(
                                              strokeWidth: 2,
                                              color: Colors.white,
                                            ),
                                          )
                                        : const Icon(
                                            Icons.auto_awesome_rounded,
                                            size: 18,
                                          ),
                                    label: Text(
                                      _analyzing
                                          ? 'Analyzing with Gemini…'
                                          : (report == null
                                              ? 'Analyze Issues with Gemini'
                                              : 'Refresh Gemini Analysis'),
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                          const SizedBox(height: 10),
                          Row(
                            children: [
                              Icon(
                                svc.geminiPermissionGranted
                                    ? Icons.verified_rounded
                                    : Icons.info_outline_rounded,
                                size: 15,
                                color: svc.geminiPermissionGranted
                                    ? Colors.green
                                    : cs.primary,
                              ),
                              const SizedBox(width: 6),
                              Expanded(
                                child: Text(
                                  svc.geminiPermissionGranted
                                      ? 'Authenticated via Gmail OAuth ($emailLabel) • Reports sync across all your devices via Google Drive.'
                                      : 'Uses Google Gemini tokens from $emailLabel (no API keys). You will be prompted for permission if not yet granted.',
                                  style: TextStyle(
                                    fontSize: 12,
                                    color: cs.onSurfaceVariant,
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                  const SizedBox(height: 20),

                  if (report == null)
                    _buildEmptyInsightsCard(context, cs, allIssues.length)
                  else ...[
                    // Metadata bar
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Text(
                        'Last generated ${_formatTimestamp(report.generatedAt)} • Analyzed ${report.analyzedIssueCount} ${report.analyzedIssueCount == 1 ? 'issue' : 'issues'} (${report.platformScope})',
                        style: TextStyle(
                          fontSize: 12.5,
                          fontWeight: FontWeight.w600,
                          color: cs.onSurfaceVariant,
                        ),
                      ),
                    ),

                    // Section 1: Executive Summary & Preston Operational Impact
                    _SectionCard(
                      icon: Icons.summarize_rounded,
                      accentColor: const Color(0xFF1158C7),
                      title:
                          '1. Executive Summary & Preston Automotive Group CRM Impact',
                      subtitle:
                          'Cross-rooftop synthesis across Website & Mobile App CRM workflows',
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            report.executiveSummary,
                            style: const TextStyle(fontSize: 14, height: 1.55),
                          ),
                          if (report.prestonOperationalImpact.isNotEmpty) ...[
                            const SizedBox(height: 14),
                            Container(
                              padding: const EdgeInsets.all(14),
                              decoration: BoxDecoration(
                                color: cs.primaryContainer.withValues(alpha: 0.25),
                                borderRadius: BorderRadius.circular(12),
                                border: Border.all(
                                    color: cs.primary.withValues(alpha: 0.3)),
                              ),
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: [
                                  Row(
                                    children: [
                                      Icon(Icons.store_mall_directory_rounded,
                                          size: 17, color: cs.primary),
                                      const SizedBox(width: 6),
                                      Text(
                                        'Multi-Location Dealership Impact (Preston Automotive Group)',
                                        style: TextStyle(
                                          fontWeight: FontWeight.w700,
                                          fontSize: 12.5,
                                          color: cs.primary,
                                        ),
                                      ),
                                    ],
                                  ),
                                  const SizedBox(height: 6),
                                  Text(
                                    report.prestonOperationalImpact,
                                    style: const TextStyle(
                                        fontSize: 13.5, height: 1.5),
                                  ),
                                ],
                              ),
                            ),
                          ],
                        ],
                      ),
                    ),
                    const SizedBox(height: 18),

                    // Section 2: Causal Links & Root-Cause Clusters
                    _SectionCard(
                      icon: Icons.hub_rounded,
                      accentColor: const Color(0xFFB45309),
                      title: '2. Causal Links & Shared Root-Cause Clusters',
                      subtitle:
                          'How seemingly separate Website and Mobile App symptoms trace back to shared underlying causes',
                      child: Column(
                        children: report.causalLinks.map((cluster) {
                          return Container(
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.all(15),
                            decoration: BoxDecoration(
                              color: cs.surfaceContainerLowest,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: cs.outlineVariant),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Text(
                                      cluster.clusterTitle,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                        fontSize: 14.5,
                                      ),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 8, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: cs.secondaryContainer,
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                      child: Text(
                                        cluster.affectedPlatforms,
                                        style: TextStyle(
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w600,
                                          color: cs.onSecondaryContainer,
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                if (cluster.relatedIssueCodes.isNotEmpty) ...[
                                  const SizedBox(height: 8),
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 6,
                                    children:
                                        cluster.relatedIssueCodes.map((code) {
                                      return ActionChip(
                                        visualDensity: VisualDensity.compact,
                                        label: Text(
                                          code,
                                          style: const TextStyle(
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                        onPressed: () =>
                                            _openIssueByCode(code, allIssues),
                                      );
                                    }).toList(),
                                  ),
                                ],
                                const SizedBox(height: 8),
                                Text(
                                  cluster.rootCauseAnalysis,
                                  style: const TextStyle(
                                      fontSize: 13.5, height: 1.5),
                                ),
                                if (cluster.multiLocationImpact.isNotEmpty) ...[
                                  const SizedBox(height: 8),
                                  Text(
                                    'Store Impact: ${cluster.multiLocationImpact}',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      fontStyle: FontStyle.italic,
                                      color: cs.onSurfaceVariant,
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          );
                        }).toList(),
                      ),
                    ),
                    const SizedBox(height: 18),

                    // Section 3: Fastest Coding Changes Hypotheses
                    _SectionCard(
                      icon: Icons.bolt_rounded,
                      accentColor: const Color(0xFF15803D),
                      title:
                          '3. High-Impact Coding Changes (Fastest Path to Resolution)',
                      subtitle:
                          'Prioritized engineering hypotheses ranked by speed-to-resolution and ticket leverage',
                      child: Column(
                        children: report.quickestCodingChanges.map((fix) {
                          return Container(
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.all(15),
                            decoration: BoxDecoration(
                              color: cs.surfaceContainerLowest,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: cs.outlineVariant),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 8, vertical: 3),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFF15803D),
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                      child: Text(
                                        'Priority #${fix.priorityRank}',
                                        style: const TextStyle(
                                          color: Colors.white,
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 8, vertical: 3),
                                      decoration: BoxDecoration(
                                        color: Colors.green.withValues(alpha: 0.14),
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                      child: Text(
                                        fix.speedCategory,
                                        style: const TextStyle(
                                          color: Color(0xFF166534),
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w700,
                                        ),
                                      ),
                                    ),
                                    Text(
                                      fix.changeTitle,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                        fontSize: 14.5,
                                      ),
                                    ),
                                  ],
                                ),
                                if (fix.resolvesIssueCodes.isNotEmpty) ...[
                                  const SizedBox(height: 8),
                                  Wrap(
                                    spacing: 6,
                                    runSpacing: 6,
                                    children:
                                        fix.resolvesIssueCodes.map((code) {
                                      return ActionChip(
                                        visualDensity: VisualDensity.compact,
                                        label: Text(
                                          code,
                                          style: const TextStyle(
                                            fontSize: 11.5,
                                            fontWeight: FontWeight.w700,
                                          ),
                                        ),
                                        onPressed: () =>
                                            _openIssueByCode(code, allIssues),
                                      );
                                    }).toList(),
                                  ),
                                ],
                                const SizedBox(height: 8),
                                Text(
                                  'Hypothesis: ${fix.technicalHypothesis}',
                                  style: const TextStyle(
                                      fontSize: 13.5, height: 1.48),
                                ),
                                const SizedBox(height: 8),
                                Container(
                                  width: double.infinity,
                                  padding: const EdgeInsets.all(11),
                                  decoration: BoxDecoration(
                                    color: cs.surfaceContainerHighest
                                        .withValues(alpha: 0.45),
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                  child: Text(
                                    'Recommended Code Change: ${fix.recommendedCodeChange}',
                                    style: const TextStyle(
                                      fontSize: 13,
                                      height: 1.48,
                                      fontWeight: FontWeight.w500,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          );
                        }).toList(),
                      ),
                    ),
                    const SizedBox(height: 18),

                    // Section 4: Core Application UI Methodology
                    _SectionCard(
                      icon: Icons.design_services_rounded,
                      accentColor: const Color(0xFF6D28D9),
                      title:
                          '4. Core Application UI Methodology for a More Functional CDK CRM',
                      subtitle:
                          'Actionable UX & frontend architecture patterns for multi-rooftop dealership teams',
                      child: Column(
                        children: report.coreUiMethodology.map((ui) {
                          return Container(
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 12),
                            padding: const EdgeInsets.all(15),
                            decoration: BoxDecoration(
                              color: cs.surfaceContainerLowest,
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(color: cs.outlineVariant),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Wrap(
                                  spacing: 8,
                                  runSpacing: 6,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: [
                                    Text(
                                      ui.principleTitle,
                                      style: const TextStyle(
                                        fontWeight: FontWeight.w700,
                                        fontSize: 14.5,
                                      ),
                                    ),
                                    Container(
                                      padding: const EdgeInsets.symmetric(
                                          horizontal: 8, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: const Color(0xFFEDE9FE),
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                      child: Text(
                                        ui.targetWorkflow,
                                        style: const TextStyle(
                                          fontSize: 11.5,
                                          fontWeight: FontWeight.w600,
                                          color: Color(0xFF5B21B6),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                                if (ui.currentPainPoint.isNotEmpty) ...[
                                  const SizedBox(height: 6),
                                  Text(
                                    'Current Friction: ${ui.currentPainPoint}',
                                    style: TextStyle(
                                      fontSize: 12.5,
                                      color: cs.onSurfaceVariant,
                                    ),
                                  ),
                                ],
                                const SizedBox(height: 8),
                                Text(
                                  ui.recommendedMethodology,
                                  style: const TextStyle(
                                      fontSize: 13.5, height: 1.5),
                                ),
                              ],
                            ),
                          );
                        }).toList(),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildEmptyInsightsCard(
    BuildContext context,
    ColorScheme cs,
    int totalIssuesCount,
  ) {
    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: cs.outlineVariant),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 28, vertical: 40),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560),
            child: Column(
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: cs.primaryContainer,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(
                    Icons.psychology_rounded,
                    color: cs.primary,
                    size: 30,
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  totalIssuesCount == 0
                      ? 'Log CDK Issues to Generate Gemini Diagnostics'
                      : 'Ready to Synthesize $totalIssuesCount Logged CDK ${totalIssuesCount == 1 ? 'Issue' : 'Issues'}',
                  textAlign: TextAlign.center,
                  style: Theme.of(context)
                      .textTheme
                      .titleMedium
                      ?.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 8),
                Text(
                  'Google Gemini will analyze your reported CDK Website and Mobile App tickets with full context of Preston Automotive Group\'s multi-location dealership CRM workflows to uncover shared causal links, rank the fastest coding changes, and recommend core CRM UI methodologies.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: cs.onSurfaceVariant, height: 1.5),
                ),
                const SizedBox(height: 20),
                FilledButton.icon(
                  onPressed:
                      (_analyzing || totalIssuesCount == 0) ? null : _runAnalysis,
                  icon: const Icon(Icons.auto_awesome_rounded, size: 18),
                  label: const Text('Analyze Issues with Gemini'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _SectionCard extends StatelessWidget {
  final IconData icon;
  final Color accentColor;
  final String title;
  final String subtitle;
  final Widget child;

  const _SectionCard({
    required this.icon,
    required this.accentColor,
    required this.title,
    required this.subtitle,
    required this.child,
  });

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return Card(
      elevation: 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(16),
        side: BorderSide(color: cs.outlineVariant),
      ),
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Container(
                  width: 38,
                  height: 38,
                  decoration: BoxDecoration(
                    color: accentColor.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Icon(icon, color: accentColor, size: 21),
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
                            .titleMedium
                            ?.copyWith(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 2),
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
            const SizedBox(height: 16),
            child,
          ],
        ),
      ),
    );
  }
}
