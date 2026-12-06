// region sign-in
using System.Text.RegularExpressions;
using Loyaltte;

record SignInRequest(string? InstallId);

static class SignInEndpoint
{
    public static void Map(WebApplication app)
    {
        app.MapPost("/loyaltte/sign-in", (HttpContext http, SignInRequest body) =>
        {
            var customerId = http.User.FindFirst("sub")?.Value; // YOUR login: never trust an id sent by the app
            if (customerId is null) return Results.Unauthorized();
            if (body.InstallId is null || !Regex.IsMatch(body.InstallId, "^[A-Za-z0-9._:-]{8,128}$"))
                return Results.BadRequest();

            http.Response.Headers.CacheControl = "no-store";
            return Results.Json(Identity.Sign(
                Environment.GetEnvironmentVariable("LOYALTTE_IDENTIFY_SECRET")!, // lps_…, from Settings › App push
                customerId,
                body.InstallId)); // the signature then works for that install only
        }).RequireAuthorization();
    }
}
// endregion
