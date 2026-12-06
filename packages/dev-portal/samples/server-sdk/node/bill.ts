import { loyaltte } from "./client";

declare function saveForLater(body: object, idempotencyKey: string): Promise<void>;

// region bill
import { ConflictError, LoyaltteError } from "@loyaltte/node";

export async function recordBill(order: { id: string; number: string; total: string; phone: string }) {
  const body = {
    store_id: "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
    bill_number: order.number, // unique per bill
    amount: order.total, // a decimal string such as "4200.00", never a number
    customer: { phone: order.phone },
  };
  try {
    // Your own key: a retry after a crash is safe too.
    return await loyaltte.bills.create(body, { idempotencyKey: `order-${order.id}` });
  } catch (error) {
    if (error instanceof ConflictError) throw error; // that key or bill number was used for a different bill
    if (error instanceof LoyaltteError && error.idempotencyKey) {
      // The SDK gave up, and the bill may or may not exist. Try again later with the SAME key.
      await saveForLater(body, error.idempotencyKey);
    }
    throw error;
  }
}
// endregion
