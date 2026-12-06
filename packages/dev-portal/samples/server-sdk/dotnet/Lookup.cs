using Loyaltte;

// region lookup
static class Customers
{
    public static async Task<int?> PointsForAsync(LoyaltteClient client, string phone)
    {
        var found = await client.Customers.LookupAsync(phone: phone);
        if (!found.GetProperty("found").GetBoolean()) return null;

        var id = found.GetProperty("customer").GetProperty("id").GetString()!;
        var points = await client.Customers.PointsAsync(id);
        return points.GetProperty("balance").GetInt32();
    }
}
// endregion
