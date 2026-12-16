import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cdk_issue_monitor/main.dart';
import 'package:cdk_issue_monitor/models/cdk_gemini_insights.dart';
import 'package:cdk_issue_monitor/models/cdk_issue.dart';
import 'package:cdk_issue_monitor/screens/gemini_insights_screen.dart';
import 'package:cdk_issue_monitor/screens/report_issue_screen.dart';
import 'package:cdk_issue_monitor/services/auth_credentials.dart';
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

  test('PBKDF2-HMAC-SHA256 verifier rejects invalid passwords and persists Admin password session until signOut',
      () async {
    // Verify RFC-compliant PBKDF2-HMAC-SHA256 derivation deterministic vector
    final dk = derivePbkdf2Sha256(
      password: 'password',
      salt: Uint8List.fromList(utf8.encode('salt')),
      iterations: 2,
    );
    final dkHex = dk.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    expect(
      dkHex,
      'ae4d0c95af6b46d32d0adff928f06dd02a303f8ef3c251dfd6e2d85a95474c43',
    );

    // Reject unknown user or wrong password
    expect(
      verifyLocalAccountCredentials(
        username: 'ObiOnyeador',
        password: 'wrong-password',
      ),
      isNull,
    );
    expect(
      verifyLocalAccountCredentials(
        username: 'UnknownAccount',
        password: 'wrong-password',
      ),
      isNull,
    );

    // Persist Admin password session indefinitely across restarts until manual signOut
    final svc = CdkSyncService.instance;
    addTearDown(() async {
      await svc.signOut();
    });

    svc.applyLocalStoreMapForTest(<String, dynamic>{
      'signedIn': true,
      'authMethod': 'password',
      'username': 'ObiOnyeador',
      'userRole': 'Admin',
      'userEmail': 'sending2obi@gmail.com',
      'userName': 'Obi Onyeador',
    });
    expect(svc.signedIn, isTrue);
    expect(svc.authMethod, 'password');
    expect(svc.username, 'ObiOnyeador');
    expect(svc.userRole, 'Admin');
    expect(svc.isAdmin, isTrue);
    expect(svc.accountDisplayLabel, 'ObiOnyeador • Admin');

    final snapshot = svc.buildLocalStoreMapForTest();
    expect(snapshot['authMethod'], 'password');
    expect(snapshot['username'], 'ObiOnyeador');
    expect(snapshot['userRole'], 'Admin');

    await svc.signOut();
    expect(svc.signedIn, isFalse);
    expect(svc.authMethod, isEmpty);
    expect(svc.username, isEmpty);
    expect(svc.isAdmin, isFalse);
  });

  testWidgets('Tapping Sign in opens dual Sign-In modal with Username & Password and Google SSO',
      (WidgetTester tester) async {
    final svc = CdkSyncService.instance;
    svc.applyLocalStoreMapForTest(<String, dynamic>{'signedIn': false});
    addTearDown(() {
      svc.applyLocalStoreMapForTest(<String, dynamic>{'signedIn': false});
    });

    await tester.pumpWidget(const CdkIssueMonitorApp());
    await tester.pump();

    await tester.tap(find.text('Sign in').first);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 350));

    expect(find.text('Sign in to CDK Issue Monitor'), findsOneWidget);
    expect(find.byKey(const Key('login_username_field')), findsOneWidget);
    expect(find.byKey(const Key('login_password_field')), findsOneWidget);
    expect(find.byKey(const Key('login_credentials_submit_btn')), findsOneWidget);
    expect(find.byKey(const Key('login_google_sso_btn')), findsOneWidget);
    expect(find.text('Continue with Google Single Sign-On'), findsOneWidget);

    // Submitting wrong credentials shows validation error inside dialog
    await tester.enterText(
      find.byKey(const Key('login_username_field')),
      'ObiOnyeador',
    );
    await tester.enterText(
      find.byKey(const Key('login_password_field')),
      'NotTheRightPassword',
    );
    await tester.tap(find.byKey(const Key('login_credentials_submit_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));

    expect(find.text('Invalid username or password.'), findsOneWidget);
    expect(svc.signedIn, isFalse);

    await tester.tap(find.byTooltip('Close'));
    await tester.pump();
  });

  testWidgets(
      'Android back button/gesture returns from selected issue to issue list, and prompts Exit App / Cancel on issue list',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(412, 892);
    tester.view.devicePixelRatio = 1.0;

    int exitPopCount = 0;
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(SystemChannels.platform,
            (MethodCall call) async {
      if (call.method == 'SystemNavigator.pop') {
        exitPopCount++;
      }
      return null;
    });

    final svc = CdkSyncService.instance;
    svc.applyLocalStoreMapForTest(<String, dynamic>{
      'signedIn': false,
      'issues': <Map<String, dynamic>>[
        <String, dynamic>{
          'id': 'iss_test_1050',
          'issueCode': 'CDK-1050',
          'issueNumber': 1050,
          'platform': 'Mobile App',
          'description': 'Mobile App push notification delay on RO approval',
          'evidenceLink': '',
          'status': 'Open',
          'urgency': 4,
          'attachments': const <dynamic>[],
          'notes': const <dynamic>[],
          'createdByEmail': 'sending2obi@gmail.com',
          'createdByName': 'Obi Onyeador',
          'createdAt': '2026-12-15T21:00:13Z',
          'updatedAt': '2026-12-15T21:00:13Z',
          'statusUpdatedAt': '2026-12-15T21:00:13Z',
        },
        <String, dynamic>{
          'id': 'iss_test_1049',
          'issueCode': 'CDK-1049',
          'issueNumber': 1049,
          'platform': 'Website',
          'description': 'Website parts lookup timeout across rooftops',
          'evidenceLink': '',
          'status': 'In Progress',
          'urgency': 3,
          'attachments': const <dynamic>[],
          'notes': const <dynamic>[],
          'createdByEmail': 'sending2obi@gmail.com',
          'createdByName': 'Obi Onyeador',
          'createdAt': '2026-12-15T00:25:14Z',
          'updatedAt': '2026-12-15T00:25:14Z',
          'statusUpdatedAt': '2026-12-15T00:25:14Z',
        },
      ],
    });

    addTearDown(() {
      tester.view.resetPhysicalSize();
      tester.view.resetDevicePixelRatio();
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(SystemChannels.platform, null);
      svc.applyLocalStoreMapForTest(<String, dynamic>{
        'signedIn': false,
        'issues': const <dynamic>[],
      });
    });

    await tester.pumpWidget(const CdkIssueMonitorApp());
    await tester.pump();

    // Both issues appear in the issue list even when signed out
    expect(find.text('CDK-1050'), findsOneWidget);
    expect(find.text('CDK-1049'), findsOneWidget);
    expect(find.text('Back to Issue List'), findsNothing);

    // 1. Tap an issue to open the selected issue detail view
    await tester.tap(find.text('CDK-1050'));
    await tester.pump();

    expect(find.text('Back to Issue List'), findsOneWidget);
    expect(find.text('CDK-1049'), findsNothing);

    // 2. Trigger Android back button / back gesture while viewing the selected issue
    await tester.binding.handlePopRoute();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 200));

    // Must return to the issue list without closing or showing the exit pop-up
    expect(find.text('Back to Issue List'), findsNothing);
    expect(find.text('CDK-1050'), findsOneWidget);
    expect(find.text('CDK-1049'), findsOneWidget);
    expect(find.text('Exit App?'), findsNothing);
    expect(exitPopCount, 0);

    // 3. Trigger Android back button / back gesture while looking at the issue list
    await tester.binding.handlePopRoute();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    // Must open Exit App / Cancel confirmation pop-up
    expect(find.text('Exit App?'), findsOneWidget);
    expect(find.text('Would you like to exit CDK Issue Monitor?'), findsOneWidget);
    expect(find.byKey(const Key('exit_app_cancel_btn')), findsOneWidget);
    expect(find.byKey(const Key('exit_app_confirm_btn')), findsOneWidget);

    // 4. Tapping Cancel dismisses the pop-up and keeps the app open on the issue list
    await tester.tap(find.byKey(const Key('exit_app_cancel_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('Exit App?'), findsNothing);
    expect(find.text('CDK-1050'), findsOneWidget);
    expect(exitPopCount, 0);

    // 5. Trigger back again on issue list and confirm Exit App
    await tester.binding.handlePopRoute();
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));
    expect(find.text('Exit App?'), findsOneWidget);

    await tester.tap(find.byKey(const Key('exit_app_confirm_btn')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(exitPopCount, 1);
  });
}
