import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';
import 'screens/gemini_insights_screen.dart';
import 'screens/report_issue_screen.dart';
import 'screens/search_issues_screen.dart';
import 'services/cdk_sync_service.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const CdkIssueMonitorApp());
}

class CdkIssueMonitorApp extends StatefulWidget {
  const CdkIssueMonitorApp({super.key});

  @override
  State<CdkIssueMonitorApp> createState() => _CdkIssueMonitorAppState();
}

class _CdkIssueMonitorAppState extends State<CdkIssueMonitorApp>
    with WidgetsBindingObserver {
  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    CdkSyncService.instance.initialize();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      // Automatically sync every time the app is opened or brought to foreground
      CdkSyncService.instance.syncOnAppOpen();
    }
  }

  @override
  Widget build(BuildContext context) {
    final colorScheme = ColorScheme.fromSeed(
      seedColor: const Color(0xFF1158C7),
      brightness: Brightness.light,
    );

    return MaterialApp(
      title: 'CDK Issue Monitor',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        useMaterial3: true,
        colorScheme: colorScheme,
        scaffoldBackgroundColor: const Color(0xFFF3F6FA),
      ),
      home: const _HomeShell(),
    );
  }
}

class _HomeShell extends StatefulWidget {
  const _HomeShell();

  @override
  State<_HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<_HomeShell> {
  int _selectedIndex = 0; // 0 = Report Issue, 1 = Search & View Issues
  String? _jumpToIssueId;
  bool _permissionDialogOpen = false;

  @override
  void initState() {
    super.initState();
    CdkSyncService.instance.addListener(_maybePromptGeminiPermission);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _maybePromptGeminiPermission();
    });
  }

  @override
  void dispose() {
    CdkSyncService.instance.removeListener(_maybePromptGeminiPermission);
    super.dispose();
  }

  void _maybePromptGeminiPermission() {
    final svc = CdkSyncService.instance;
    if (!mounted ||
        _permissionDialogOpen ||
        !svc.shouldShowStartupGeminiPermissionPrompt) {
      return;
    }
    _permissionDialogOpen = true;
    svc.markGeminiPromptShown();
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) {
        _permissionDialogOpen = false;
        return;
      }
      _showGeminiPermissionDialog(context);
    });
  }

  Future<void> _showGeminiPermissionDialog(BuildContext context) async {
    final svc = CdkSyncService.instance;
    final cs = Theme.of(context).colorScheme;
    final emailLabel =
        svc.userEmail.isNotEmpty ? svc.userEmail : 'your signed-in Gmail account';

    try {
      await showDialog<void>(
        context: context,
        builder: (dialogCtx) {
          return AlertDialog(
            icon: Icon(Icons.auto_awesome_rounded, color: cs.primary, size: 32),
            title: const Text('Allow Google Gemini Ticket Parsing?'),
            content: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 440),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'To parse multi-issue descriptions and sequentially numbered lists into separate tickets, CDK Issue Monitor requests Google Gemini permission for $emailLabel.',
                    style: const TextStyle(height: 1.45),
                  ),
                  const SizedBox(height: 14),
                  Container(
                    padding: const EdgeInsets.all(12),
                    decoration: BoxDecoration(
                      color: cs.surfaceContainerHighest.withValues(alpha: 0.55),
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: cs.outlineVariant),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Permissions Requested:',
                          style: Theme.of(dialogCtx)
                              .textTheme
                              .labelLarge
                              ?.copyWith(fontWeight: FontWeight.w700),
                        ),
                        const SizedBox(height: 6),
                        const Text(
                          '• Google Gemini / Generative Language API (uses OAuth tokens from your signed-in Gmail account — no API keys needed)\n'
                          '• Google Cloud Platform OAuth scope for Gemini model invocation',
                          style: TextStyle(fontSize: 12.5, height: 1.45),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.of(dialogCtx).pop(),
                child: const Text('Not Now'),
              ),
              FilledButton.icon(
                onPressed: () async {
                  Navigator.of(dialogCtx).pop();
                  final ok = await svc.requestGeminiPermission();
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context).showSnackBar(
                    SnackBar(
                      content: Text(
                        ok
                            ? 'Google Gemini permission granted for ${svc.userEmail}!'
                            : 'Gemini permission was not granted yet. You can grant it anytime on the Report Issue page.',
                      ),
                    ),
                  );
                },
                icon: const Icon(Icons.verified_user_outlined, size: 18),
                label: const Text('Allow Gemini Access'),
              ),
            ],
          );
        },
      );
    } finally {
      _permissionDialogOpen = false;
    }
  }

  Future<void> _openSpreadsheet(String url) async {
    final uri = Uri.tryParse(url);
    if (uri != null) {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: CdkSyncService.instance,
      builder: (context, _) {
        final svc = CdkSyncService.instance;
        final cs = Theme.of(context).colorScheme;
        final isWide = MediaQuery.sizeOf(context).width >= 820;

        return Scaffold(
          appBar: AppBar(
            backgroundColor: Colors.white,
            surfaceTintColor: Colors.transparent,
            title: Row(
              children: [
                Container(
                  width: 34,
                  height: 34,
                  decoration: BoxDecoration(
                    color: const Color(0xFF12233D),
                    borderRadius: BorderRadius.circular(9),
                  ),
                  child: const Icon(
                    Icons.fact_check_rounded,
                    color: Colors.white,
                    size: 19,
                  ),
                ),
                const SizedBox(width: 10),
                const Flexible(
                  child: Text(
                    'CDK Issue Monitor',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 17,
                    ),
                  ),
                ),
              ],
            ),
            actions: [
              if (svc.signedIn) ...[
                if (!svc.geminiPermissionGranted)
                  IconButton(
                    tooltip: 'Grant Google Gemini Permission (${svc.userEmail})',
                    onPressed: () => _showGeminiPermissionDialog(context),
                    icon: Icon(Icons.auto_awesome_outlined, color: cs.primary),
                  ),
                if (svc.spreadsheetUrl.isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 8),
                    child: OutlinedButton.icon(
                      onPressed: () => _openSpreadsheet(svc.spreadsheetUrl),
                      icon: const Icon(Icons.table_chart_outlined, size: 16),
                      label: const Text('Google Sheet'),
                    ),
                  ),
                IconButton(
                  tooltip: 'Sync with Google Drive now',
                  onPressed: svc.isSyncing ? null : () => svc.syncOnAppOpen(),
                  icon: svc.isSyncing
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.sync_rounded),
                ),
                Padding(
                  padding: const EdgeInsets.only(right: 12),
                  child: PopupMenuButton<String>(
                    tooltip: svc.userEmail,
                    onSelected: (v) {
                      if (v == 'gemini_perm') {
                        _showGeminiPermissionDialog(context);
                      } else if (v == 'signout') {
                        svc.signOut();
                      }
                    },
                    child: Chip(
                      avatar: CircleAvatar(
                        backgroundColor: const Color(0xFF12233D),
                        child: Text(
                          (svc.userEmail.isNotEmpty ? svc.userEmail[0] : 'G')
                              .toUpperCase(),
                          style: const TextStyle(
                              color: Colors.white, fontSize: 11),
                        ),
                      ),
                      label: ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 150),
                        child: Text(
                          svc.userEmail.isNotEmpty
                              ? svc.userEmail
                              : 'Signed In',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                    itemBuilder: (_) => [
                      PopupMenuItem<String>(
                        value: 'gemini_perm',
                        child: Row(
                          children: [
                            Icon(
                              svc.geminiPermissionGranted
                                  ? Icons.verified_rounded
                                  : Icons.auto_awesome_rounded,
                              size: 18,
                              color: svc.geminiPermissionGranted
                                  ? Colors.green
                                  : cs.primary,
                            ),
                            const SizedBox(width: 8),
                            Text(
                              svc.geminiPermissionGranted
                                  ? 'Gemini Connected'
                                  : 'Grant Gemini Permission',
                            ),
                          ],
                        ),
                      ),
                      const PopupMenuItem<String>(
                        value: 'signout',
                        child: Text('Sign out'),
                      ),
                    ],
                  ),
                ),
              ] else
                Padding(
                  padding: const EdgeInsets.only(right: 12),
                  child: FilledButton.tonalIcon(
                    onPressed: svc.isBusy ? null : svc.signInWithGoogle,
                    icon: const Icon(Icons.login_rounded, size: 18),
                    label: const Text('Sign in with Google'),
                  ),
                ),
            ],
            bottom: PreferredSize(
              preferredSize: const Size.fromHeight(1),
              child: Divider(height: 1, color: cs.outlineVariant),
            ),
          ),
          body: !svc.signedIn
              ? _buildSsoGate(context, svc)
              : Row(
                  children: [
                    if (isWide)
                      NavigationRail(
                        backgroundColor: Colors.white,
                        selectedIndex: _selectedIndex,
                        labelType: NavigationRailLabelType.all,
                        onDestinationSelected: (idx) =>
                            setState(() => _selectedIndex = idx),
                        destinations: [
                          const NavigationRailDestination(
                            icon: Icon(Icons.add_circle_outline_rounded),
                            selectedIcon: Icon(Icons.add_circle_rounded),
                            label: Text('Report Issue'),
                          ),
                          NavigationRailDestination(
                            icon: Badge(
                              isLabelVisible: svc.issues.isNotEmpty,
                              label: Text('${svc.issues.length}'),
                              child: const Icon(Icons.manage_search_rounded),
                            ),
                            label: const Text('Search & View'),
                          ),
                          const NavigationRailDestination(
                            icon: Icon(Icons.psychology_outlined),
                            selectedIcon: Icon(Icons.psychology_rounded),
                            label: Text('Gemini Insights'),
                          ),
                        ],
                      ),
                    if (isWide)
                      VerticalDivider(width: 1, color: cs.outlineVariant),
                    Expanded(
                      child: _selectedIndex == 0
                          ? ReportIssueScreen(
                              onIssueCreated: (createdId) {
                                setState(() {
                                  _jumpToIssueId = createdId;
                                  _selectedIndex = 1;
                                });
                              },
                            )
                          : _selectedIndex == 1
                              ? SearchIssuesScreen(
                                  initialSelectedIssueId: _jumpToIssueId,
                                )
                              : GeminiInsightsScreen(
                                  onJumpToIssue: (issueId) {
                                    setState(() {
                                      _jumpToIssueId = issueId;
                                      _selectedIndex = 1;
                                    });
                                  },
                                ),
                    ),
                  ],
                ),
          bottomNavigationBar: (!svc.signedIn || isWide)
              ? null
              : NavigationBar(
                  selectedIndex: _selectedIndex,
                  onDestinationSelected: (idx) =>
                      setState(() => _selectedIndex = idx),
                  destinations: [
                    const NavigationDestination(
                      icon: Icon(Icons.add_circle_outline_rounded),
                      selectedIcon: Icon(Icons.add_circle_rounded),
                      label: 'Report Issue',
                    ),
                    NavigationDestination(
                      icon: Badge(
                        isLabelVisible: svc.issues.isNotEmpty,
                        label: Text('${svc.issues.length}'),
                        child: const Icon(Icons.manage_search_rounded),
                      ),
                      label: 'Search & View',
                    ),
                    const NavigationDestination(
                      icon: Icon(Icons.psychology_outlined),
                      selectedIcon: Icon(Icons.psychology_rounded),
                      label: 'Gemini Insights',
                    ),
                  ],
                ),
        );
      },
    );
  }

  Widget _buildSsoGate(BuildContext context, CdkSyncService svc) {
    final cs = Theme.of(context).colorScheme;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: Card(
          elevation: 0,
          margin: const EdgeInsets.all(20),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(18),
            side: BorderSide(color: cs.outlineVariant),
          ),
          child: Padding(
            padding: const EdgeInsets.all(32),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 56,
                  height: 56,
                  decoration: BoxDecoration(
                    color: cs.primaryContainer,
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Icon(
                    Icons.verified_user_outlined,
                    color: cs.primary,
                    size: 28,
                  ),
                ),
                const SizedBox(height: 16),
                Text(
                  'Sign in with Google',
                  style: Theme.of(context)
                      .textTheme
                      .headlineSmall
                      ?.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 8),
                Text(
                  'No API keys or OAuth keys required. Your CDK issue database, uploaded evidence files, and live Google Spreadsheet are stored directly in your own Google Drive and sync automatically on every device.',
                  textAlign: TextAlign.center,
                  style: TextStyle(color: cs.onSurfaceVariant, height: 1.5),
                ),
                if (svc.lastError != null && svc.lastError!.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Text(
                    svc.lastError!,
                    style: TextStyle(color: cs.error, fontSize: 12.5),
                    textAlign: TextAlign.center,
                  ),
                ],
                const SizedBox(height: 24),
                FilledButton.icon(
                  onPressed: svc.isBusy ? null : svc.signInWithGoogle,
                  icon: svc.isBusy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(
                              strokeWidth: 2, color: Colors.white),
                        )
                      : const Icon(Icons.account_circle_outlined),
                  label: Text(svc.isBusy
                      ? 'Signing in & preparing Google Sheet…'
                      : 'Continue with Google Single Sign-On'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
