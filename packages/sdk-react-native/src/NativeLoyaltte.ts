/**
 * The TurboModule spec for the Loyaltte native bridge. React Native's codegen reads this file (see `codegenConfig` in
 * package.json) and generates the Kotlin/Swift/C++ glue. It is the only place where the JS and native sides meet, so it
 * is deliberately small: plain values in, plain objects out.
 *
 * Not part of the public API: apps use `Loyaltte` from the package root.
 *
 * @internal
 */
import type { CodegenTypes, TurboModule } from "react-native";
import { TurboModuleRegistry } from "react-native";

/**
 * What the bridge exposes. Every method that talks to the network returns a promise that rejects with an error whose
 * `code` is the native error code (`SESSION_ENDED`, `NO_CONNECTION`, `FORBIDDEN`, ...) and whose `userInfo` carries
 * `status` and `serverCode` when the server answered.
 *
 * @internal
 */
export interface Spec extends TurboModule {
  /** Background problems and state changes from the native core: one object per event, `type` says which. */
  readonly onLoyaltteEvent: CodegenTypes.EventEmitter<Object>;

  configure(config: Object): Promise<void>;
  getInstallId(): Promise<string>;
  registerPush(
    token: string | null,
    provider: string | null,
    permission: string | null,
  ): Promise<Object>;
  identify(customerId: string, signature: string, timestamp: number): Promise<Object>;
  signOut(): Promise<void>;
  track(name: string, properties: Object): void;
  flush(): Promise<void>;
  handleNotification(kind: string, data: Object, action: string | null): Promise<string | null>;
  getInbox(before: string | null): Promise<Object>;
  markRead(ids: string[] | null): Promise<number>;
  deleteMessages(ids: string[] | null): Promise<number>;
  getMember(): Promise<Object>;
  consent(): Promise<Object>;
  setChannelConsent(channels: Object): Promise<Object>;
  setPushEnabled(enabled: boolean): Promise<void>;
  optOut(): Promise<void>;
  optIn(): Promise<void>;
  getStatus(): Promise<Object>;
  refreshConfig(): Promise<Object>;
  /** Android 13+: re-reads the notification permission (and iOS: the system's answer) and tells Loyaltte. */
  refreshPushPermission(): Promise<void>;
}

export default TurboModuleRegistry.get<Spec>("Loyaltte");
