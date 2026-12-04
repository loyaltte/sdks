import type { LoyaltteNotification } from "./types";

/**
 * Reads Loyaltte's fields out of a push's data (FCM `data`, or the APNs payload).
 *
 * @param raw - The push's data.
 * @returns The parsed notification, or `null` when it is not a Loyaltte push (no `lyt_mid`).
 * @example
 * ```ts
 * const n = parseNotification(remoteMessage.data);
 * if (n) console.log(n.messageId, n.buttons);
 * ```
 */
export function parseNotification(
  raw: Record<string, unknown> | null | undefined,
): LoyaltteNotification | null {
  if (!raw || typeof raw.lyt_mid !== "string" || raw.lyt_mid === "") return null;
  let buttons: LoyaltteNotification["buttons"] = [];
  if (typeof raw.lyt_buttons === "string") {
    try {
      const parsed = JSON.parse(raw.lyt_buttons) as unknown;
      if (Array.isArray(parsed)) buttons = parsed as LoyaltteNotification["buttons"];
    } catch {
      buttons = [];
    }
  }
  const data: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === "aps" || k.startsWith("lyt_")) continue;
    if (typeof v === "string") data[k] = v;
  }
  return {
    messageId: raw.lyt_mid,
    deepLink: typeof raw.lyt_link === "string" ? raw.lyt_link : null,
    imageUrl: typeof raw.lyt_image === "string" ? raw.lyt_image : null,
    buttons,
    silent: raw.lyt_silent === "1",
    data,
  };
}
