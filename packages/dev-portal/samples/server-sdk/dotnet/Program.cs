// Not shown on the site: wires the samples together so the project compiles as one app.
var builder = WebApplication.CreateBuilder(args);
builder.Services.AddAuthentication();
builder.Services.AddAuthorization();
var app = builder.Build();
SignInEndpoint.Map(app);
WebhookEndpoint.Map(app);
app.Run();
