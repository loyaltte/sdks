import 'package:loyaltte_sdk/loyaltte_sdk.dart';

// region consent
Future<void> customerChoseChannels() async {
  final now = await Loyaltte.consent();
  print('push reachable: ${now.pushReachable}');
  await Loyaltte.setChannelConsent({ConsentChannel.sms: false, ConsentChannel.whatsapp: true});
}
// endregion
