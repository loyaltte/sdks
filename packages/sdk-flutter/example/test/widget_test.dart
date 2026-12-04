import 'package:flutter_test/flutter_test.dart';
import 'package:loyaltte_sdk_example/main.dart';

void main() {
  testWidgets('the example shows its sections', (tester) async {
    await tester.pumpWidget(const ExampleApp());
    expect(find.text('Loyaltte SDK'), findsWidgets);
    expect(find.text('1. Events and the offline queue'), findsOneWidget);
  });
}
