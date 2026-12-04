// Just enough of react-native for this package's own type-check and reference build, so the SDK's repository does not
// have to install react-native. Apps (and the example) use react-native's real types, which are compatible.
declare module "react-native" {
  export interface TurboModule {
    getConstants?(): object;
  }
  export namespace CodegenTypes {
    export type EventEmitter<T> = (handler: (arg: T) => void | Promise<void>) => { remove(): void };
  }
  export const TurboModuleRegistry: {
    get<T extends TurboModule>(name: string): T | null;
    getEnforcing<T extends TurboModule>(name: string): T;
  };
  export const Platform: {
    OS: "ios" | "android" | "web" | "windows" | "macos";
    Version: string | number;
  };
}
