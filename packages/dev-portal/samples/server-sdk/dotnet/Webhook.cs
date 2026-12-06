// region webhook
using Loyaltte;

static class WebhookEndpoint
{
    public static void Map(WebApplication app)
    {
        app.MapPost("/loyaltte/webhook", async (HttpRequest request) =>
        {
            using var raw = new MemoryStream();
            await request.Body.CopyToAsync(raw); // the raw bytes, NOT a bound model
            try
            {
                var evt = Webhook.ConstructEvent(
                    Environment.GetEnvironmentVariable("LOYALTTE_WEBHOOK_SECRET")!, // whsec_…
                    request.Headers["Loyaltte-Signature"].ToString(),
                    raw.ToArray());
                // evt.GetProperty("id") is unique: ignore one you have handled. Answer 2xx quickly.
                // handle evt.GetProperty("type") and evt.GetProperty("data") here
                return Results.Ok();
            }
            catch (WebhookSignatureException)
            {
                return Results.BadRequest();
            }
        });
    }
}
// endregion
