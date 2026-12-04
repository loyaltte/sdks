// region identify
// Your page asks YOUR server to sign the logged-in customer in with Loyaltte (see the server samples).
async function signCustomerIn() {
  const result = await loyaltte.identify(async (installId) => {
    const res = await fetch("/loyaltte/sign-in", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ installId }),
    });
    return res.json(); // { customerId, timestamp, signature }
  });
  return result.ok; // false: not a member, or the signature was refused (see the console)
}
// endregion

// region sign-out
async function signCustomerOut() {
  await loyaltte.signOut(); // ends the sign-in and gives this browser a new visitor id
}
// endregion
