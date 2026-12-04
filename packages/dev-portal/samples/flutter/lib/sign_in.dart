import 'package:loyaltte_sdk/loyaltte_sdk.dart';

/// Your own call to your own server: it checks who is logged in, then signs.
class SignedIdentity {
  SignedIdentity(this.customerId, this.signature, this.timestamp);
  final String customerId;
  final String signature;
  final int timestamp;
}

Future<SignedIdentity> signInWithLoyaltte({required String? installId}) async =>
    throw UnimplementedError('POST /loyaltte/sign-in on your server');

// region sign-in
Future<void> signCustomerIn() async {
  final signed = await signInWithLoyaltte(installId: await Loyaltte.installId());
  try {
    final result = await Loyaltte.identify(
      customerId: signed.customerId,
      signature: signed.signature,
      timestamp: signed.timestamp,
    );
    if (!result.signedIn) {
      // a valid signature, but this customer is not in the programme
    }
  } on LoyaltteException catch (e) {
    if (e.code == LoyaltteErrorCode.forbidden) {
      // wrong, stale or borrowed signature: ask your server again
    }
  }
}
// endregion

// region sign-out
Future<void> signCustomerOut() => Loyaltte.signOut();
// endregion
