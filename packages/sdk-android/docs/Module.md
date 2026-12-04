# Module loyaltte-sdk

The Loyaltte SDK for Android: sign customers in, send events, register push, read the member card and the
message inbox. Everything that talks to the network is a `suspend` function; `Loyaltte.track` and the push
helpers return at once.

Start with `Loyaltte.init` in `Application.onCreate`, then `Loyaltte.identify` once your server has signed the
customer in. Written guides: <https://developers.loyaltte.com/>.

# Package com.loyaltte.sdk

The whole public API: the `Loyaltte` object, `LoyaltteConfig`, the result models and `LoyaltteException` with its `ErrorCode`.

# Module loyaltte-sdk-fcm

The optional Firebase Cloud Messaging helper. It keeps Firebase out of the core SDK, so an app that does not use
Firebase does not carry it.

# Package com.loyaltte.sdk.fcm

`LoyaltteFcm` (call from your own `FirebaseMessagingService`), the ready-made `LoyaltteMessagingService`, and the
receivers that record the opened and dismissed receipts.
