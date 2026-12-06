using System.IO;
using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Xunit;

namespace Loyaltte.Tests
{
    /// <summary>A scripted HttpMessageHandler: each call takes the next step and records the request.</summary>
    public sealed class StubHandler : HttpMessageHandler
    {
        public sealed class Seen
        {
            public HttpMethod Method = HttpMethod.Get;
            public string Url = "";
            public Dictionary<string, string> Headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            public string Body = "";
        }

        public readonly List<Seen> Requests = new List<Seen>();
        private readonly Queue<Func<HttpResponseMessage>> _steps = new Queue<Func<HttpResponseMessage>>();

        public StubHandler Reply(int status, string json = "{}", params (string, string)[] headers)
        {
            _steps.Enqueue(() =>
            {
                var r = new HttpResponseMessage((HttpStatusCode)status) { Content = new StringContent(json, Encoding.UTF8, "application/json") };
                foreach (var (k, v) in headers) r.Headers.TryAddWithoutValidation(k, v);
                return r;
            });
            return this;
        }

        public StubHandler Throw(Exception e) { _steps.Enqueue(() => throw e); return this; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var seen = new Seen { Method = request.Method, Url = request.RequestUri!.AbsoluteUri };
            foreach (var h in request.Headers) seen.Headers[h.Key] = string.Join(",", h.Value);
            if (request.Content != null) seen.Body = await request.Content.ReadAsStringAsync();
            Requests.Add(seen);
            if (_steps.Count == 0) throw new InvalidOperationException("no more scripted replies");
            return _steps.Dequeue()();
        }
    }

    public class ClientTests
    {
        private const string Key = "lyt_test_fake_key_0000000000";
        internal static List<TimeSpan> Sleeps = new List<TimeSpan>();

        private static (LoyaltteClient, StubHandler, List<TimeSpan>) Make(StubHandler stub, int maxRetries = 7, double jitter = 1.0)
        {
            var sleeps = new List<TimeSpan>();
            var client = new LoyaltteClient(Key, new LoyaltteClientOptions
            {
                HttpMessageHandler = stub,
                MaxRetries = maxRetries,
                Random = () => jitter,
                SleepAsync = (d, ct) => { sleeps.Add(d); return Task.CompletedTask; },
            });
            return (client, stub, sleeps);
        }

        private static HttpRequestException Refused() =>
            new HttpRequestException("refused", new SocketException((int)SocketError.ConnectionRefused));

        // ---- keys ------------------------------------------------------------------------------------
        [Theory]
        [InlineData("lak_publishable")]
        [InlineData("lps_identify")]
        [InlineData("")]
        [InlineData("  ")]
        [InlineData("lyt_live_a b")]
        [InlineData("lyt_live_a\nb")]
        [InlineData("lyt_live_é")]
        [InlineData("lyt_live_a\u007f")]
        public void RefusesBadKeys(string key)
        {
            var ex = Assert.Throws<LoyaltteException>(() => new LoyaltteClient(key));
            Assert.Equal("INVALID_KEY", ex.Code);
            Assert.Null(ex.Status);
            if (key.Trim().Length > 3) Assert.DoesNotContain(key, ex.Message);
        }

        [Fact]
        public void ClientNeverShowsTheKey()
        {
            var (client, _, _) = Make(new StubHandler());
            Assert.DoesNotContain(Key, client.ToString());
            Assert.DoesNotContain(Key, JsonSerializer.Serialize(client.GetType().GetProperties().Length));
        }

        [Fact]
        public void BaseUrlMustBeHttpsOrLoopback()
        {
            Assert.Throws<ArgumentException>(() => new LoyaltteClient(Key, new LoyaltteClientOptions { BaseUrl = "http://example.com" }));
            Assert.Throws<ArgumentException>(() => new LoyaltteClient(Key, new LoyaltteClientOptions { BaseUrl = "ftp://example.com" }));
            Assert.Throws<ArgumentException>(() => new LoyaltteClient(Key, new LoyaltteClientOptions { BaseUrl = "nonsense" }));
            new LoyaltteClient(Key, new LoyaltteClientOptions { BaseUrl = "http://127.0.0.1:1" }).Dispose();
            new LoyaltteClient(Key, new LoyaltteClientOptions { BaseUrl = "https://api.example.com/" }).Dispose();
        }

        // ---- request shape ---------------------------------------------------------------------------
        [Fact]
        public async Task SendsAuthSdkHeaderAndQuery()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(200, "{\"found\":true}"));
            var res = await client.Customers.LookupAsync(phone: "+91 98765/43210");
            Assert.True(res.GetProperty("found").GetBoolean());
            var r = stub.Requests[0];
            Assert.Equal("https://api.loyaltte.com/v1/customers/lookup?phone=%2B91%2098765%2F43210", r.Url);
            Assert.Equal("Bearer " + Key, r.Headers["Authorization"]);
            Assert.Equal("dotnet/0.1.2", r.Headers["X-Loyaltte-SDK"]);
            Assert.Equal(HttpMethod.Get, r.Method);
        }

        [Fact]
        public void VersionMatchesPackage()
        {
            var v = typeof(LoyaltteClient).Assembly.GetCustomAttributes(typeof(System.Reflection.AssemblyInformationalVersionAttribute), false);
            Assert.StartsWith("0.1.2", ((System.Reflection.AssemblyInformationalVersionAttribute)v[0]).InformationalVersion);
        }

        [Fact]
        public async Task LookupNeedsExactlyOne()
        {
            var (client, _, _) = Make(new StubHandler());
            await Assert.ThrowsAsync<ValidationException>(() => client.Customers.LookupAsync());
            await Assert.ThrowsAsync<ValidationException>(() => client.Customers.LookupAsync(phone: "1", email: "a@b.c"));
        }

        [Theory]
        [InlineData("")]
        [InlineData(" ")]
        [InlineData(".")]
        [InlineData("..")]
        public async Task RefusesBadIds(string id)
        {
            var (client, stub, _) = Make(new StubHandler());
            await Assert.ThrowsAsync<ValidationException>(() => client.Customers.RetrieveAsync(id));
            await Assert.ThrowsAsync<ValidationException>(() => client.Customers.PointsAsync(id));
            Assert.Empty(stub.Requests);
        }

        [Fact]
        public async Task IdsArePathEscaped()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(200).Reply(200));
            await client.Customers.RetrieveAsync("a/b c?d");
            await client.Customers.PointsAsync("../x");
            Assert.EndsWith("/v1/customers/a%2Fb%20c%3Fd", stub.Requests[0].Url);
            Assert.EndsWith("/v1/customers/..%2Fx/points", stub.Requests[1].Url);
        }

        [Fact]
        public async Task OtherEndpoints()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(200).Reply(200).Reply(200));
            await client.Key.RetrieveAsync();
            await client.Visitors.IdentifyAsync("v_1", phone: "9876543210");
            await client.Bills.PreviewAsync(new { store_id = "s1", amount = "10.00" });
            Assert.EndsWith("/v1/key", stub.Requests[0].Url);
            Assert.Equal("{\"anonymous_id\":\"v_1\",\"phone\":\"9876543210\"}", stub.Requests[1].Body);
            Assert.EndsWith("/v1/bills/preview", stub.Requests[2].Url);
        }

        // ---- money -----------------------------------------------------------------------------------
        [Fact]
        public async Task DecimalIsSentAsInvariantString()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(200));
            var old = System.Globalization.CultureInfo.CurrentCulture;
            System.Globalization.CultureInfo.CurrentCulture = new System.Globalization.CultureInfo("de-DE");
            try
            {
                await client.Bills.CreateAsync(new { bill_number = "B1", amount = 4200.50m, items = new[] { new { name = "x", amount = 1.25m, quantity = 2 } } });
            }
            finally { System.Globalization.CultureInfo.CurrentCulture = old; }
            Assert.Contains("\"amount\":\"4200.50\"", stub.Requests[0].Body);
            Assert.Contains("\"amount\":\"1.25\"", stub.Requests[0].Body);
            Assert.Contains("\"quantity\":2", stub.Requests[0].Body);
        }

        [Fact]
        public async Task FloatsAreRefusedForMoneyBeforeSending()
        {
            var (client, stub, _) = Make(new StubHandler());
            var e1 = await Assert.ThrowsAsync<ValidationException>(() => client.Bills.CreateAsync(new { amount = 4200.5 }));
            Assert.Contains("floating-point", e1.Message);
            await Assert.ThrowsAsync<ValidationException>(() => client.Bills.PreviewAsync(new { items = new[] { new { amount = 1.5f } } }));
            await Assert.ThrowsAsync<ValidationException>(() => client.Returns.CreateAsync(new Dictionary<string, object> { ["amount"] = 2.0d }));
            await Assert.ThrowsAsync<ValidationException>(() => client.Bills.CreateAsync(JsonDocument.Parse("{\"amount\":4200.5}").RootElement));
            await Assert.ThrowsAsync<ValidationException>(() => client.Bills.CreateAsync(new Dictionary<string, object> { ["x"] = new Dictionary<string, JsonElement> { ["total"] = JsonDocument.Parse("4200.5").RootElement } }));
            Assert.Empty(stub.Requests);
        }

        [Fact]
        public async Task RetryAfterBeyondTheBudgetGivesUpInsteadOfRetryingEarly()
        {
            var (client, stub, sleeps) = Make(new StubHandler().Reply(429, "{}", ("Retry-After", "3600")).Reply(200));
            var ex = await Assert.ThrowsAsync<RateLimitException>(() => client.Key.RetrieveAsync());
            Assert.Equal(TimeSpan.FromSeconds(3600), ex.RetryAfter);
            Assert.Single(stub.Requests);
            Assert.Empty(sleeps);
        }

        [Fact]
        public async Task PocosUseSnakeCase()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(200));
            await client.Bills.CreateAsync(new Bill { StoreId = "s1", BillNumber = "B1", Amount = 1m, Note = null });
            Assert.Equal("{\"store_id\":\"s1\",\"bill_number\":\"B1\",\"amount\":\"1\"}", stub.Requests[0].Body);
        }

        private sealed class Bill
        {
            public string? StoreId { get; set; }
            public string? BillNumber { get; set; }
            public decimal Amount { get; set; }
            public string? Note { get; set; }
        }

        // ---- idempotency -----------------------------------------------------------------------------
        [Fact]
        public async Task BillsReuseOneGeneratedKeyAcrossRetries()
        {
            var (client, stub, sleeps) = Make(new StubHandler().Reply(500).Reply(503, "{}", ("Retry-After", "2")).Reply(200, "{\"replayed\":true}"));
            var res = await client.Bills.CreateAsync(new { bill_number = "B1", amount = "10.00" });
            Assert.True(res.GetProperty("replayed").GetBoolean());
            Assert.Equal(3, stub.Requests.Count);
            var key = stub.Requests[0].Headers["Idempotency-Key"];
            Assert.True(Guid.TryParse(key, out _));
            Assert.All(stub.Requests, r => Assert.Equal(key, r.Headers["Idempotency-Key"]));
            Assert.Equal(2, sleeps.Count);
            Assert.True(sleeps[1] >= TimeSpan.FromSeconds(2)); // Retry-After raises the floor
        }

        [Fact]
        public async Task CallersKeyIsUsedAndErrorsCarryIt()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(500).Reply(500), maxRetries: 1);
            var ex = await Assert.ThrowsAsync<ApiException>(() => client.Returns.CreateAsync(new { amount = "1.00" }, "order-10442"));
            Assert.Equal("order-10442", ex.IdempotencyKey);
            Assert.Equal(2, stub.Requests.Count);
            Assert.All(stub.Requests, r => Assert.Equal("order-10442", r.Headers["Idempotency-Key"]));
        }

        [Fact]
        public async Task GeneratedKeyIsOnTheErrorToo()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(409, "{\"error\":{\"code\":\"IDEMPOTENCY_CONFLICT\",\"message\":\"no\"}}"));
            var ex = await Assert.ThrowsAsync<ConflictException>(() => client.Bills.CreateAsync(new { amount = "1.00" }));
            Assert.Equal(stub.Requests[0].Headers["Idempotency-Key"], ex.IdempotencyKey);
        }

        [Theory]
        [InlineData("")]
        [InlineData("has\nnewline")]
        [InlineData("tab\there")]
        [InlineData("ünï")]
        [InlineData("del\u007f")]
        public async Task RefusesBadIdempotencyKeys(string key)
        {
            var (client, stub, _) = Make(new StubHandler());
            await Assert.ThrowsAsync<ValidationException>(() => client.Bills.CreateAsync(new { amount = "1" }, key));
            await Assert.ThrowsAsync<ValidationException>(() => client.Returns.CreateAsync(new { amount = "1" }, key));
            Assert.Empty(stub.Requests);
        }

        [Fact]
        public async Task LocalRefusalsAreValidationErrorsWithFields()
        {
            var (client, stub, _) = Make(new StubHandler());
            var empty = await Assert.ThrowsAsync<ValidationException>(() => client.Events.SendAsync(new object[0]));
            Assert.Null(empty.Status);
            Assert.Equal("INVALID_ARGUMENT", empty.Code);
            Assert.Equal("empty", empty.Fields["events"].GetString());
            await Assert.ThrowsAsync<ValidationException>(() => client.Visitors.IdentifyAsync("anon_1"));
            Assert.Empty(stub.Requests);
        }

        [Theory]
        [InlineData("4,200.10")]
        [InlineData("-5")]
        [InlineData("1e3")]
        [InlineData("")]
        [InlineData(" 12")]
        public async Task RefusesMoneyTextThatIsNotDecimal(string amount)
        {
            var (client, stub, _) = Make(new StubHandler());
            await Assert.ThrowsAsync<ValidationException>(() => client.Bills.CreateAsync(new { amount }));
            await Assert.ThrowsAsync<ValidationException>(() => client.Returns.CreateAsync(new { amount = 1000 }));
            Assert.Empty(stub.Requests);
        }

        [Fact]
        public async Task RefusesTooLongIdempotencyKey()
        {
            var (client, _, _) = Make(new StubHandler());
            await Assert.ThrowsAsync<ValidationException>(() => client.Bills.CreateAsync(new { amount = "1" }, new string('a', 256)));
        }

        // ---- retries ---------------------------------------------------------------------------------
        [Fact]
        public async Task GetIsRetriedAndHonoursRetryAfterAndJitter()
        {
            var (client, stub, sleeps) = Make(new StubHandler().Reply(429, "{}", ("Retry-After", "7")).Reply(502).Reply(200), jitter: 0.5);
            await client.Key.RetrieveAsync();
            Assert.Equal(3, stub.Requests.Count);
            Assert.Equal(TimeSpan.FromSeconds(7), sleeps[0]);
            Assert.Equal(TimeSpan.FromSeconds(1), sleeps[1]); // 0.5 * min(60, 1*2^1) s
        }

        [Fact]
        public async Task EventsAreNotRetriedAfterA500()
        {
            var (client, stub, sleeps) = Make(new StubHandler().Reply(500).Reply(200));
            await Assert.ThrowsAsync<ApiException>(() => client.Events.SendAsync(new object[] { new { id = "e1", type = "x" } }));
            Assert.Single(stub.Requests);
            Assert.Empty(sleeps);
        }

        [Fact]
        public async Task NonIdempotentPostRetriesOn429OnlyWithRetryAfter()
        {
            var (c1, s1, _) = Make(new StubHandler().Reply(429).Reply(200));
            await Assert.ThrowsAsync<RateLimitException>(() => c1.Visitors.IdentifyAsync("v", phone: "9876543210"));
            Assert.Single(s1.Requests);

            var (c2, s2, _) = Make(new StubHandler().Reply(429, "{}", ("Retry-After", "1")).Reply(200));
            await c2.Visitors.IdentifyAsync("v", phone: "9876543210");
            Assert.Equal(2, s2.Requests.Count);

            var (c3, s3, _) = Make(new StubHandler().Reply(503, "{}", ("Retry-After", "1")).Reply(200));
            await Assert.ThrowsAsync<ApiException>(() => c3.Visitors.IdentifyAsync("v", phone: "9876543210"));
            Assert.Single(s3.Requests);
        }

        [Fact]
        public async Task NonIdempotentPostRetriesAConnectFailureButNotAReset()
        {
            var (c1, s1, _) = Make(new StubHandler().Throw(Refused()).Reply(200));
            await c1.Events.SendAsync(new object[] { new { id = "e1" } });
            Assert.Equal(2, s1.Requests.Count);

            var reset = new HttpRequestException("reset", new IOException("reset", new SocketException((int)SocketError.ConnectionReset)));
            var (c2, s2, _) = Make(new StubHandler().Throw(reset).Reply(200));
            var ex = await Assert.ThrowsAsync<ApiConnectionException>(() => c2.Events.SendAsync(new object[] { new { id = "e1" } }));
            Assert.Contains("may have been processed", ex.Message);
            Assert.Single(s2.Requests);
        }

        [Fact]
        public async Task BillsRetryAfterAResetWithTheSameKey()
        {
            var reset = new HttpRequestException("reset", new IOException("reset"));
            var (client, stub, _) = Make(new StubHandler().Throw(reset).Reply(200));
            await client.Bills.CreateAsync(new { amount = "1" });
            Assert.Equal(2, stub.Requests.Count);
            Assert.Equal(stub.Requests[0].Headers["Idempotency-Key"], stub.Requests[1].Headers["Idempotency-Key"]);
        }

        [Fact]
        public async Task TlsCertificateFailuresAreNeverRetried()
        {
            var tls = new HttpRequestException("ssl", new System.Security.Authentication.AuthenticationException("The remote certificate is invalid"));
            var (client, stub, sleeps) = Make(new StubHandler().Throw(tls).Reply(200));
            var ex = await Assert.ThrowsAsync<ApiConnectionException>(() => client.Key.RetrieveAsync());
            Assert.Equal("TLS_VERIFICATION_FAILED", ex.Code);
            Assert.Single(stub.Requests);
            Assert.Empty(sleeps);
            Assert.DoesNotContain(Key, ex.Message);
        }

        [Fact]
        public async Task TotalRetryAfterSleepIsCapped()
        {
            var stub = new StubHandler();
            for (var i = 0; i < 10; i++) stub.Reply(429, "{}", ("Retry-After", "100000"));
            var (client, _, sleeps) = Make(stub);
            await Assert.ThrowsAsync<RateLimitException>(() => client.Key.RetrieveAsync());
            Assert.True(sleeps.Sum() <= 300.0001, "slept " + sleeps.Sum());
            Assert.True(sleeps.Count < 8);
        }

        [Fact]
        public async Task MaxRetriesZeroTurnsRetriesOff()
        {
            var (client, stub, _) = Make(new StubHandler().Reply(500).Reply(200), maxRetries: 0);
            await Assert.ThrowsAsync<ApiException>(() => client.Key.RetrieveAsync());
            Assert.Single(stub.Requests);
        }

        [Fact]
        public async Task GivesUpAfterEightAttempts()
        {
            var stub = new StubHandler();
            for (var i = 0; i < 10; i++) stub.Reply(500);
            var (client, s, _) = Make(stub);
            await Assert.ThrowsAsync<ApiException>(() => client.Key.RetrieveAsync());
            Assert.Equal(8, s.Requests.Count);
        }

        [Fact]
        public async Task CallerCancellationIsNotRetried()
        {
            var cts = new CancellationTokenSource();
            cts.Cancel();
            var (client, stub, _) = Make(new StubHandler().Reply(200));
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => client.Key.RetrieveAsync(cts.Token));
        }

        // ---- errors ----------------------------------------------------------------------------------
        [Theory]
        [InlineData(401, typeof(AuthenticationException))]
        [InlineData(403, typeof(PermissionDeniedException))]
        [InlineData(404, typeof(NotFoundException))]
        [InlineData(409, typeof(ConflictException))]
        [InlineData(400, typeof(ValidationException))]
        [InlineData(422, typeof(ValidationException))]
        [InlineData(429, typeof(RateLimitException))]
        [InlineData(500, typeof(ApiException))]
        [InlineData(418, typeof(ApiException))]
        [InlineData(302, typeof(ApiException))]
        public async Task ErrorMapping(int status, Type type)
        {
            var (client, _, _) = Make(new StubHandler().Reply(status, "{\"error\":{\"code\":\"X\",\"message\":\"nope\",\"fields\":{\"scope\":\"bills:write\"},\"requestId\":\"req_1\"}}", ("Retry-After", "3")), maxRetries: 0);
            var ex = await Assert.ThrowsAnyAsync<LoyaltteException>(() => client.Key.RetrieveAsync());
            Assert.Equal(type, ex.GetType());
            Assert.Equal(status, ex.Status);
            Assert.Equal("X", ex.Code);
            Assert.Equal("nope", ex.Message);
            Assert.Equal("req_1", ex.RequestId);
            Assert.Equal("bills:write", ex.Fields["scope"].GetString());
            Assert.Equal(TimeSpan.FromSeconds(3), ex.RetryAfter);
        }

        [Fact]
        public async Task NonJsonErrorBodyStillMaps()
        {
            var (client, _, _) = Make(new StubHandler().Reply(502, "<html>bad gateway</html>", ("X-Request-Id", "abc")), maxRetries: 0);
            var ex = await Assert.ThrowsAsync<ApiException>(() => client.Key.RetrieveAsync());
            Assert.Equal("Loyaltte answered HTTP 502.", ex.Message);
            Assert.Equal("abc", ex.RequestId);
        }

        [Fact]
        public async Task SecretIsRedactedFromServerEchoedErrors()
        {
            var body = "{\"error\":{\"code\":\"X\",\"message\":\"bad token " + Key + "\",\"fields\":{\"auth\":\"" + Key + "\"}}}";
            var (client, _, _) = Make(new StubHandler().Reply(401, body));
            var ex = await Assert.ThrowsAsync<AuthenticationException>(() => client.Key.RetrieveAsync());
            Assert.DoesNotContain(Key, ex.Message);
            Assert.DoesNotContain(Key, ex.ToString());
            Assert.DoesNotContain(Key, ex.Fields["auth"].GetString());
            Assert.Contains("[redacted]", ex.Message);
        }

        [Fact]
        public async Task InvalidJsonOnSuccessIsAnApiException()
        {
            var (client, _, _) = Make(new StubHandler().Reply(200, "not json"), maxRetries: 0);
            var ex = await Assert.ThrowsAsync<ApiException>(() => client.Key.RetrieveAsync());
            Assert.Equal("INVALID_RESPONSE", ex.Code);
        }

        [Fact]
        public async Task EmptySuccessBodyIsAnEmptyObject()
        {
            var (client, _, _) = Make(new StubHandler().Reply(200, ""));
            var res = await client.Key.RetrieveAsync();
            Assert.Equal(JsonValueKind.Object, res.ValueKind);
        }

        // ---- events ----------------------------------------------------------------------------------
        [Fact]
        public async Task EventsAreChunkedAndSummed()
        {
            var stub = new StubHandler();
            for (var i = 0; i < 3; i++) stub.Reply(200, "{\"accepted\":100,\"duplicates\":0,\"rejected\":[],\"dropped_properties\":[]}");
            var (client, s, _) = Make(stub);
            var events = new List<object>();
            for (var i = 0; i < 250; i++) events.Add(new { id = "e" + i, type = "page_viewed" });
            var res = await client.Events.SendAsync(events);
            Assert.Equal(3, s.Requests.Count);
            Assert.Equal(3, res.Batches);
            Assert.Equal(300, res.Accepted);
            Assert.Equal(100, JsonDocument.Parse(s.Requests[0].Body).RootElement.GetProperty("events").GetArrayLength());
            Assert.Equal(50, JsonDocument.Parse(s.Requests[2].Body).RootElement.GetProperty("events").GetArrayLength());
        }

        [Fact]
        public async Task EventsSplitByBodySize()
        {
            var stub = new StubHandler().Reply(200).Reply(200);
            var (client, s, _) = Make(stub);
            var big = new string('x', 40000);
            await client.Events.SendAsync(new object[] { new { id = "a", p = big }, new { id = "b", p = big } });
            Assert.Equal(2, s.Requests.Count);
            Assert.All(s.Requests, r => Assert.True(Encoding.UTF8.GetByteCount(r.Body) <= 65536));
        }

        [Fact]
        public async Task EventsValidate()
        {
            var (client, _, _) = Make(new StubHandler());
            await Assert.ThrowsAsync<ValidationException>(() => client.Events.SendAsync(new object[0]));
            await Assert.ThrowsAsync<ValidationException>(() => client.Events.SendAsync(new object[] { new { p = new string('x', 70000) } }));
        }

        [Fact]
        public async Task EventsAllowFloatsButStringifyDecimals()
        {
            var (client, s, _) = Make(new StubHandler().Reply(200));
            await client.Events.SendAsync(new object[] { new { id = "a", lat = 12.5, value = 3.10m } });
            Assert.Contains("\"lat\":12.5", s.Requests[0].Body);
            Assert.Contains("\"value\":\"3.10\"", s.Requests[0].Body);
        }

        // ---- injected HttpClient ---------------------------------------------------------------------
        [Fact]
        public async Task InjectedHttpClientIsUsedAndNotMutated()
        {
            var stub = new StubHandler().Reply(200);
            using var http = new HttpClient(stub);
            using var client = new LoyaltteClient(Key, new LoyaltteClientOptions { HttpClient = http });
            await client.Key.RetrieveAsync();
            Assert.Empty(http.DefaultRequestHeaders);
            Assert.Null(http.BaseAddress);
            Assert.Equal("Bearer " + Key, stub.Requests[0].Headers["Authorization"]);
        }
    }

    internal static class SumExt
    {
        public static double Sum(this List<TimeSpan> l) { double t = 0; foreach (var d in l) t += d.TotalSeconds; return t; }
    }
}
