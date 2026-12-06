using System;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Serialization;

namespace Loyaltte
{
    /// <summary>What your sign-in endpoint hands the app: serialise it as is (snake_case names).</summary>
    public sealed class SignedIdentity
    {
        /// <summary>Creates the value.</summary>
        public SignedIdentity(string customerId, long timestamp, string signature, string? bind)
        {
            CustomerId = customerId;
            Timestamp = timestamp;
            Signature = signature;
            Bind = bind;
        }

        /// <summary>The customer id that was signed.</summary>
        [JsonPropertyName("customer_id")] public string CustomerId { get; }

        /// <summary>Unix seconds when signed.</summary>
        [JsonPropertyName("timestamp")] public long Timestamp { get; }

        /// <summary>Hex HMAC-SHA256.</summary>
        [JsonPropertyName("signature")] public string Signature { get; }

        /// <summary>"install" when bound to an install id, else null (the older plain form).</summary>
        [JsonPropertyName("bind")] public string? Bind { get; }
    }

    /// <summary>Signing a customer in: the brand's server signs, the app or page only passes the values on.</summary>
    public static class Identity
    {
        /// <summary>
        /// Sign a customer in with your identify secret (<c>lps_...</c>, Settings &gt; App push).
        /// Install-bound (use this): hex HMAC-SHA256 of <c>customer:timestamp:install</c>, bind "install".
        /// Plain (older SDKs, when <paramref name="installId"/> is null): <c>customer:timestamp</c>, bind null.
        /// The server accepts a timestamp within 900 seconds. UTF-8 bytes.
        /// An <paramref name="installId"/> containing ':' (the separator) is refused with a
        /// <see cref="ValidationException"/>, code INVALID_ARGUMENT. A <paramref name="customerId"/> may contain ':'.
        /// </summary>
        public static SignedIdentity Sign(string secret, string customerId, string? installId = null, long? timestamp = null)
        {
            if (string.IsNullOrEmpty(secret)) throw new ArgumentException("secret must be your identify secret (lps_...)", nameof(secret));
            if (string.IsNullOrEmpty(customerId)) throw new ArgumentException("customerId must be a non-empty string", nameof(customerId));
            if (installId != null && installId.Length == 0)
                throw new ArgumentException("installId must be non-empty, or null for the older plain form", nameof(installId));
            // ':' joins the parts: an install id that holds one could make a signature fit two different (customer, install) pairs.
            if (installId != null && installId.IndexOf(':') >= 0)
                throw Invalid.Argument("installId must not contain ':' (it separates the signed parts)", "install_id", "invalid");
            var ts = timestamp ?? DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            string text;
            if (installId != null)
            {
                text = customerId + ":" + ts.ToString(System.Globalization.CultureInfo.InvariantCulture) + ":" + installId;
            }
            else
            {
                text = customerId + ":" + ts.ToString(System.Globalization.CultureInfo.InvariantCulture);
            }
            using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes(secret));
            var sig = Hex.Lower(hmac.ComputeHash(Encoding.UTF8.GetBytes(text)));
            return new SignedIdentity(customerId, ts, sig, installId != null ? "install" : null);
        }
    }

    internal static class Hex
    {
        public static string Lower(byte[] bytes)
        {
            var sb = new StringBuilder(bytes.Length * 2);
            foreach (var b in bytes) sb.Append(b.ToString("x2", System.Globalization.CultureInfo.InvariantCulture));
            return sb.ToString();
        }
    }
}
