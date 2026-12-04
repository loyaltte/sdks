import { describe, expect, it } from "vitest";

import { NATIVE, addLoyaltteSdkPod, setGradleProperty } from "./transform.js";

const PODFILE = `platform :ios, min_ios_version_supported
prepare_react_native_project!

target 'MyApp' do
  config = use_native_modules!
  use_react_native!(:path => config[:reactNativePath])
end
`;

describe("addLoyaltteSdkPod", () => {
  it("adds the git pod inside the app target, once", () => {
    const once = addLoyaltteSdkPod(PODFILE);
    expect(once).toContain(
      `  pod 'LoyaltteSDK', :git => 'https://github.com/loyaltte/sdks.git', :tag => '${NATIVE.iosTag}'`,
    );
    expect(once.indexOf("pod 'LoyaltteSDK'")).toBeGreaterThan(once.indexOf("target 'MyApp' do"));
    expect(once.indexOf("pod 'LoyaltteSDK'")).toBeLessThan(once.indexOf("use_native_modules!"));
    expect(addLoyaltteSdkPod(once)).toBe(once);
  });
  it("uses the tag it is given and refuses a Podfile without a target", () => {
    expect(addLoyaltteSdkPod(PODFILE, "v1.2.3")).toContain(":tag => 'v1.2.3'");
    expect(() => addLoyaltteSdkPod("platform :ios, '15.1'\n")).toThrow(/app target/);
  });
});

describe("setGradleProperty", () => {
  it("adds and replaces", () => {
    const added = setGradleProperty("org.gradle.jvmargs=-Xmx2g", "Loyaltte_fcm", "true");
    expect(added).toBe("org.gradle.jvmargs=-Xmx2g\nLoyaltte_fcm=true\n");
    expect(setGradleProperty(added, "Loyaltte_fcm", "false")).toBe(
      "org.gradle.jvmargs=-Xmx2g\nLoyaltte_fcm=false\n",
    );
  });
});
