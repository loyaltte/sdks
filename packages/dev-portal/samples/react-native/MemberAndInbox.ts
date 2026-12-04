import { Loyaltte } from "../../../sdk-react-native/src/index.ts";

// region member
export async function showMemberCard() {
  const card = await Loyaltte.getMember(); // the customer must be signed in
  console.log(card);
}
// endregion

// region inbox
export async function showInbox() {
  const { messages, unread, more } = await Loyaltte.getInbox(); // newest first, 50 a page
  if (more) await Loyaltte.getInbox(messages[messages.length - 1]?.createdAt);
  await Loyaltte.markRead(messages.map((m) => m.id)); // or "all"
  console.log(unread);
}
// endregion

// region opt-out
export async function privacy() {
  await Loyaltte.optOut(); // pushes stop AND this install stops collecting and sending events
  await Loyaltte.optIn();
}
// endregion
