import 'exceptions.dart';

/// Where a push token comes from.
enum PushProvider {
  /// Firebase Cloud Messaging (Android).
  fcm,

  /// Huawei Push Kit (Android; stored by Loyaltte, not sent to yet).
  hms,

  /// Apple Push Notification service (iOS), the token as lower-case hex.
  apns,
}

/// The notification permission as the app knows it.
enum PushPermission {
  /// Allowed.
  granted,

  /// Quietly delivered (iOS).
  provisional,

  /// Refused.
  denied,

  /// Not asked yet.
  notDetermined,
}

/// A messaging channel a customer can consent to.
enum ConsentChannel {
  /// SMS.
  sms,

  /// WhatsApp.
  whatsapp,

  /// Email.
  email,
}

/// Why the SDK stopped sending something by itself.
enum PausedReason {
  /// The publishable key was refused.
  invalidKey,

  /// Event intake is off for the account.
  eventsOff,

  /// Push registration is off for the account.
  pushOff,

  /// The customer opted out in the app.
  optedOut,
}

/// The result of `Loyaltte.identify`.
class IdentifyResult {
  /// Creates a result.
  const IdentifyResult({required this.signedIn, this.firstName, this.sessionExpiresAt});

  /// `true`: signed in. `false`: the signature was good but the customer is not in the programme.
  final bool signedIn;

  /// The customer's first name.
  final String? firstName;

  /// When the session ends (about 30 days).
  final DateTime? sessionExpiresAt;
}

/// One action button on a push.
class NotificationButton {
  /// Creates a button.
  const NotificationButton({required this.id, required this.label, required this.deepLink});

  /// `b1` to `b3`: pass it as `action` to `handleNotificationOpen`.
  final String id;

  /// The button's text.
  final String label;

  /// Where the button goes; empty when it has no link of its own or the link was not safe (only `https` and your own
  /// app's scheme are passed on).
  final String deepLink;
}

/// What Loyaltte puts in every push's data (the `lyt_*` keys).
class LoyaltteNotification {
  /// Creates a notification.
  const LoyaltteNotification({
    required this.messageId,
    required this.buttons,
    required this.silent,
    required this.data,
    this.deepLink,
    this.imageUrl,
  });

  /// The campaign message id (what a receipt names).
  final String messageId;

  /// Where a tap should go. The bridge passes on only `https` links and your own app's scheme (else `null`).
  final String? deepLink;

  /// A picture (`https` only, else `null`).
  final String? imageUrl;

  /// Up to three action buttons.
  final List<NotificationButton> buttons;

  /// A data-only push: nothing is shown.
  final bool silent;

  /// The business's own data values.
  final Map<String, String> data;
}

/// One message in the signed-in customer's inbox.
class InboxMessage {
  /// Creates a message.
  const InboxMessage({
    required this.id,
    required this.title,
    required this.body,
    required this.data,
    required this.read,
    this.imageUrl,
    this.deepLink,
    this.messageId,
    this.createdAt,
  });

  /// The id: pass it to `markRead` or `deleteMessages`.
  final String id;

  /// The headline.
  final String title;

  /// The message text.
  final String body;

  /// A picture.
  final String? imageUrl;

  /// Where tapping it should go. The bridge passes on only `https` links and your own app's scheme (else `null`).
  final String? deepLink;

  /// The business's own key/values.
  final Map<String, Object?> data;

  /// The campaign message this came from.
  final String? messageId;

  /// When it was sent.
  final DateTime? createdAt;

  /// Whether the customer has read it.
  final bool read;
}

/// One page of the inbox, newest first.
class Inbox {
  /// Creates a page.
  const Inbox({required this.messages, required this.unread, required this.more, this.nextPageCursor});

  /// The messages on this page.
  final List<InboxMessage> messages;

  /// Unread messages in the whole inbox.
  final int unread;

  /// `true` when older messages exist.
  final bool more;

  /// Pass to `getInbox(before: ...)` for the next page; `null` on the last page.
  final String? nextPageCursor;
}

/// The member card: points, tier, member code and the QR payload for the till.
class Member {
  /// Creates a card.
  const Member({
    required this.pointsBalance,
    required this.currency,
    required this.rewards,
    required this.vouchers,
    this.firstName,
    this.pointsValue,
    this.pointsExpiringSoon,
    this.tierName,
    this.memberCode,
    this.qrPayload,
    this.qrExpiresAt,
    this.qrRefreshAfter,
    this.sessionExpiresAt,
  });

  /// The customer's first name.
  final String? firstName;

  /// Points the customer has now.
  final int pointsBalance;

  /// What the points are worth, as the account formats it (for example `310.00`).
  final String? pointsValue;

  /// The account's currency code.
  final String currency;

  /// Points that expire soon.
  final int? pointsExpiringSoon;

  /// The tier's name (for example `Gold`).
  final String? tierName;

  /// The code to read out at a till; `null` when the account has it off.
  final String? memberCode;

  /// The text to draw as a QR code. It rotates: draw it fresh and call `getMember` again after [qrRefreshAfter].
  final String? qrPayload;

  /// When the QR stops working.
  final DateTime? qrExpiresAt;

  /// When to fetch a new QR.
  final DateTime? qrRefreshAfter;

  /// Rewards the customer can use, as sent.
  final List<Map<String, Object?>> rewards;

  /// Vouchers the customer holds, as sent.
  final List<Map<String, Object?>> vouchers;

  /// When the session ends.
  final DateTime? sessionExpiresAt;
}

/// The customer's own yes or no on one channel.
class ChannelConsent {
  /// Creates a consent.
  const ChannelConsent({required this.channel, required this.subscribed, required this.status});

  /// `sms`, `whatsapp` or `email`.
  final String channel;

  /// Whether the customer said yes.
  final bool subscribed;

  /// The account's status text (for example `opted_in`).
  final String status;
}

/// This install's push state and the signed-in customer's channel choices.
class Consent {
  /// Creates a consent.
  const Consent({required this.channels, this.pushOptedOut, this.pushReachable});

  /// Whether this install is opted out of pushes (`null` when unknown).
  final bool? pushOptedOut;

  /// Whether a push can reach this install now.
  final bool? pushReachable;

  /// The signed-in customer's choice per channel; empty when nobody is signed in.
  final List<ChannelConsent> channels;
}

/// What the SDK knows about itself right now.
class LoyaltteStatus {
  /// Creates a status.
  const LoyaltteStatus({
    required this.platform,
    required this.sdkVersion,
    required this.signedIn,
    required this.optedOut,
    required this.features,
    this.installId,
    this.supported,
    this.minSupportedVersion,
  });

  /// `android` or `ios`.
  final String platform;

  /// The native core's version (sent as `X-Loyaltte-SDK`).
  final String sdkVersion;

  /// This install's id; your server signs it into the identify signature.
  final String? installId;

  /// A customer is signed in.
  final bool signedIn;

  /// The customer opted out in the app.
  final bool optedOut;

  /// `null` when the server did not say; `false` when this SDK is older than the account's minimum.
  final bool? supported;

  /// The oldest SDK version the account supports.
  final String? minSupportedVersion;

  /// The account's feature switches (for example `events`, `push`).
  final Map<String, bool> features;
}

/// Something the native core reported on its own. See `Loyaltte.events`.
sealed class LoyaltteEvent {
  const LoyaltteEvent();
}

/// A background failure (a batch was refused, retries ran out...). Never contains personal data.
class LoyaltteErrorEvent extends LoyaltteEvent {
  /// Creates the event.
  const LoyaltteErrorEvent(this.error);

  /// What failed.
  final LoyaltteException error;
}

/// The SDK stopped (`paused`) or resumed sending something.
class LoyalttePausedEvent extends LoyaltteEvent {
  /// Creates the event.
  const LoyalttePausedEvent(this.reason, {required this.paused});

  /// What was paused.
  final PausedReason reason;

  /// `true` when stopped, `false` when resumed.
  final bool paused;
}

/// The session ended: sign the customer in again.
class LoyaltteSessionEndedEvent extends LoyaltteEvent {
  /// Creates the event.
  const LoyaltteSessionEndedEvent();
}

/// This SDK is older than the account's minimum. It keeps working; update the dependency.
class LoyaltteUnsupportedVersionEvent extends LoyaltteEvent {
  /// Creates the event.
  const LoyaltteUnsupportedVersionEvent(this.minSupportedVersion);

  /// The oldest supported version.
  final String? minSupportedVersion;
}
