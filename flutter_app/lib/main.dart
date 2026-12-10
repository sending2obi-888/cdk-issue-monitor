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

class _HomeShellState extends State<_HomeShell> with WidgetsBindingObserver {
  int _selectedIndex = 1; // Opens directly to Search & View Issues so past tickets appear immediately
  String? _jumpToIssueId;
  bool _permissionDialogOpen = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    CdkSyncService.instance.addListener(_maybePromptGeminiPermission);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _maybePromptGeminiPermission();
    });
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    CdkSyncService.instance.removeListener(_maybePromptGeminiPermission);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      CdkSyncService.instance.onAppResumed();
    }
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
        final screenWidth = MediaQuery.sizeOf(context).width;
        final isWide = screenWidth >= 820;
        final isCompactPhone = screenWidth < 560;

        return Scaffold(
          appBar: AppBar(
            automaticallyImplyLeading: false,
            backgroundColor: Colors.white,
            surfaceTintColor: Colors.transparent,
            titleSpacing: 0,
            title: Padding(
              padding: EdgeInsets.symmetric(
                horizontal: isCompactPhone ? 12 : 16,
              ),
              child: Row(
                children: [
                  // Top-left brand badge + title (Expanded prevents any overlap)
                  Expanded(
                    child: Row(
                      children: [
                        Container(
                          width: isCompactPhone ? 32 : 34,
                          height: isCompactPhone ? 32 : 34,
                          decoration: BoxDecoration(
                            color: const Color(0xFF12233D),
                            borderRadius: BorderRadius.circular(9),
                          ),
                          child: Icon(
                            Icons.fact_check_rounded,
                            color: Colors.white,
                            size: isCompactPhone ? 18 : 19,
                          ),
                        ),
                        SizedBox(width: isCompactPhone ? 8 : 10),
                        Expanded(
                          child: Text(
                            'CDK Issue Monitor',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontWeight: FontWeight.w700,
                              fontSize: isCompactPhone ? 15.5 : 17,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  SizedBox(width: isCompactPhone ? 8 : 12),

                  // Right-side controls with explicit spacing so buttons never crowd or collide
                  if (svc.spreadsheetUrl.isNotEmpty) ...[
                    if (!isCompactPhone)
                      OutlinedButton.icon(
                        onPressed: () => _openSpreadsheet(svc.spreadsheetUrl),
                        icon: const Icon(Icons.table_chart_outlined, size: 16),
                        label: const Text('Google Sheet'),
                        style: OutlinedButton.styleFrom(
                          visualDensity: VisualDensity.compact,
                        ),
                      )
                    else
                      SizedBox(
                        width: 38,
                        height: 38,
                        child: IconButton.outlined(
                          padding: EdgeInsets.zero,
                          tooltip: 'Open Google Sheet',
                          onPressed: () => _openSpreadsheet(svc.spreadsheetUrl),
                          style: IconButton.styleFrom(
                            side: BorderSide(color: cs.outlineVariant),
                          ),
                          icon: const Icon(
                            Icons.table_chart_outlined,
                            size: 19,
                          ),
                        ),
                      ),
                    const SizedBox(width: 8),
                  ],

                  SizedBox(
                    width: 38,
                    height: 38,
                    child: IconButton.outlined(
                      padding: EdgeInsets.zero,
                      tooltip: 'Refresh issues from Google Drive',
                      onPressed: svc.isSyncing
                          ? null
                          : () =>
                              svc.syncOnAppOpen(pushAfterMerge: svc.signedIn),
                      style: IconButton.styleFrom(
                        side: BorderSide(color: cs.outlineVariant),
                      ),
                      icon: svc.isSyncing
                          ? const SizedBox(
                              width: 17,
                              height: 17,
                              child: CircularProgressIndicator(strokeWidth: 2),
                            )
                          : const Icon(Icons.sync_rounded, size: 19),
                    ),
                  ),
                  const SizedBox(width: 8),

                  if (svc.signedIn) ...[
                    if (!svc.geminiPermissionGranted && !isCompactPhone) ...[
                      SizedBox(
                        width: 38,
                        height: 38,
                        child: IconButton.outlined(
                          padding: EdgeInsets.zero,
                          tooltip:
                              'Grant Google Gemini Permission (${svc.userEmail})',
                          onPressed: () => _showGeminiPermissionDialog(context),
                          style: IconButton.styleFrom(
                            side: BorderSide(color: cs.outlineVariant),
                          ),
                          icon: Icon(
                            Icons.auto_awesome_outlined,
                            color: cs.primary,
                            size: 19,
                          ),
                        ),
                      ),
                      const SizedBox(width: 8),
                    ],
                    PopupMenuButton<String>(
                      tooltip: svc.userEmail.isNotEmpty
                          ? svc.userEmail
                          : 'Account menu',
                      onSelected: (v) {
                        if (v == 'open_sheet' &&
                            svc.spreadsheetUrl.isNotEmpty) {
                          _openSpreadsheet(svc.spreadsheetUrl);
                        } else if (v == 'gemini_perm') {
                          _showGeminiPermissionDialog(context);
                        } else if (v == 'signout') {
                          svc.signOut();
                        }
                      },
                      child: Container(
                        height: 38,
                        padding: EdgeInsets.fromLTRB(
                          6,
                          4,
                          isCompactPhone ? 6 : 10,
                          4,
                        ),
                        decoration: BoxDecoration(
                          color: cs.surface,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: cs.outlineVariant),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            CircleAvatar(
                              radius: 13,
                              backgroundColor: const Color(0xFF12233D),
                              child: Text(
                                (svc.userEmail.isNotEmpty
                                        ? svc.userEmail[0]
                                        : 'G')
                                    .toUpperCase(),
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 11.5,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                            if (!isCompactPhone) ...[
                              const SizedBox(width: 8),
                              ConstrainedBox(
                                constraints:
                                    const BoxConstraints(maxWidth: 155),
                                child: Text(
                                  svc.userEmail.isNotEmpty
                                      ? svc.userEmail
                                      : 'Signed In',
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: const TextStyle(
                                    fontSize: 13,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                              ),
                            ],
                            const SizedBox(width: 2),
                            Icon(
                              Icons.arrow_drop_down_rounded,
                              size: 18,
                              color: cs.onSurfaceVariant,
                            ),
                          ],
                        ),
                      ),
                      itemBuilder: (_) => [
                        if (svc.userEmail.isNotEmpty)
                          PopupMenuItem<String>(
                            enabled: false,
                            child: Text(
                              svc.userEmail,
                              style: TextStyle(
                                fontSize: 12.5,
                                fontWeight: FontWeight.w700,
                                color: cs.onSurface,
                              ),
                            ),
                          ),
                        if (svc.spreadsheetUrl.isNotEmpty && isCompactPhone)
                          const PopupMenuItem<String>(
                            value: 'open_sheet',
                            child: Row(
                              children: [
                                Icon(Icons.table_chart_outlined, size: 18),
                                SizedBox(width: 8),
                                Text('Open Google Sheet'),
                              ],
                            ),
                          ),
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
                          child: Row(
                            children: [
                              Icon(Icons.logout_rounded, size: 18),
                              SizedBox(width: 8),
                              Text('Sign out'),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ] else
                    SizedBox(
                      height: 38,
                      child: FilledButton.tonalIcon(
                        onPressed: svc.isBusy ? null : svc.signInWithGoogle,
                        style: FilledButton.styleFrom(
                          padding: EdgeInsets.symmetric(
                            horizontal: isCompactPhone ? 12 : 14,
                          ),
                          visualDensity: VisualDensity.compact,
                        ),
                        icon: svc.isBusy
                            ? const SizedBox(
                                width: 15,
                                height: 15,
                                child:
                                    CircularProgressIndicator(strokeWidth: 2),
                              )
                            : const Icon(Icons.login_rounded, size: 17),
                        label: Text(
                          svc.isBusy ? 'Signing in…' : 'Sign in',
                          style: TextStyle(
                            fontSize: isCompactPhone ? 13 : 14,
                            fontWeight: FontWeight.w600,
                          ),
                        ),
                      ),
                    ),
                ],
              ),
            ),
            bottom: PreferredSize(
              preferredSize: Size.fromHeight(svc.signedIn ? 1 : 37),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Divider(height: 1, color: cs.outlineVariant),
                  if (!svc.signedIn)
                    Container(
                      width: double.infinity,
                      color: const Color(0xFFEFF6FF),
                      padding: const EdgeInsets.symmetric(
                          horizontal: 14, vertical: 7),
                      child: Row(
                        children: [
                          Icon(Icons.visibility_outlined,
                              size: 16, color: cs.primary),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              'Viewing live shared tickets (${svc.issues.length}) • Sign in with Google to add or edit',
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: FontWeight.w600,
                                color: cs.primary,
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                ],
              ),
            ),
          ),
          body: Row(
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
              if (isWide) VerticalDivider(width: 1, color: cs.outlineVariant),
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
          bottomNavigationBar: isWide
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
}
