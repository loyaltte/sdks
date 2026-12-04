import 'package:loyaltte_sdk/loyaltte_sdk.dart';

// region member
Future<void> showCard() async {
  final card = await Loyaltte.getMember();
  print('${card.pointsBalance} points, tier ${card.tierName}, code ${card.memberCode}');
  // draw card.qrPayload as a QR code; fetch a fresh one after card.qrRefreshAfter
}
// endregion

// region inbox
Future<void> showInbox() async {
  final page = await Loyaltte.getInbox();
  final older = page.more ? await Loyaltte.getInbox(before: page.nextPageCursor) : null;
  await Loyaltte.markRead([page.messages.first.id]); // or markRead() for all
  print('${page.unread} unread, ${older?.messages.length ?? 0} older');
}
// endregion

// region opt-out
Future<void> customerOptsOut() => Loyaltte.optOut(); // optIn() undoes it
// endregion
