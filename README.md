# Loyaltte SDKs

**Documentation: [developers.loyaltte.com](https://developers.loyaltte.com)**: quick start, guides, the REST API and a full function reference for every SDK.

Official SDKs for [Loyaltte](https://loyaltte.com), the loyalty CRM for Indian retail. Use them to send app
and website events, sign customers in with a signature from your server, register for push notifications, and
show a customer's points, tier, member card and inbox inside your own app.

| Platform                                 | Package                     | Version | Guide                                                      |
| ---------------------------------------- | --------------------------- | ------- | ---------------------------------------------------------- |
| Android (Kotlin)                         | `packages/sdk-android`      | 0.1.3   | [README](packages/sdk-android/README.md)                   |
| iOS (Swift)                              | `packages/sdk-ios`          | 1.1.2   | [README](packages/sdk-ios/README.md)                       |
| Website (`loyaltte.js`)                  | `packages/sdk-web`          | 2.0.0   | [README](packages/sdk-web/README.md)                       |
| React Native                             | `packages/sdk-react-native` | 0.2.1   | [README](packages/sdk-react-native/README.md)              |
| Flutter                                  | `packages/sdk-flutter`      | 0.1.1   | [README](packages/sdk-flutter/README.md)                   |
| Node.js (server)                         | `packages/sdk-node`         | 0.1.2   | [README](packages/sdk-node/README.md)                      |
| PHP (server)                             | `packages/sdk-php`          | 0.1.3   | [README](packages/sdk-php/README.md)                       |
| Python (server)                          | `packages/sdk-python`       | 0.1.2   | [README](packages/sdk-python/README.md)                    |
| Java (server)                            | `packages/sdk-java`         | 0.1.2   | [README](packages/sdk-java/README.md)                      |
| .NET (server)                            | `packages/sdk-dotnet`       | 0.1.2   | [README](packages/sdk-dotnet/README.md)                    |
| WooCommerce plugin                       | `packages/woocommerce`      | 0.1.4   | [readme](packages/woocommerce/readme.txt)                  |
| Magento 2 module                         | `packages/magento`          | 0.1.0   | [README](packages/magento/README.md)                       |
| API spec, contract tests and mock server | `packages/sdk-spec`         |         | [README](packages/sdk-spec/README.md)                      |
| Developer portal (source)                | `packages/dev-portal`       |         | [developers.loyaltte.com](https://developers.loyaltte.com) |

## Install

**Android** (JitPack):

```kotlin
repositories { maven("https://jitpack.io") }
dependencies { implementation("com.github.loyaltte.sdks:loyaltte-sdk:android-v0.1.3") }
```

**iOS** (Swift Package Manager): add `https://github.com/loyaltte/sdks.git` and the `LoyaltteSDK` product.
CocoaPods: `pod 'LoyaltteSDK', :git => 'https://github.com/loyaltte/sdks.git', :tag => 'v1.1.2'`.

**React Native** (npm):

```sh
npm install @loyaltte/sdk-react-native
```

**Flutter** (pub.dev):

```sh
flutter pub add loyaltte_sdk
```

**Node.js** (npm, server only):

```sh
npm install @loyaltte/node
```

**PHP** (Composer, server only):

```sh
composer require loyaltte/loyaltte-php
```

**Python** (PyPI, server only):

```sh
pip install loyaltte
```

**Java** (JitPack, server only):

```kotlin
repositories { maven("https://jitpack.io") }
dependencies { implementation("com.github.loyaltte:sdks:java-v0.1.2") }
```

**.NET** (NuGet, server only):

```sh
dotnet add package Loyaltte
```

**WooCommerce**: install [Loyaltte for WooCommerce](https://wordpress.org/plugins/loyaltte-for-woocommerce) from WordPress.org
(Plugins › Add New, search for it), activate it, and open WooCommerce › Settings › Loyaltte. Or download
`loyaltte-for-woocommerce-X.Y.Z.zip` from [Releases](https://github.com/loyaltte/sdks/releases) and use Plugins › Add New › Upload Plugin.

**Magento 2** (Composer):

```sh
composer require loyaltte/magento2-module
bin/magento module:enable Loyaltte_Connector && bin/magento setup:upgrade
```

The Magento cron must be running. Then open Stores › Configuration › Loyaltte.

**Website**: copy the snippet from Settings › Website tracking in your Loyaltte account.

## Keys

- **Publishable keys** (`lak_…`) are safe inside an app or web page: they can only send events, register a
  device, and read the signed-in customer's own card and inbox.
- **Secret keys** (`lyt_…`) and the **identify secret** (`lps_…`) belong on your server only. Never put them in
  an app or a web page.

Customers are signed in with a signature your server makes with the identify secret, so an app can't claim to be
someone else. Each platform's guide shows the server code.

## How the SDKs are tested

Every SDK runs the same language-neutral contract suite in `packages/sdk-spec/contract` against a mock server
(`node packages/sdk-spec/mock/server.mjs`), so all platforms behave the same way: batching, retries, the offline
queue, identity and privacy rules.

## Licence

MIT. See [LICENSE](LICENSE). The WooCommerce plugin (`packages/woocommerce`) is GPL-2.0-or-later, as WordPress
requires; see its [LICENSE](packages/woocommerce/LICENSE).
