// The pure edits the Expo config plugin makes, kept apart from Expo so they can be unit-tested.

/** The native SDK releases the bridge is built and tested against (tags of github.com/loyaltte/sdks). */
export const NATIVE = {
  androidTag: "android-v0.1.1",
  iosTag: "v1.0.0",
  repo: "https://github.com/loyaltte/sdks.git",
};

/** The Podfile line that gets the iOS core from git (it is not on the CocoaPods trunk yet). */
export function loyaltteSdkPodLine(tag = NATIVE.iosTag) {
  return `pod 'LoyaltteSDK', :git => '${NATIVE.repo}', :tag => '${tag}'`;
}

/**
 * Adds the LoyaltteSDK pod to the app target of a Podfile, once.
 *
 * @param {string} podfile the Podfile text.
 * @param {string} [tag] the git tag of the iOS SDK.
 * @returns {string} the Podfile with the pod line inside the first `target '…' do` block (unchanged if it is already there).
 */
export function addLoyaltteSdkPod(podfile, tag = NATIVE.iosTag) {
  if (/pod\s+['"]LoyaltteSDK['"]/.test(podfile)) return podfile;
  const target = /^(\s*)target\s+['"][^'"]+['"]\s+do\s*$/m.exec(podfile);
  if (!target) throw new Error("Loyaltte: could not find the app target in the Podfile. Add " + loyaltteSdkPodLine(tag) + " yourself.");
  const indent = `${target[1]}  `;
  const at = target.index + target[0].length;
  return `${podfile.slice(0, at)}\n${indent}# Loyaltte's native iOS core, from the public repository (added by @loyaltte/sdk-react-native)\n${indent}${loyaltteSdkPodLine(tag)}${podfile.slice(at)}`;
}

/**
 * Sets (or adds) one key=value line in gradle.properties text.
 *
 * @param {string} text gradle.properties content.
 * @param {string} key the property.
 * @param {string} value its value.
 * @returns {string} the text with the property set.
 */
export function setGradleProperty(text, key, value) {
  const line = `${key}=${value}`;
  const re = new RegExp(`^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}=.*$`, "m");
  if (re.test(text)) return text.replace(re, line);
  return `${text.replace(/\s*$/, "")}\n${line}\n`;
}
