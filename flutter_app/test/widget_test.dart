import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:cdk_issue_monitor/main.dart';
import 'package:cdk_issue_monitor/models/cdk_issue.dart';
import 'package:cdk_issue_monitor/screens/report_issue_screen.dart';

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
    // Technical number at the start without separator punctuation must remain intact
    expect(
      scrubSequentialNumberPrefix('404 gateway error when opening Parts lookup'),
      '404 gateway error when opening Parts lookup',
    );
    expect(
      scrubSequentialNumberPrefix('2026 model year VIN decoder fails'),
      '2026 model year VIN decoder fails',
    );
  });

  testWidgets('CDK Issue Monitor renders Google SSO gate cleanly',
      (WidgetTester tester) async {
    await tester.pumpWidget(const CdkIssueMonitorApp());
    expect(find.text('CDK Issue Monitor'), findsOneWidget);
    expect(find.text('Continue with Google Single Sign-On'), findsOneWidget);
  });

  testWidgets('ReportIssueScreen renders Multi-Issue Gemini field and permission button',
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
  });
}
