using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;
using Xunit;

namespace Loyaltte.Tests
{
    /// <summary>Real sockets: an HttpListener stub, so the default HttpClient path is exercised end to end.</summary>
    public class LiveServerTests
    {
        private sealed class Stub : IDisposable
        {
            public readonly HttpListener Listener = new HttpListener();
            public readonly string Url;
            public readonly List<(string method, string path, string auth, string body)> Seen = new List<(string, string, string, string)>();
            public Func<int, (int status, string body, string? location)> Reply = n => (200, "{}", null);
            private readonly Task _loop;

            public Stub()
            {
                var port = FreePort();
                Url = "http://127.0.0.1:" + port;
                Listener.Prefixes.Add(Url + "/");
                Listener.Start();
                _loop = Task.Run(async () =>
                {
                    var n = 0;
                    while (Listener.IsListening)
                    {
                        HttpListenerContext ctx;
                        try { ctx = await Listener.GetContextAsync(); } catch { return; }
                        var body = new StreamReader(ctx.Request.InputStream, Encoding.UTF8).ReadToEnd();
                        lock (Seen) Seen.Add((ctx.Request.HttpMethod, ctx.Request.Url!.PathAndQuery, ctx.Request.Headers["Authorization"] ?? "", body));
                        var (status, text, loc) = Reply(++n);
                        ctx.Response.StatusCode = status;
                        if (loc != null) ctx.Response.RedirectLocation = loc;
                        var bytes = Encoding.UTF8.GetBytes(text);
                        ctx.Response.ContentType = "application/json";
                        ctx.Response.OutputStream.Write(bytes, 0, bytes.Length);
                        ctx.Response.Close();
                    }
                });
            }

            private static int FreePort()
            {
                var l = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
                l.Start();
                var p = ((IPEndPoint)l.LocalEndpoint).Port;
                l.Stop();
                return p;
            }

            public void Dispose() { Listener.Close(); }
        }

        private static LoyaltteClient Client(string url, int retries = 2) => new LoyaltteClient("lyt_test_fake_key_0000000000", new LoyaltteClientOptions
        {
            BaseUrl = url,
            MaxRetries = retries,
            SleepAsync = (d, ct) => Task.CompletedTask,
        });

        [Fact]
        public async Task RoundTripOverRealHttp()
        {
            using var stub = new Stub();
            stub.Reply = n => n == 1 ? (503, "{}", null) : (200, "{\"found\":true,\"customer\":{\"id\":\"c1\"}}", null);
            using var client = Client(stub.Url);
            var res = await client.Customers.LookupAsync(email: "a@b.co");
            Assert.Equal("c1", res.GetProperty("customer").GetProperty("id").GetString());
            Assert.Equal(2, stub.Seen.Count);
            Assert.Equal("Bearer lyt_test_fake_key_0000000000", stub.Seen[0].auth);
        }

        [Fact]
        public async Task PostBodyArrivesIntact()
        {
            using var stub = new Stub();
            stub.Reply = n => (200, "{\"replayed\":false}", null);
            using var client = Client(stub.Url);
            await client.Bills.CreateAsync(new { bill_number = "B-Å", amount = 12.30m }, "k1");
            Assert.Equal("POST", stub.Seen[0].method);
            var doc = JsonDocument.Parse(stub.Seen[0].body).RootElement;
            Assert.Equal("B-Å", doc.GetProperty("bill_number").GetString());
            Assert.Equal("12.30", doc.GetProperty("amount").GetString());
        }

        [Fact]
        public async Task RedirectsAreNotFollowed()
        {
            using var other = new Stub();
            using var stub = new Stub();
            stub.Reply = n => (302, "", other.Url + "/steal");
            using var client = Client(stub.Url);
            var ex = await Assert.ThrowsAsync<LoyaltteException>(() => client.Key.RetrieveAsync());
            Assert.Equal(302, ex.Status);
            Assert.Empty(other.Seen);
        }

        [Fact]
        public async Task ConnectionRefusedIsRetriedThenReported()
        {
            var url = "http://127.0.0.1:" + ((IPEndPoint)Bind()).Port;
            using var client = Client(url, retries: 1);
            var ex = await Assert.ThrowsAsync<ApiConnectionException>(() => client.Events.SendAsync(new object[] { new { id = "e" } }));
            Assert.Equal("CONNECTION_ERROR", ex.Code);
            Assert.Contains("Could not connect", ex.Message);
        }

        private static EndPoint Bind()
        {
            var l = new System.Net.Sockets.TcpListener(IPAddress.Loopback, 0);
            l.Start();
            var ep = l.LocalEndpoint;
            l.Stop();
            return ep;
        }
    }
}
