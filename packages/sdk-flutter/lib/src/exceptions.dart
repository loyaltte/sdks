import 'package:flutter/services.dart';

/// Why a call failed. Branch on this, not on the message. The names mirror the native cores' codes
/// (`ErrorCode` on Android, `LoyaltteError.code` on iOS); the original is kept in [LoyaltteException.nativeCode].
enum LoyaltteErrorCode {
  /// `Loyaltte.init` has not been called (or it failed).
  notInitialized('NOT_INITIALIZED'),

  /// The key or address given to `init` is not usable (a secret key, a non-https address...).
  invalidConfiguration('INVALID_CONFIGURATION'),

  /// The call needs a signed-in customer: call `identify` first.
  notSignedIn('NOT_SIGNED_IN'),

  /// The session ended: ask your server for a new signature and `identify` again.
  sessionEnded('SESSION_ENDED'),

  /// No connection. Online-only calls fail fast; events and receipts wait in the queue.
  noConnection('NO_CONNECTION'),

  /// The publishable key is wrong or turned off.
  invalidKey('INVALID_KEY'),

  /// The signature is wrong, stale or for another install.
  forbidden('FORBIDDEN'),

  /// The account has this feature switched off.
  moduleOff('MODULE_OFF'),

  /// The request is invalid (for example a signature older than 15 minutes).
  validation('VALIDATION'),

  /// Signing in is busy or not set up on the account.
  conflict('CONFLICT'),

  /// The server said to slow down.
  rateLimited('RATE_LIMITED'),

  /// The server failed.
  serverError('SERVER_ERROR'),

  /// The retry limit was reached; whatever was waiting stays queued.
  retriesExhausted('RETRIES_EXHAUSTED'),

  /// An event was dropped before sending (reserved name, too large...).
  eventRejected('EVENT_REJECTED'),

  /// An argument was wrong; nothing was sent.
  invalidArgument('INVALID_ARGUMENT'),

  /// The call was cancelled.
  cancelled('CANCELLED'),

  /// This platform cannot do that (for example an FCM token on iOS).
  unsupported('UNSUPPORTED'),

  /// Anything else.
  unknown('UNKNOWN');

  const LoyaltteErrorCode(this.wire);

  /// The code as the native side sends it.
  final String wire;

  /// Reads a native code; unknown strings become [unknown].
  static LoyaltteErrorCode fromWire(String? wire) =>
      values.firstWhere((c) => c.wire == wire, orElse: () => unknown);
}

/// Everything the SDK throws or reports.
class LoyaltteException implements Exception {
  /// Creates an exception.
  const LoyaltteException(
    this.code,
    this.message, {
    this.status,
    this.serverCode,
    this.nativeCode,
  });

  /// Maps a platform exception from the native bridge.
  factory LoyaltteException.fromPlatform(PlatformException e) {
    final details = e.details;
    final map = details is Map ? details : const <Object?, Object?>{};
    return LoyaltteException(
      LoyaltteErrorCode.fromWire(e.code),
      e.message ?? e.code,
      status: map['status'] is int ? map['status'] as int : null,
      serverCode: map['serverCode'] as String?,
      nativeCode: (map['nativeCode'] as String?) ?? e.code,
    );
  }

  /// Why it failed; branch on this.
  final LoyaltteErrorCode code;

  /// A human-readable explanation for logs (never contains keys or personal data).
  final String message;

  /// The HTTP status when the server answered.
  final int? status;

  /// The server's own error code (`FORBIDDEN`, `MODULE_OFF`...), when it sent one.
  final String? serverCode;

  /// The native core's own code, as the Android or iOS SDK reports it.
  final String? nativeCode;

  @override
  String toString() => 'LoyaltteException(${code.wire}: $message)';
}
