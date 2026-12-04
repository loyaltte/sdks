import { Loyaltte, LoyaltteError } from "../../../sdk-react-native/src/index.ts";

/** What YOUR server returns when the app asks it to sign a customer in with Loyaltte. */
export type Signed = { customerId: string; timestamp: number; signature: string };

// region sign-in
// `mySignIn` is your own call to your server. It receives this install's id and signs
// "<customerId>:<timestamp>:<installId>" with the identify secret.
export async function signCustomerIn(mySignIn: (installId: string) => Promise<Signed>): Promise<boolean> {
  const signed = await mySignIn(await Loyaltte.getInstallId());
  try {
    const result = await Loyaltte.identify(signed);
    return result.status === "signed_in"; // "not_member": not in the programme
  } catch (error) {
    if (error instanceof LoyaltteError && error.code === "FORBIDDEN") return false; // bad, stale or another install's signature
    throw error;
  }
}
// endregion

// region sign-out
export async function signCustomerOut() {
  await Loyaltte.signOut(); // ends the session and unties this install
}
// endregion
