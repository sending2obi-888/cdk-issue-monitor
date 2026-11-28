import 'package:flutter_test/flutter_test.dart';
import 'package:cdk_issue_monitor/main.dart';

void main() {
  testWidgets('CDK Issue Monitor renders Google SSO gate cleanly',
      (WidgetTester tester) async {
    await tester.pumpWidget(const CdkIssueMonitorApp());
    expect(find.text('CDK Issue Monitor'), findsOneWidget);
    expect(find.text('Continue with Google Single Sign-On'), findsOneWidget);
  });
}
