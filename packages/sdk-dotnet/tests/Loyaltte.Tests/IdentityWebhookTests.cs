using System;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Xunit;

namespace Loyaltte.Tests
{
    public class IdentityWebhookTests
    {
        private const string Whsec = "whsec_contract_test_secret_0001";
        private const long Now = 1794000000;
        private const string Body = "{\"id\":\"7a8b9c0d-1e2f-4a3b-c4d5-e6f7a8b9c0d1\",\"type\":\"purchase.completed\",\"data\":{\"customer_id\":\"3f1c\",\"store_id\":null,\"note\":\"Åsa ü 日本\"}}";

        internal static string Mac(long t, string? body = null, string secret = Whsec)
        {
            using var h = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
            var bytes = h.ComputeHash(Encoding.UTF8.GetBytes(t + "." + (body ?? Body)));
            var sb = new StringBuilder();
            foreach (var b in bytes) sb.Append(b.ToString("x2"));
            return sb.ToString();
        }

        internal static JsonElement Contract()
        {
            var path = Path.Combine(AppContext.BaseDirectory, "fixtures", "identity.json");
            var monorepo = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../../sdk-spec/contract/rules/identity.json"));
            return JsonDocument.Parse(File.ReadAllText(File.Exists(monorepo) ? monorepo : path)).RootElement.Clone();
        }

        [Fact]
        public void IdentityVectorsFromContract()
        {
            var c = Contract();
            var secret = c.GetProperty("secret").GetString()!;
            foreach (var v in c.GetProperty("vectors").EnumerateArray())
            {
                var cid = v.GetProperty("customer_id").GetString()!;
                var ts = v.GetProperty("timestamp").GetInt64();
                var bound = Identity.Sign(secret, cid, v.GetProperty("install_id").GetString(), ts);
                Assert.Equal(v.GetProperty("install_bound").GetString(), bound.Signature);
                Assert.Equal("install", bound.Bind);
                Assert.Equal(cid, bound.CustomerId);
                Assert.Equal(ts, bound.Timestamp);
                var plain = Identity.Sign(secret, cid, null, ts);
                Assert.Equal(v.GetProperty("plain").GetString(), plain.Signature);
                Assert.Null(plain.Bind);
            }
        }

        [Fact]
        public void SignRefusesAColonInTheInstallIdOnly()
        {
            var c = Contract();
            var secret = c.GetProperty("secret").GetString()!;
            var count = 0;
            foreach (var r in c.GetProperty("refusals").EnumerateArray())
            {
                count++;
                var install = r.GetProperty("install_id").GetString();
                var e = Assert.Throws<ValidationException>(() =>
                    Identity.Sign(secret, r.GetProperty("customer_id").GetString()!, install, r.GetProperty("timestamp").GetInt64()));
                Assert.Equal("INVALID_ARGUMENT", e.Code);
                Assert.Null(e.Status);
                Assert.True(e.Fields!.ContainsKey("install_id"));
            }
            Assert.True(count >= 2);
        }

        [Fact]
        public void SignedIdentitySerialisesWithSnakeCaseNames()
        {
            var json = JsonSerializer.Serialize(Identity.Sign("lps_fake", "C1", "inst_1", 5));
            Assert.Contains("\"customer_id\":\"C1\"", json);
            Assert.Contains("\"bind\":\"install\"", json);
        }

        [Fact]
        public void IdentityDefaultsTimestampToNowAndValidates()
        {
            Assert.InRange(Identity.Sign("lps_fake", "C1", "i").Timestamp, DateTimeOffset.UtcNow.ToUnixTimeSeconds() - 2, DateTimeOffset.UtcNow.ToUnixTimeSeconds() + 2);
            Assert.Throws<ArgumentException>(() => Identity.Sign("", "C1"));
            Assert.Throws<ArgumentException>(() => Identity.Sign("s", ""));
            Assert.Throws<ArgumentException>(() => Identity.Sign("s", "C1", ""));
        }

        public static IEnumerable<object[]> Cases()
        {
            long now = Now;
            var other = Mac(now, "tampered");
            yield return new object[] { "valid", $"t={now},v1={Mac(now)}", Body, true };
            yield return new object[] { "rotation second v1", $"t={now},v1={other},v1={Mac(now)}", Body, true };
            yield return new object[] { "tampered body", $"t={now},v1={Mac(now)}", "tampered", false };
            yield return new object[] { "wrong secret", $"t={now},v1={Mac(now, null, "whsec_other")}", Body, false };
            yield return new object[] { "too old", $"t={now - 301},v1={Mac(now - 301)}", Body, false };
            yield return new object[] { "exactly 5 minutes", $"t={now - 300},v1={Mac(now - 300)}", Body, true };
            yield return new object[] { "too far in the future", $"t={now + 301},v1={Mac(now + 301)}", Body, false };
            yield return new object[] { "future within tolerance", $"t={now + 300},v1={Mac(now + 300)}", Body, true };
            yield return new object[] { "no timestamp", $"v1={Mac(now)}", Body, false };
            yield return new object[] { "no signature", $"t={now}", Body, false };
            yield return new object[] { "garbage signature", $"t={now},v1=zz", Body, false };
            yield return new object[] { "malformed header", "garbage", Body, false };
            yield return new object[] { "empty header", "", Body, false };
            yield return new object[] { "non-numeric t", $"t=abc,v1={Mac(now)}", Body, false };
            yield return new object[] { "negative t", $"t=-5,v1={Mac(now)}", Body, false };
            yield return new object[] { "two t values", $"t={now},t={now},v1={Mac(now)}", Body, false };
            yield return new object[] { "uppercase hex", $"t={now},v1={Mac(now).ToUpperInvariant()}", Body, true };
            yield return new object[] { "trailing comma", $"t={now},v1={Mac(now)},", Body, true };
            yield return new object[] { "spaces after commas", $"t={now}, v1={Mac(now)}", Body, true };
            yield return new object[] { "truncated signature", $"t={now},v1={Mac(now).Substring(0, 60)}", Body, false };
            yield return new object[] { "empty body signed ok", $"t={now},v1={Mac(now, "")}", "", true };
        }

        [Theory]
        [MemberData(nameof(Cases))]
        public void WebhookCases(string name, string header, string raw, bool expect)
        {
            Assert.True(expect == Webhook.Verify(Whsec, header, raw, 300, Now), name);
            Assert.True(expect == Webhook.Verify(Whsec, header, Encoding.UTF8.GetBytes(raw), 300, Now), name);
        }

        [Fact]
        public void NullHeaderIsFalse() => Assert.False(Webhook.Verify(Whsec, null, Body, 300, Now));

        [Fact]
        public void NonAsciiBodyIsHashedAsBytes()
        {
            var body = "{\"n\":\"Åsa ü 日本\"}";
            Assert.True(Webhook.Verify(Whsec, $"t={Now},v1={Mac(Now, body)}", Encoding.UTF8.GetBytes(body), 300, Now));
            var reencoded = JsonSerializer.Serialize(JsonDocument.Parse(body).RootElement); // escaped unicode: different bytes
            Assert.NotEqual(body, reencoded);
            Assert.False(Webhook.Verify(Whsec, $"t={Now},v1={Mac(Now, body)}", reencoded, 300, Now));
        }

        [Fact]
        public void RotationWithTwoSecrets()
        {
            var header = $"t={Now},v1={Mac(Now, null, "whsec_old")}";
            Assert.True(Webhook.Verify(new[] { "whsec_new", "whsec_old" }, header, Body, 300, Now));
            Assert.False(Webhook.Verify(new[] { "whsec_new" }, header, Body, 300, Now));
            Assert.False(Webhook.Verify(new string[0], header, Body, 300, Now));
            Assert.False(Webhook.Verify("", $"t={Now},v1={Mac(Now, null, "")}", Body, 300, Now));
        }

        [Fact]
        public void ConstructEvent()
        {
            var ev = Webhook.ConstructEvent(Whsec, $"t={Now},v1={Mac(Now)}", Body, 300, Now);
            Assert.Equal("purchase.completed", ev.GetProperty("type").GetString());
            Assert.Equal("Åsa ü 日本", ev.GetProperty("data").GetProperty("note").GetString());
            var ex = Assert.Throws<WebhookSignatureException>(() => Webhook.ConstructEvent(Whsec, $"t={Now},v1=bad", Body, 300, Now));
            Assert.Equal("INVALID_SIGNATURE", ex.Code);
        }

        [Fact]
        public void ConstructEventRejectsNonJsonEvenIfSigned()
        {
            Assert.Throws<WebhookSignatureException>(() => Webhook.ConstructEvent(Whsec, $"t={Now},v1={Mac(Now, "not json")}", "not json", 300, Now));
            Assert.Throws<WebhookSignatureException>(() => Webhook.ConstructEvent(Whsec, $"t={Now},v1={Mac(Now, "[1]")}", "[1]", 300, Now));
        }

        [Fact]
        public void FixedTimeEqualsBehaves()
        {
            Assert.True(Webhook.FixedTimeEquals(new byte[] { 1, 2 }, new byte[] { 1, 2 }));
            Assert.False(Webhook.FixedTimeEquals(new byte[] { 1, 2 }, new byte[] { 1, 3 }));
            Assert.False(Webhook.FixedTimeEquals(new byte[] { 1, 2 }, new byte[] { 1 }));
        }

        [Fact]
        public void HarnessMatchesContract()
        {
            var c = Contract();
            var lines = new List<string>();
            var expect = new List<string>();
            string B(string s) => Convert.ToBase64String(Encoding.UTF8.GetBytes(s));
            var secret = c.GetProperty("secret").GetString()!;
            foreach (var v in c.GetProperty("vectors").EnumerateArray())
            {
                var cid = v.GetProperty("customer_id").GetString()!;
                var ts = v.GetProperty("timestamp").GetInt64();
                lines.Add($"sign\t{secret}\t{B(cid)}\t{ts}\t{v.GetProperty("install_id").GetString()}");
                expect.Add(v.GetProperty("install_bound").GetString()!);
                lines.Add($"sign\t{secret}\t{B(cid)}\t{ts}\t-");
                expect.Add(v.GetProperty("plain").GetString()!);
            }
            foreach (var r in c.GetProperty("refusals").EnumerateArray())
            {
                var install = r.GetProperty("install_id").GetString();
                lines.Add($"sign\t{secret}\t{B(r.GetProperty("customer_id").GetString()!)}\t{r.GetProperty("timestamp").GetInt64()}\t{install}");
                expect.Add("REFUSED");
            }
            foreach (var (h, b, e) in new[]
            {
                ($"t={Now},v1={Mac(Now)}", Body, "true"),
                ($"t={Now},v1={Mac(Now)}", "tampered", "false"),
                ($"t={Now + 301},v1={Mac(Now + 301)}", Body, "false"),
                ($"t={Now},v1={Mac(Now, "tampered")},v1={Mac(Now)}", Body, "true"),
            })
            {
                lines.Add($"verify\t{Whsec}\t{Now}\t{B(h)}\t{B(b)}");
                expect.Add(e);
            }
            var output = new StringWriter { NewLine = "\n" };
            Harness.Program.Run(new StringReader(string.Join("\n", lines) + "\n"), output);
            Assert.Equal(expect, new List<string>(output.ToString().TrimEnd('\n').Split('\n')));
        }
    }
}
