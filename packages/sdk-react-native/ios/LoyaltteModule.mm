#import "LoyaltteModule.h"

#import <React/RCTBridgeModule.h>
#import <React/RCTUtils.h>

#if __has_include("LoyaltteReactNative/LoyaltteReactNative-Swift.h")
#import "LoyaltteReactNative/LoyaltteReactNative-Swift.h"
#else
#import "LoyaltteReactNative-Swift.h"
#endif

using namespace facebook::react;

@implementation LoyaltteModule

RCT_EXPORT_MODULE(Loyaltte)

+ (BOOL)requiresMainQueueSetup
{
  return NO;
}

/// Settles a promise from the Swift bridge's (result, error) completion.
static void settle(id result, NSDictionary *error, RCTPromiseResolveBlock resolve, RCTPromiseRejectBlock reject)
{
  if (error == nil) {
    resolve(result == [NSNull null] ? nil : result);
    return;
  }
  // RN copies the NSError's userInfo onto the JS error: that is how status and serverCode reach JS
  NSMutableDictionary *info = [NSMutableDictionary new];
  info[NSLocalizedDescriptionKey] = error[@"message"] ?: @"Loyaltte error";
  if (error[@"status"]) info[@"status"] = error[@"status"];
  if (error[@"serverCode"]) info[@"serverCode"] = error[@"serverCode"];
  NSError *nsError = [NSError errorWithDomain:@"com.loyaltte.sdk" code:0 userInfo:info];
  reject(error[@"code"] ?: @"UNKNOWN", error[@"message"] ?: @"Loyaltte error", nsError);
}

- (void)configure:(NSDictionary *)config resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  __weak LoyaltteModule *weakSelf = self;
  LoyaltteRNBridge.shared.emit = ^(NSDictionary<NSString *, id> *event) {
    __strong LoyaltteModule *strongSelf = weakSelf;
    if (strongSelf) [strongSelf emitOnLoyaltteEvent:event];
  };
  NSString *appVersion = [config[@"appVersion"] isKindOfClass:[NSString class]] ? config[@"appVersion"] : nil;
  NSString *appGroup = [config[@"appGroup"] isKindOfClass:[NSString class]] ? config[@"appGroup"] : nil;
  NSString *keychainGroup = [config[@"keychainAccessGroup"] isKindOfClass:[NSString class]] ? config[@"keychainAccessGroup"] : nil;
  [LoyaltteRNBridge.shared configureWithAppKey:config[@"appKey"] ?: @""
                                      endpoint:config[@"endpoint"] ?: @""
                                         debug:[config[@"debug"] boolValue]
                                    appVersion:appVersion
                                      appGroup:appGroup
                           keychainAccessGroup:keychainGroup
                                    completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)getInstallId:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared installIdWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)registerPush:(NSString *)token
            provider:(NSString *)provider
          permission:(NSString *)permission
             resolve:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared registerPushWithToken:token
                                        provider:provider
                                      permission:permission
                                      completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)identify:(NSString *)customerId
       signature:(NSString *)signature
       timestamp:(double)timestamp
         resolve:(RCTPromiseResolveBlock)resolve
          reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared identifyWithCustomerId:customerId
                                        signature:signature
                                        timestamp:timestamp
                                       completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)signOut:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared signOutWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)track:(NSString *)name properties:(NSDictionary *)properties
{
  [LoyaltteRNBridge.shared trackWithName:name properties:properties];
}

- (void)flush:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared flushWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)handleNotification:(NSString *)kind
                      data:(NSDictionary *)data
                    action:(NSString *)action
                   resolve:(RCTPromiseResolveBlock)resolve
                    reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared handleNotificationWithKind:kind
                                                 data:data
                                               action:action
                                           completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)getInbox:(NSString *)before resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared inboxWithBefore:before completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)markRead:(NSArray *)ids resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared markReadWithIds:ids completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)deleteMessages:(NSArray *)ids resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared deleteMessagesWithIds:ids completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)getMember:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared memberWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)consent:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared consentWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)setChannelConsent:(NSDictionary *)channels resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared setChannelConsentWithChannels:channels
                                              completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)setPushEnabled:(BOOL)enabled resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared setPushEnabled:enabled completion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)optOut:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared optOutWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)optIn:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared optInWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)getStatus:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared statusWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)refreshConfig:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared refreshConfigWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (void)refreshPushPermission:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject
{
  [LoyaltteRNBridge.shared refreshPushPermissionWithCompletion:^(id result, NSDictionary *error) { settle(result, error, resolve, reject); }];
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:(const facebook::react::ObjCTurboModule::InitParams &)params
{
  return std::make_shared<facebook::react::NativeLoyaltteSpecJSI>(params);
}

@end
