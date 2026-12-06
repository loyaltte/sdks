using System;
using System.Collections.Generic;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

namespace Loyaltte
{
    /// <summary>
    /// Verifying webhooks: <c>Loyaltte-Signature: t=&lt;unix time&gt;,v1=&lt;hex&gt;[,v1=&lt;hex&gt;]</c>.
    /// The signature is hex HMAC-SHA256, keyed with the signing secret (<c>whsec_...</c>), of <c>"&lt;t&gt;."</c> plus the
    /// RAW body exactly as received (bytes, before any JSON parsing).
    /// </summary>
    public static class Webhook
    {
        /// <summary>Default replay window, in seconds, both ways.</summary>
        public const int DefaultTolerance = 300;

        /// <summary>
        /// True only when a v1 matches (constant time) and t is within <paramref name="tolerance"/> seconds of now, both ways.
        /// A malformed header is false, never an exception.
        /// </summary>
        public static bool Verify(string secret, string? header, byte[] rawBody, int tolerance = DefaultTolerance, long? now = null)
            => Verify(new[] { secret }, header, rawBody, tolerance, now);

        /// <inheritdoc cref="Verify(string,string?,byte[],int,long?)" />
        public static bool Verify(string secret, string? header, string rawBody, int tolerance = DefaultTolerance, long? now = null)
            => Verify(new[] { secret }, header, Encoding.UTF8.GetBytes(rawBody ?? ""), tolerance, now);

        /// <summary>Pass both secrets during a rotation: any match is enough.</summary>
        public static bool Verify(IEnumerable<string> secrets, string? header, string rawBody, int tolerance = DefaultTolerance, long? now = null)
            => Verify(secrets, header, Encoding.UTF8.GetBytes(rawBody ?? ""), tolerance, now);

        /// <inheritdoc cref="Verify(IEnumerable{string},string?,string,int,long?)" />
        public static bool Verify(IEnumerable<string> secrets, string? header, byte[] rawBody, int tolerance = DefaultTolerance, long? now = null)
        {
            if (header == null || secrets == null || rawBody == null) return false;
            var keys = secrets.Where(s => !string.IsNullOrEmpty(s)).ToList();
            if (keys.Count == 0) return false;
            if (!TryParse(header, out var t, out var sigs)) return false;
            var current = now ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            if (Math.Abs(current - t) > tolerance) return false;

            var prefix = Encoding.ASCII.GetBytes(t.ToString(System.Globalization.CultureInfo.InvariantCulture) + ".");
            var signed = new byte[prefix.Length + rawBody.Length];
            Buffer.BlockCopy(prefix, 0, signed, 0, prefix.Length);
            Buffer.BlockCopy(rawBody, 0, signed, prefix.Length, rawBody.Length);
            var candidates = sigs.Select(s => Encoding.UTF8.GetBytes(s.ToLowerInvariant())).ToList();
            var matched = false;
            foreach (var secret in keys) // no early exit: the work does not depend on which one matches
            {
                using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
                var expected = Encoding.ASCII.GetBytes(Hex.Lower(hmac.ComputeHash(signed)));
                foreach (var c in candidates)
                    if (FixedTimeEquals(expected, c)) matched = true;
            }
            return matched;
        }

        /// <summary>Verify, then return the decoded event. Throws <see cref="WebhookSignatureException"/> when verification fails.</summary>
        public static JsonElement ConstructEvent(string secret, string? header, byte[] rawBody, int tolerance = DefaultTolerance, long? now = null)
            => ConstructEvent(new[] { secret }, header, rawBody, tolerance, now);

        /// <inheritdoc cref="ConstructEvent(string,string?,byte[],int,long?)" />
        public static JsonElement ConstructEvent(string secret, string? header, string rawBody, int tolerance = DefaultTolerance, long? now = null)
            => ConstructEvent(new[] { secret }, header, Encoding.UTF8.GetBytes(rawBody ?? ""), tolerance, now);

        /// <inheritdoc cref="ConstructEvent(string,string?,byte[],int,long?)" />
        public static JsonElement ConstructEvent(IEnumerable<string> secrets, string? header, string rawBody, int tolerance = DefaultTolerance, long? now = null)
            => ConstructEvent(secrets, header, Encoding.UTF8.GetBytes(rawBody ?? ""), tolerance, now);

        /// <inheritdoc cref="ConstructEvent(string,string?,byte[],int,long?)" />
        public static JsonElement ConstructEvent(IEnumerable<string> secrets, string? header, byte[] rawBody, int tolerance = DefaultTolerance, long? now = null)
        {
            if (!Verify(secrets, header, rawBody, tolerance, now))
                throw new WebhookSignatureException("Webhook signature verification failed.", "INVALID_SIGNATURE");
            try
            {
                using var doc = JsonDocument.Parse(rawBody);
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                    throw new WebhookSignatureException("Webhook body is not a JSON object.", "INVALID_PAYLOAD");
                return doc.RootElement.Clone();
            }
            catch (JsonException)
            {
                throw new WebhookSignatureException("Webhook body is not valid JSON.", "INVALID_PAYLOAD");
            }
        }

        private static bool TryParse(string header, out long t, out List<string> sigs)
        {
            t = 0;
            sigs = new List<string>();
            var haveT = false;
            foreach (var raw in header.Split(','))
            {
                var piece = raw.Trim();
                if (piece.Length == 0) continue;
                var eq = piece.IndexOf('=');
                if (eq < 0) return false;
                var key = piece.Substring(0, eq);
                var value = piece.Substring(eq + 1);
                if (key == "t")
                {
                    if (haveT || value.Length == 0 || value.Length > 15) return false; // duplicate or absurd
                    foreach (var ch in value) if (ch < '0' || ch > '9') return false; // non-numeric or signed
                    t = long.Parse(value, System.Globalization.CultureInfo.InvariantCulture);
                    haveT = true;
                }
                else if (key == "v1")
                {
                    sigs.Add(value);
                }
            }
            return haveT && sigs.Count > 0;
        }

        internal static bool FixedTimeEquals(byte[] a, byte[] b)
        {
#if NET8_0_OR_GREATER
            return CryptographicOperations.FixedTimeEquals(a, b);
#else
            if (a.Length != b.Length) return false;
            var diff = 0;
            for (var i = 0; i < a.Length; i++) diff |= a[i] ^ b[i];
            return diff == 0;
#endif
        }
    }
}
