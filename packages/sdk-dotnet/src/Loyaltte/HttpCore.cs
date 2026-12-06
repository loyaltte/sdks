using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Text;
using System.Text.RegularExpressions;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;

namespace Loyaltte
{
    /// <summary>One request, retried per the contract (packages/sdk-spec x-retry).</summary>
    internal sealed class HttpCore : IDisposable
    {
        // x-retry in packages/sdk-spec/openapi.yaml
        private static readonly HashSet<int> RetryStatuses = new HashSet<int> { 408, 425, 429, 500, 502, 503, 504 };
        private const int BaseMs = 1000, MaxMs = 60000, Multiplier = 2;
        private const int MaxRetryAfterSeconds = 3600;
        private const double MaxTotalSleepSeconds = 300; // across one call's retries
        private const int MaxResponseBytes = 16 * 1024 * 1024;

        private readonly string _secret;
        private readonly string _baseUrl;
        private readonly TimeSpan _timeout;
        private readonly int _maxRetries;
        private readonly HttpClient _http;
        private readonly bool _ownsHttp;
        private readonly Func<TimeSpan, CancellationToken, Task> _sleep;
        private readonly Func<double> _rand;

        public HttpCore(string secretKey, LoyaltteClientOptions options)
        {
            _secret = CheckSecretKey(secretKey);
            var baseUrl = options.BaseUrl ?? "";
            if (!Uri.TryCreate(baseUrl, UriKind.Absolute, out var uri) || (uri.Scheme != "https" && uri.Scheme != "http"))
                throw new ArgumentException("BaseUrl must be an http(s) URL", nameof(options));
            if (uri.Scheme == "http" && !(uri.IsLoopback))
                throw new ArgumentException("BaseUrl must be https (plain http is only allowed for localhost, in tests)", nameof(options));
            if (options.MaxRetries < 0) throw new ArgumentException("MaxRetries must be 0 or more", nameof(options));
            if (options.Timeout <= TimeSpan.Zero) throw new ArgumentException("Timeout must be positive", nameof(options));
            _baseUrl = baseUrl.TrimEnd('/');
            _timeout = options.Timeout;
            _maxRetries = options.MaxRetries;
            _sleep = options.SleepAsync ?? ((d, ct) => Task.Delay(d, ct));
            var rng = new Random();
            _rand = options.Random ?? (() => { lock (rng) return rng.NextDouble(); });
            if (options.HttpClient != null)
            {
                _http = options.HttpClient;
            }
            else
            {
                // Never follow redirects: a redirect must not carry the Authorization header to another host.
                var handler = options.HttpMessageHandler ?? new HttpClientHandler { AllowAutoRedirect = false };
                _http = new HttpClient(handler, disposeHandler: options.HttpMessageHandler == null) { Timeout = System.Threading.Timeout.InfiniteTimeSpan };
                _ownsHttp = true;
            }
            BaseUrl = _baseUrl;
        }

        public string BaseUrl { get; }

        public void Dispose()
        {
            if (_ownsHttp) _http.Dispose();
        }

        internal static string CheckSecretKey(string? secretKey)
        {
            if (string.IsNullOrWhiteSpace(secretKey))
                throw new LoyaltteException("Loyaltte needs your secret key (lyt_live_... or lyt_test_...), from Settings > API keys.", code: "INVALID_KEY");
            if (secretKey!.StartsWith("lak_", StringComparison.Ordinal))
                throw new LoyaltteException("That is a publishable key (lak_...), which belongs in apps and web pages. Server code needs a secret key (lyt_live_... or lyt_test_...).", code: "INVALID_KEY");
            if (secretKey.StartsWith("lps_", StringComparison.Ordinal))
                throw new LoyaltteException("That is an identify secret (lps_...). Use it with Identity.Sign(); the API client needs a secret key (lyt_live_... or lyt_test_...).", code: "INVALID_KEY");
            if (!IsPrintableAscii(secretKey) || secretKey.IndexOf(' ') >= 0)
                throw new LoyaltteException("The secret key has stray whitespace or odd characters; check how you read it from your settings.", code: "INVALID_KEY");
            return secretKey;
        }

        internal static bool IsPrintableAscii(string s)
        {
            foreach (var c in s) if (c < 0x20 || c > 0x7e) return false;
            return true;
        }

        public static string NewIdempotencyKey() => Guid.NewGuid().ToString();

        public static string CheckIdempotencyKey(string? key)
        {
            if (key == null) return NewIdempotencyKey();
            if (key.Length == 0 || key.Length > 255 || !IsPrintableAscii(key))
                throw Invalid.Argument("idempotencyKey must be 1-255 printable ASCII characters", "idempotency_key", "invalid");
            return key;
        }

        // ---- JSON bodies -------------------------------------------------------------------------------
        private static readonly JsonSerializerOptions Lax = MakeOptions(strict: false);
        private static readonly JsonSerializerOptions Strict = MakeOptions(strict: true);

        private static JsonSerializerOptions MakeOptions(bool strict)
        {
            var o = new JsonSerializerOptions
            {
                PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower, // POCOs; dictionary keys and explicit names are untouched
                DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
            };
            o.Converters.Add(new DecimalAsStringConverter());
            if (strict)
            {
                o.Converters.Add(new RefuseFloatConverter<double>());
                o.Converters.Add(new RefuseFloatConverter<float>());
                o.Converters.Add(new StrictElementConverter());
            }
            return o;
        }

        /// <summary>Serialise a body: decimal becomes a string. With strictMoney a double or float anywhere is refused.</summary>
        public static byte[] Serialize(object body, bool strictMoney)
        {
            try
            {
                var bytes = JsonSerializer.SerializeToUtf8Bytes(body, body.GetType(), strictMoney ? Strict : Lax);
                if (strictMoney) CheckMoney(bytes);
                return bytes;
            }
            catch (JsonException ex) when (ex.InnerException is ValidationException inner)
            {
                throw inner;
            }
            catch (JsonException ex)
            {
                throw Invalid.Argument("The body could not be serialised to JSON: " + ex.Message, "body", "invalid");
            }
        }

        private static readonly Regex MoneyText = new Regex(@"^[0-9]+(\.[0-9]+)?$", RegexOptions.CultureInvariant);

        // Every "amount" in a bill or return body is decimal text like "4200.00": a number or other text is refused.
        private static void CheckMoney(byte[] bytes)
        {
            using var doc = JsonDocument.Parse(bytes);
            CheckMoney(doc.RootElement);
        }

        private static void CheckMoney(JsonElement el)
        {
            if (el.ValueKind == JsonValueKind.Object)
            {
                foreach (var p in el.EnumerateObject())
                {
                    if (p.Name == "amount" && p.Value.ValueKind != JsonValueKind.Null &&
                        !(p.Value.ValueKind == JsonValueKind.String && MoneyText.IsMatch(p.Value.GetString()!)))
                        throw MoneyError();
                    CheckMoney(p.Value);
                }
            }
            else if (el.ValueKind == JsonValueKind.Array)
            {
                foreach (var i in el.EnumerateArray()) CheckMoney(i);
            }
        }

        private static ValidationException MoneyError() =>
            Invalid.Argument("amount must be decimal text like \"4200.00\" (digits with an optional decimal part), not a number", "amount", "must be a decimal string like \"4200.00\"");

        private static void RefuseFractions(JsonElement el)
        {
            switch (el.ValueKind)
            {
                case JsonValueKind.Number:
                    var raw = el.GetRawText();
                    if (raw.IndexOfAny(new[] { '.', 'e', 'E' }) >= 0) throw FloatError();
                    break;
                case JsonValueKind.Object:
                    foreach (var p in el.EnumerateObject()) RefuseFractions(p.Value);
                    break;
                case JsonValueKind.Array:
                    foreach (var i in el.EnumerateArray()) RefuseFractions(i);
                    break;
            }
        }

        internal static ValidationException FloatError() =>
            Invalid.Argument("floating-point numbers are not accepted for money; pass a decimal or a decimal string (e.g. \"4200.00\")", "amount", "must be a decimal string like \"4200.00\"");

        private sealed class DecimalAsStringConverter : JsonConverter<decimal>
        {
            public override decimal Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
                reader.TokenType == JsonTokenType.String
                    ? decimal.Parse(reader.GetString()!, NumberStyles.Number, CultureInfo.InvariantCulture)
                    : reader.GetDecimal();

            public override void Write(Utf8JsonWriter writer, decimal value, JsonSerializerOptions options) =>
                writer.WriteStringValue(value.ToString(CultureInfo.InvariantCulture));
        }

        // JsonElement values (also nested in dictionaries or your own classes) are checked for fractional numbers.
        private sealed class StrictElementConverter : JsonConverter<JsonElement>
        {
            public override JsonElement Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
                JsonDocument.ParseValue(ref reader).RootElement.Clone();

            public override void Write(Utf8JsonWriter writer, JsonElement value, JsonSerializerOptions options)
            {
                RefuseFractions(value);
                value.WriteTo(writer);
            }
        }

        private sealed class RefuseFloatConverter<T> : JsonConverter<T> where T : struct
        {
            public override T Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
                throw new NotSupportedException();

            public override void Write(Utf8JsonWriter writer, T value, JsonSerializerOptions options) => throw FloatError();
        }

        // ---- requests ----------------------------------------------------------------------------------
        private enum Failure { None, TlsCertificate, NeverReached, Ambiguous }

        public async Task<JsonElement> RequestAsync(
            HttpMethod method,
            string path,
            IEnumerable<KeyValuePair<string, string>>? query = null,
            byte[]? payload = null,
            bool idempotent = false,
            string? idempotencyKey = null,
            CancellationToken cancellationToken = default)
        {
            var url = _baseUrl + path;
            if (query != null)
            {
                var sb = new StringBuilder();
                foreach (var kv in query)
                    sb.Append(sb.Length == 0 ? '?' : '&').Append(Uri.EscapeDataString(kv.Key)).Append('=').Append(Uri.EscapeDataString(kv.Value));
                url += sb.ToString();
            }
            var repeatable = method == HttpMethod.Get || idempotent;
            try
            {
                return await AttemptsAsync(method, url, payload, idempotencyKey, repeatable, cancellationToken).ConfigureAwait(false);
            }
            catch (LoyaltteException ex)
            {
                if (idempotencyKey != null) ex.IdempotencyKey = idempotencyKey; // resend with this key to stay safe
                throw;
            }
        }

        private async Task<JsonElement> AttemptsAsync(HttpMethod method, string url, byte[]? payload, string? idempotencyKey, bool repeatable, CancellationToken ct)
        {
            var attempt = 0;
            double slept = 0;
            while (true)
            {
                attempt++;
                var canRetry = attempt <= _maxRetries && slept < MaxTotalSleepSeconds;
                int status = 0;
                Dictionary<string, string> headers = null!;
                byte[] data = Array.Empty<byte>();
                var failure = Failure.None;
                string failureType = "";
                try
                {
                    using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                    cts.CancelAfter(_timeout);
                    using var req = BuildRequest(method, url, payload, idempotencyKey);
                    using var resp = await _http.SendAsync(req, HttpCompletionOption.ResponseHeadersRead, cts.Token).ConfigureAwait(false);
                    status = (int)resp.StatusCode;
                    headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                    foreach (var h in resp.Headers) headers[h.Key] = string.Join(",", h.Value);
                    foreach (var h in resp.Content.Headers) headers[h.Key] = string.Join(",", h.Value);
                    data = await ReadCappedAsync(resp.Content, cts.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    throw;
                }
                catch (TooLargeException)
                {
                    throw new ApiException("Loyaltte answered with a response that is too large.", status, "RESPONSE_TOO_LARGE");
                }
                catch (Exception ex) when (ex is HttpRequestException || ex is System.Security.Authentication.AuthenticationException || ex is IOException || ex is OperationCanceledException || ex is ObjectDisposedException)
                {
                    failure = Classify(ex);
                    failureType = ex.GetType().Name;
                }

                if (failure == Failure.TlsCertificate)
                    throw new ApiConnectionException("TLS verification failed; refusing to send the request.", code: "TLS_VERIFICATION_FAILED");
                if (failure == Failure.NeverReached)
                {
                    if (canRetry) { slept += await PauseAsync(attempt, null, slept, ct).ConfigureAwait(false); continue; }
                    throw new ApiConnectionException("Could not connect to Loyaltte (" + failureType + ").", code: "CONNECTION_ERROR");
                }
                if (failure == Failure.Ambiguous)
                {
                    // The request may have been processed: only repeat it when that is safe.
                    if (canRetry && repeatable) { slept += await PauseAsync(attempt, null, slept, ct).ConfigureAwait(false); continue; }
                    throw new ApiConnectionException("No answer from Loyaltte (" + failureType + "); the request may have been processed.", code: "CONNECTION_ERROR");
                }

                if (status >= 200 && status < 300) return DecodeOk(status, data);
                var retryAfter = ParseRetryAfter(headers);
                var safeToRepeat = repeatable || (status == 429 && retryAfter != null);
                // A Retry-After beyond what is left of the sleep budget is honoured by giving up, not by retrying early.
                var withinBudget = retryAfter == null || retryAfter.Value <= MaxTotalSleepSeconds - slept;
                if (canRetry && withinBudget && RetryStatuses.Contains(status) && safeToRepeat)
                {
                    slept += await PauseAsync(attempt, retryAfter, slept, ct).ConfigureAwait(false);
                    continue;
                }
                throw MakeError(status, headers, data, retryAfter);
            }
        }

        private HttpRequestMessage BuildRequest(HttpMethod method, string url, byte[]? payload, string? idempotencyKey)
        {
            var req = new HttpRequestMessage(method, new Uri(url, UriKind.Absolute));
            req.Headers.TryAddWithoutValidation("Authorization", "Bearer " + _secret);
            req.Headers.TryAddWithoutValidation("Accept", "application/json");
            req.Headers.TryAddWithoutValidation("User-Agent", "loyaltte-dotnet/" + Version.Current);
            req.Headers.TryAddWithoutValidation("X-Loyaltte-SDK", "dotnet/" + Version.Current);
            if (idempotencyKey != null) req.Headers.TryAddWithoutValidation("Idempotency-Key", idempotencyKey); // same value every attempt
            if (payload != null)
            {
                var content = new ByteArrayContent(payload);
                content.Headers.TryAddWithoutValidation("Content-Type", "application/json");
                req.Content = content;
            }
            return req;
        }

        private sealed class TooLargeException : Exception { }

        private static async Task<byte[]> ReadCappedAsync(HttpContent content, CancellationToken ct)
        {
            if (content.Headers.ContentLength > MaxResponseBytes) throw new TooLargeException();
#if NET8_0_OR_GREATER
            using var stream = await content.ReadAsStreamAsync(ct).ConfigureAwait(false);
#else
            using var stream = await content.ReadAsStreamAsync().ConfigureAwait(false);
#endif
            using var ms = new MemoryStream();
            var buf = new byte[16384];
            int n;
            while ((n = await stream.ReadAsync(buf, 0, buf.Length, ct).ConfigureAwait(false)) > 0)
            {
                if (ms.Length + n > MaxResponseBytes) throw new TooLargeException();
                ms.Write(buf, 0, n);
            }
            return ms.ToArray();
        }

        private static Failure Classify(Exception ex)
        {
            for (Exception? e = ex; e != null; e = e.InnerException)
            {
                if (e is System.Security.Authentication.AuthenticationException) return Failure.TlsCertificate;
            }
#if NET8_0_OR_GREATER
            if (ex is HttpRequestException hre)
            {
                if (hre.HttpRequestError == HttpRequestError.SecureConnectionError) return Failure.TlsCertificate;
                if (hre.HttpRequestError == HttpRequestError.NameResolutionError || hre.HttpRequestError == HttpRequestError.ConnectionError)
                    return Failure.NeverReached;
            }
#endif
            for (Exception? e = ex; e != null; e = e.InnerException)
            {
                if (e is SocketException se && IsConnectFailure(se.SocketErrorCode)) return Failure.NeverReached;
            }
            return Failure.Ambiguous; // includes timeouts and resets: the request may have arrived
        }

        private static bool IsConnectFailure(SocketError code)
        {
            switch (code)
            {
                case SocketError.ConnectionRefused:
                case SocketError.HostNotFound:
                case SocketError.NoData:
                case SocketError.TryAgain:
                case SocketError.NetworkUnreachable:
                case SocketError.HostUnreachable:
                case SocketError.NetworkDown:
                case SocketError.AddressNotAvailable:
                    return true;
                default:
                    return false;
            }
        }

        // ---- retry policy ------------------------------------------------------------------------------
        /// <summary>Full jitter: random(0, min(max, base * multiplier^(attempt-1))) seconds; Retry-After raises the floor.</summary>
        private double Delay(int attempt, double? retryAfter)
        {
            var ceiling = Math.Min((double)MaxMs, BaseMs * Math.Pow(Multiplier, attempt - 1));
            var delay = _rand() * ceiling / 1000;
            if (retryAfter != null) delay = Math.Max(delay, Math.Min(retryAfter.Value, MaxRetryAfterSeconds));
            return delay;
        }

        private async Task<double> PauseAsync(int attempt, double? retryAfter, double slept, CancellationToken ct)
        {
            var delay = Math.Min(Delay(attempt, retryAfter), Math.Max(MaxTotalSleepSeconds - slept, 0));
            await _sleep(TimeSpan.FromSeconds(delay), ct).ConfigureAwait(false);
            return delay;
        }

        private static double? ParseRetryAfter(IReadOnlyDictionary<string, string> headers)
        {
            if (!headers.TryGetValue("Retry-After", out var raw)) return null;
            raw = raw.Trim();
            if (raw.Length == 0 || raw.Length > 9) return null;
            foreach (var c in raw) if (c < '0' || c > '9') return null;
            return double.Parse(raw, CultureInfo.InvariantCulture);
        }

        // ---- responses ---------------------------------------------------------------------------------
        private static JsonElement DecodeOk(int status, byte[] data)
        {
            if (data.Length == 0 || Encoding.UTF8.GetString(data).Trim().Length == 0) return EmptyObject();
            try
            {
                using var doc = JsonDocument.Parse(data);
                return doc.RootElement.Clone();
            }
            catch (JsonException)
            {
                throw new ApiException("Loyaltte answered with something that is not JSON.", status, "INVALID_RESPONSE");
            }
        }

        private static JsonElement EmptyObject()
        {
            using var doc = JsonDocument.Parse("{}");
            return doc.RootElement.Clone();
        }

        private static string JsonEscape(string s) => JsonSerializer.Serialize(s).Trim('"');

        private string Redact(string text) => text.Length > 0 && text.Contains(_secret) ? text.Replace(_secret, "[redacted]").Replace(JsonEscape(_secret), "[redacted]") : text;

        private LoyaltteException MakeError(int status, IReadOnlyDictionary<string, string> headers, byte[] data, double? retryAfter)
        {
            string? code = null;
            var message = "Loyaltte answered HTTP " + status + ".";
            IReadOnlyDictionary<string, JsonElement>? fields = null;
            headers.TryGetValue("X-Request-Id", out var requestId);
            try
            {
                using var doc = JsonDocument.Parse(Redact(Encoding.UTF8.GetString(data)));
                if (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("error", out var err) && err.ValueKind == JsonValueKind.Object)
                {
                    if (err.TryGetProperty("code", out var c) && c.ValueKind == JsonValueKind.String) code = c.GetString();
                    if (err.TryGetProperty("message", out var m) && m.ValueKind == JsonValueKind.String && m.GetString()!.Length > 0) message = m.GetString()!;
                    if (err.TryGetProperty("requestId", out var r) && r.ValueKind == JsonValueKind.String) requestId = r.GetString();
                    if (err.TryGetProperty("fields", out var f) && f.ValueKind == JsonValueKind.Object)
                    {
                        var map = new Dictionary<string, JsonElement>();
                        foreach (var p in f.EnumerateObject()) map[p.Name] = p.Value.Clone();
                        fields = map;
                    }
                }
            }
            catch (JsonException) { }
            message = Redact(message);
            var ra = retryAfter == null ? (TimeSpan?)null : TimeSpan.FromSeconds(retryAfter.Value);
            if (status == 401) return new AuthenticationException(message, status, code, fields, requestId, ra);
            if (status == 403) return new PermissionDeniedException(message, status, code, fields, requestId, ra);
            if (status == 404) return new NotFoundException(message, status, code, fields, requestId, ra);
            if (status == 409) return new ConflictException(message, status, code, fields, requestId, ra);
            if (status == 400 || status == 422) return new ValidationException(message, status, code, fields, requestId, ra);
            if (status == 429) return new RateLimitException(message, status, code, fields, requestId, ra);
            return new ApiException(message, status, code, fields, requestId, ra);
        }
    }
}
