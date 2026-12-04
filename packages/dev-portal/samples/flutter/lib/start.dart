import 'package:flutter/widgets.dart';
import 'package:loyaltte_sdk/loyaltte_sdk.dart';

// region init
Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await Loyaltte.init(
    publishableKey: 'lak_…', // Settings › App push › Make an SDK key. Safe to ship.
    baseUrl: 'https://api.loyaltte.com', // without /api/v1, https only
  );
  runApp(const SizedBox());
}
// endregion

// region track
void onProductViewed() {
  Loyaltte.track('product_viewed', {'sku': 'K-1', 'price': 499});
}
// endregion

// region events
void listenForNativeEvents() {
  Loyaltte.events.listen((event) {
    switch (event) {
      case LoyaltteSessionEndedEvent():
        // show your sign-in again
        break;
      case LoyaltteErrorEvent(:final error):
        debugPrint('Loyaltte: ${error.code.wire}');
      case LoyalttePausedEvent() || LoyaltteUnsupportedVersionEvent():
        break;
    }
  });
}
// endregion
