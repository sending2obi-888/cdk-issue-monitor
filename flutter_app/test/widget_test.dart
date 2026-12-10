import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cdk_issue_monitor/main.dart';
import 'package:cdk_issue_monitor/models/cdk_gemini_insights.dart';
import 'package:cdk_issue_monitor/models/cdk_issue.dart';
import 'package:cdk_issue_monitor/screens/gemini_insights_screen.dart';
import 'package:cdk_issue_monitor/screens/report_issue_screen.dart';
import 'package:cdk_issue_monitor/services/cdk_sync_service.dart';

void main() {
  test('scrubSequentialNumberPrefix removes leading issue numbers while preserving technical numbers', () {
    expect(
      scrubSequentialNumberPrefix('1. Service RO screen freezes for 30 seconds'),
      'Service RO screen freezes for 30 seconds',
    );
    expect(
      scrubSequentialNumberPrefix('2) Mobile App login returns 404 error'),
      'Mobile App login returns 404 error',
    );
    expect(
      scrubSequentialNumberPrefix('(3) Parts invoice PDF export fails on 2026 vehicles'),
      'Parts invoice PDF export fails on 2026 vehicles',
    );
    expect(
      scrubSequentialNumberPrefix('[4] Cashier receipt printer queue stuck'),
      'Cashier receipt printer queue stuck',
    );
    expect(
      scrubSequentialNumberPrefix('#5: Appointments calendar blank on Safari'),
      'Appointments calendar blank on Safari',
    );
    expect(
      scrubSequentialNumberPrefix('Issue 6 - Push MFA prompt never arrives'),
      'Push MFA prompt never arrives',
    );
    expect(
      scrubSequentialNumberPrefix('• 7. Deal jacket upload stalls at 99%'),
      'Deal jacket upload stalls at 99%',
    );
    expect(
      scrubSequentialNumberPrefix('404 gateway error when opening Parts lookup'),
      '404 gateway error when opening Parts lookup',
    );
  });

  test('CdkGeminiInsightsReport serializes and formats Preston Automotive Group brief cleanly', () {
    final report = CdkGeminiInsightsReport.fromJson({
      'generatedAt': '2026-11-30T02:15:00Z',
      'analyzedIssueCount': 3,
      'platformScope': 'All Platforms',
      'executiveSummary': 'Multi-rooftop CRM session & store-context contention.',
      'prestonOperationalImpact': 'Slows BDC lead response across Preston Automotive Group stores.',
      'causalLinks': [
        {
          'clusterTitle': 'Store Context & Token Desync',
          'relatedIssueCodes': ['CDK-1001', 'CDK-1002'],
          'affectedPlatforms': 'Website & Mobile App',
          'rootCauseAnalysis': 'Stale storeId claim during token refresh.',
          'multiLocationImpact': 'Leads assigned to wrong rooftop.'
        }
      ],
      'quickestCodingChanges': [
        {
          'priorityRank': 1,
          'changeTitle': 'Atomic OAuth Refresh Queue + Explicit Store Header',
          'speedCategory': 'Immediate Quick Win',
          'resolvesIssueCodes': ['CDK-1001', 'CDK-1002'],
          'technicalHypothesis': 'Concurrent mobile/web requests race on token rotation.',
          'recommendedCodeChange': 'Add single-flight refresh mutex and X-Preston-Store-Id header.'
        }
      ],
      'coreUiMethodology': [
        {
          'principleTitle': 'Persistent Multi-Rooftop Store Context Bar',
          'targetWorkflow': 'Cross-Dealership BDC & Showroom Desking',
          'currentPainPoint': 'Hidden store context causes accidental cross-store edits.',
          'recommendedMethodology': 'Pin an always-visible dealership switcher with color-coded store pills.'
        }
      ],
    });
    expect(report.causalLinks.single.relatedIssueCodes, ['CDK-1001', 'CDK-1002']);
    expect(report.quickestCodingChanges.single.priorityRank, 1);
    expect(report.toMarkdownBrief(), contains('Preston Automotive Group'));
  });

  testWidgets('CDK Issue Monitor opens directly to Search & View workspace even when signed out',
      (WidgetTester tester) async {
    await tester.pumpWidget(const CdkIssueMonitorApp());
    expect(find.text('CDK Issue Monitor'), findsOneWidget);
    expect(find.text('Search & View'), findsWidgets);
    expect(find.text('Sign in'), findsOneWidget);
  });

  testWidgets('Top bar icons and buttons never overlap on narrow 360dp cell phone screens',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1.0;
    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
    });

    await tester.pumpWidget(const CdkIssueMonitorApp());
    await tester.pump();

    final logoRect = tester.getRect(find.byIcon(Icons.fact_check_rounded));
    final titleRect = tester.getRect(find.text('CDK Issue Monitor'));
    final syncBtnRect = tester.getRect(find.byIcon(Icons.sync_rounded));
    final signInRect = tester.getRect(find.text('Sign in'));

    // Verify left-to-right ordering with positive spacing and zero overlap
    expect(logoRect.right, lessThan(titleRect.left));
    expect(titleRect.right, lessThan(syncBtnRect.left));
    expect(syncBtnRect.right, lessThan(signInRect.left));
  });

  testWidgets('ReportIssueScreen renders Multi-Issue Gemini field, 1-5 Urgency Rank, and permission button',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: ReportIssueScreen(onIssueCreated: (_) {}),
        ),
      ),
    );
    expect(find.text('Multi-Issue Bulk Input (Google Gemini)'), findsOneWidget);
    expect(find.text('Grant Gemini Permission'), findsOneWidget);
    expect(find.text('Parse & Create Separate Tickets'), findsOneWidget);
    expect(find.text('1 • Not Urgent'), findsOneWidget);
    expect(find.text('5 • Urgent'), findsOneWidget);
  });

  testWidgets('GeminiInsightsScreen renders Page 3 Preston Automotive Group CRM Lab',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: GeminiInsightsScreen(),
        ),
      ),
    );
    expect(find.text('Gemini CRM Diagnostics & UI Lab'), findsOneWidget);
    expect(find.text('Preston Automotive Group • Multi-Rooftop CRM'), findsOneWidget);
    expect(find.text('Analyze Issues with Gemini'), findsWidgets);
  });

  test('CdkIssue.copyWith updates issue description and 1-5 urgency rank while preserving metadata', () {
    const original = CdkIssue(
      id: 'iss_1',
      issueCode: 'CDK-1001',
      issueNumber: 1001,
      platform: 'Website',
      description: 'Original description',
      evidenceLink: 'https://example.com',
      status: 'Open',
      attachments: <IssueAttachment>[],
      notes: <IssueNote>[],
      createdByEmail: 'sending2obi@gmail.com',
      createdByName: 'Obi',
      createdAt: '2026-11-30T01:00:00Z',
      updatedAt: '2026-11-30T01:00:00Z',
      statusUpdatedAt: '2026-11-30T01:00:00Z',
    );
    expect(original.urgency, isNull);
    expect(original.urgencyShortLabel, 'Unranked');

    final rankedUrgent = original.copyWith(
      description: 'Updated description with exact steps to reproduce',
      urgency: 5,
      updatedAt: '2026-12-04T15:30:00Z',
      urgencyUpdatedAt: '2026-12-04T15:30:00Z',
    );
    expect(rankedUrgent.issueCode, 'CDK-1001');
    expect(rankedUrgent.description, 'Updated description with exact steps to reproduce');
    expect(rankedUrgent.urgency, 5);
    expect(rankedUrgent.urgencyShortLabel, '5/5 • Urgent');
    expect(CdkIssue.formatUrgencyForSheet(rankedUrgent.urgency), '5 - Urgent');
    expect(CdkIssue.normalizeUrgency('1 - Not Urgent'), 1);
    expect(CdkIssue.normalizeUrgency('5 - Urgent'), 5);

    final clearedUrgency = rankedUrgent.copyWith(urgency: null);
    expect(clearedUrgency.urgency, isNull);
    expect(CdkIssue.formatUrgencyForSheet(clearedUrgency.urgency), '');
  });

  test('Persistent login stays signed in across restarts and expired tokens until manual signOut', () async {
    final svc = CdkSyncService.instance;
    addTearDown(() async {
      await svc.signOut();
    });

    // 1. Backwards-compatible upgrade from older local cache without 'signedIn' key
    svc.applyLocalStoreMapForTest(<String, dynamic>{
      'userEmail': 'sending2obi@gmail.com',
      'userName': 'Obi',
      'geminiPermissionGranted': true,
    });
    expect(svc.signedIn, isTrue);
    expect(svc.userEmail, 'sending2obi@gmail.com');
    expect(svc.geminiPermissionGranted, isTrue);
    // Even without an active in-memory Gemini token yet, startup prompt should NOT re-nag
    expect(svc.shouldShowStartupGeminiPermissionPrompt, isFalse);

    // 2. Round-trip persisted local store map preserves signedIn: true even when short-lived OAuth tokens are absent
    final savedSnapshot = svc.buildLocalStoreMapForTest();
    expect(savedSnapshot['signedIn'], isTrue);
    expect(savedSnapshot['geminiPermissionGranted'], isTrue);

    await svc.signOut();
    expect(svc.signedIn, isFalse);
    expect(svc.userEmail, isEmpty);

    // Restoring saved signed-in snapshot keeps user logged in indefinitely
    svc.applyLocalStoreMapForTest(savedSnapshot);
    expect(svc.signedIn, isTrue);
    expect(svc.userEmail, 'sending2obi@gmail.com');

    // 3. Explicit manual signOut writes signedIn: false so user stays signed out after manual logout
    await svc.signOut();
    final signedOutSnapshot = svc.buildLocalStoreMapForTest();
    expect(signedOutSnapshot['signedIn'], isFalse);
    svc.applyLocalStoreMapForTest(signedOutSnapshot);
    expect(svc.signedIn, isFalse);
  });
}
