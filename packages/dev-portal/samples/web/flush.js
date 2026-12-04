// region flush
// Normally not needed: events are sent in batches and when the page is hidden.
await loyaltte.flush();
console.log(loyaltte.pending(), "events still waiting"); // 0 once everything is sent
// endregion
