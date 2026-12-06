// region client
import { Loyaltte } from "@loyaltte/node";

// One client for the whole process. It is thread-safe and keeps nothing but the key.
export const loyaltte = new Loyaltte(process.env.LOYALTTE_SECRET_KEY!);
// endregion
