# ``LoyaltteSDK``

Loyaltte for iOS: sign customers in, send events, register for push, and show the member card and inbox inside your own app.

## Overview

LoyaltteSDK is a Swift package for iOS 15 and later with no third-party dependencies. You configure it once with a
**publishable key** (`lak_…`, safe to ship in the app), and then call the ``Loyaltte`` enum from anywhere.

An app can never say who its customer is, because anyone can type a phone number. Your own server signs the customer
in with the **identify secret** and hands the app a signature, which the app passes to
``Loyaltte/identify(customerId:signature:timestamp:)``.

```swift
try Loyaltte.configure(publishableKey: "lak_…", baseURL: URL(string: "https://api.loyaltte.com")!)
Loyaltte.track("product_viewed", properties: ["sku": "K-1029"])
```

Written guides, the server-side signing examples and the REST API are at <https://developers.loyaltte.com>.

## Topics

### Set up

- ``Loyaltte/configure(publishableKey:baseURL:debug:logger:delegate:options:)``
- ``LoyaltteOptions``
- ``LoyaltteDelegate``
- ``LoyaltteLogLevel``
- ``LoyaltteStopReason``

### Sign a customer in

- ``Loyaltte/installId``
- ``Loyaltte/identify(customerId:signature:timestamp:)``
- ``Loyaltte/signOut()``
- ``Loyaltte/isSignedIn``
- ``IdentifyResult``

### Send events

- ``Loyaltte/track(_:properties:)``
- ``Loyaltte/flush()``

### Push notifications

- ``Loyaltte/setPushToken(_:permission:)``
- ``Loyaltte/setPushPermission(_:)``
- ``Loyaltte/refreshPushPermission()``
- ``Loyaltte/unregisterPush()``
- ``Loyaltte/installNotificationHandling(forwardingTo:onOpen:)``
- ``Loyaltte/handleNotificationReceived(_:)``
- ``Loyaltte/handleNotificationOpen(_:action:)``
- ``Loyaltte/handleNotificationDismissed(_:)``
- ``Loyaltte/isLoyaltteMessage(_:)``
- ``Loyaltte/parseNotification(_:)``
- ``LoyaltteNotification``
- ``LoyaltteNotificationCenterDelegate``
- ``LoyaltteNotificationServiceExtension``
- ``LoyaltteExtensionConfiguration``
- ``PushPermission``

### The member card and inbox

- ``Loyaltte/member()``
- ``MemberCard``
- ``Loyaltte/inbox(before:)``
- ``Loyaltte/markRead(_:)``
- ``Loyaltte/markAllRead()``
- ``Loyaltte/delete(_:)``
- ``Loyaltte/deleteAll()``
- ``Inbox``
- ``InboxMessage``

### Consent and opt-out

- ``Loyaltte/consent()``
- ``Loyaltte/setChannelConsent(_:)``
- ``Loyaltte/setPushEnabled(_:)``
- ``Loyaltte/optOut()``
- ``Loyaltte/optIn()``
- ``Loyaltte/isOptedOut``
- ``ConsentChannel``
- ``ConsentResult``
- ``ChannelConsent``

### Configuration from the server

- ``Loyaltte/config``
- ``Loyaltte/refreshConfig()``
- ``SDKStatus``

### Errors

- ``LoyaltteError``

### Versions

- ``Loyaltte/sdkVersion``
- ``LoyalttteVersion``
