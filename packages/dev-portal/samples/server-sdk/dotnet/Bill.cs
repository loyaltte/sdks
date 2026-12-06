using System.Text.Json;
using Loyaltte;

static class Retries
{
    public static Task SaveForLater(object body, string idempotencyKey) => Task.CompletedTask; // your own retry queue
}

// region bill
static class Bills
{
    public static async Task<JsonElement> RecordBillAsync(LoyaltteClient client, string orderId, string billNumber, decimal total, string phone)
    {
        var body = new
        {
            store_id = "8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f",
            bill_number = billNumber,      // unique per bill
            amount = total,                // a decimal or a decimal string, never a double
            customer = new { phone },
        };
        try
        {
            // Your own key: a retry after a crash is safe too.
            return await client.Bills.CreateAsync(body, $"order-{orderId}");
        }
        catch (ConflictException)
        {
            throw; // that key or bill number was used for a different bill
        }
        catch (LoyaltteException e) when (e.IdempotencyKey is not null)
        {
            // The SDK gave up, and the bill may or may not exist. Try again later with the SAME key.
            await Retries.SaveForLater(body, e.IdempotencyKey);
            throw;
        }
    }
}
// endregion
