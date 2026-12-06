import java.math.BigDecimal;
import java.util.Map;

class BillService {
    static void saveForLater(Map<String, Object> body, String idempotencyKey) {
        // your own retry queue: keep the body and the key together
    }

// region bill
    static Map<String, Object> recordBill(com.loyaltte.Loyaltte client, String orderId, String billNumber, BigDecimal total, String phone) {
        Map<String, Object> body = Map.of(
            "store_id", "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
            "bill_number", billNumber,                 // unique per bill
            "amount", total,                           // a BigDecimal or a decimal string, never a double
            "customer", Map.of("phone", phone));
        try {
            // Your own key: a retry after a crash is safe too.
            return client.bills().create(body, "order-" + orderId);
        } catch (com.loyaltte.ConflictException e) {
            throw e; // that key or bill number was used for a different bill
        } catch (com.loyaltte.LoyaltteException e) {
            if (e.getIdempotencyKey() != null) {
                // The SDK gave up, and the bill may or may not exist. Try again later with the SAME key.
                saveForLater(body, e.getIdempotencyKey());
            }
            throw e;
        }
    }
// endregion
}
