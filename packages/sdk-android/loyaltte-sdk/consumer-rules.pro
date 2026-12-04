# Loyaltte SDK: rules that travel with the AAR (you add nothing).
# The public API is called by name from your app, and the notification/inbox models are plain data classes.
-keep class com.loyaltte.sdk.Loyaltte { *; }
-keep class com.loyaltte.sdk.Loyaltte$* { *; }
-keep class com.loyaltte.sdk.LoyaltteConfig { *; }
-keep class com.loyaltte.sdk.LoyaltteListener { *; }
-keep class com.loyaltte.sdk.LoyaltteException { *; }
-keep class com.loyaltte.sdk.ErrorCode { *; }
-keep class com.loyaltte.sdk.PausedReason { *; }
-keep class com.loyaltte.sdk.PushProvider { *; }
-keep class com.loyaltte.sdk.PushPermission { *; }
-keepclassmembers class com.loyaltte.sdk.** extends java.lang.Enum {
    public static **[] values();
    public static ** valueOf(java.lang.String);
}
# Result models you read fields from.
-keepclassmembers class com.loyaltte.sdk.IdentifyResult { *; }
-keepclassmembers class com.loyaltte.sdk.Inbox { *; }
-keepclassmembers class com.loyaltte.sdk.InboxMessage { *; }
-keepclassmembers class com.loyaltte.sdk.Member { *; }
-keepclassmembers class com.loyaltte.sdk.MemberTier { *; }
-keepclassmembers class com.loyaltte.sdk.Consent { *; }
-keepclassmembers class com.loyaltte.sdk.PushConsent { *; }
-keepclassmembers class com.loyaltte.sdk.ChannelConsent { *; }
-keepclassmembers class com.loyaltte.sdk.LoyaltteNotification { *; }
-keepclassmembers class com.loyaltte.sdk.LoyaltteNotification$Button { *; }
-keepclassmembers class com.loyaltte.sdk.RemoteConfig { *; }
