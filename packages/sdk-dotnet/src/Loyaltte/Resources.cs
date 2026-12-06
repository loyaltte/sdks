using System;
using System.Collections.Generic;
using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;

namespace Loyaltte
{
    /// <summary>The combined answer of <see cref="EventsResource.SendAsync"/>.</summary>
    public sealed class EventsResult
    {
        /// <summary>Events accepted.</summary>
        public int Accepted { get; internal set; }

        /// <summary>Events already seen (same id).</summary>
        public int Duplicates { get; internal set; }

        /// <summary>Events refused, as the API described them.</summary>
        public List<JsonElement> Rejected { get; } = new List<JsonElement>();

        /// <summary>Properties dropped from accepted events.</summary>
        public List<JsonElement> DroppedProperties { get; } = new List<JsonElement>();

        /// <summary>How many calls it took.</summary>
        public int Batches { get; internal set; }
    }

    /// <summary>Base of the resources.</summary>
    public abstract class ResourceBase
    {
        internal ResourceBase(HttpCore core) { Core = core; }
        internal HttpCore Core { get; }

        internal static string Id(string? value, string what)
        {
            if (string.IsNullOrWhiteSpace(value)) throw Invalid.Argument(what + " must be a non-empty string", what, "required");
            if (value!.Trim('.').Length == 0) throw Invalid.Argument(what + " is not valid", what, "invalid"); // "." and ".." are path segments
            return Uri.EscapeDataString(value);
        }

        internal static byte[] Body(object? body, bool strictMoney)
        {
            if (body == null) throw Invalid.Argument("body is required", "body", "required");
            return HttpCore.Serialize(body, strictMoney);
        }
    }

    /// <summary>GET /v1/key.</summary>
    public sealed class KeyResource : ResourceBase
    {
        internal KeyResource(HttpCore core) : base(core) { }

        /// <summary>Which account and mode the key is for, its permissions and stores. A good first call.</summary>
        public Task<JsonElement> RetrieveAsync(CancellationToken cancellationToken = default) =>
            Core.RequestAsync(HttpMethod.Get, "/v1/key", cancellationToken: cancellationToken);
    }

    /// <summary>POST /v1/events.</summary>
    public sealed class EventsResource : ResourceBase
    {
        /// <summary>x-limits.maxEventsPerBatch</summary>
        public const int MaxEventsPerBatch = 100;

        /// <summary>x-limits.maxBodyBytes</summary>
        public const int MaxBodyBytes = 65536;

        internal EventsResource(HttpCore core) : base(core) { }

        /// <summary>
        /// Sent in batches of at most 100 events and 64 KiB, in order; the counts are summed. Give each event an
        /// <c>id</c> so a resend is counted once: this call is not retried after a lost answer. If a batch fails,
        /// the earlier batches were already accepted and the error is thrown.
        /// </summary>
        public async Task<EventsResult> SendAsync(IEnumerable<object> events, CancellationToken cancellationToken = default)
        {
            if (events == null) throw Invalid.Argument("events is required", "events", "empty");
            var items = new List<byte[]>();
            foreach (var e in events)
            {
                if (e == null) throw Invalid.Argument("an event must not be null", "events", "invalid");
                items.Add(HttpCore.Serialize(e, strictMoney: false));
            }
            if (items.Count == 0) throw Invalid.Argument("events must not be empty", "events", "empty");
            const int envelope = 13; // {"events":[]}
            var batches = new List<List<byte[]>>();
            var current = new List<byte[]>();
            var size = envelope;
            foreach (var item in items)
            {
                var n = item.Length + 1;
                if (n + envelope > MaxBodyBytes) throw Invalid.Argument("one event is larger than " + MaxBodyBytes + " bytes", "events", "too_large");
                if (current.Count > 0 && (current.Count >= MaxEventsPerBatch || size + n > MaxBodyBytes))
                {
                    batches.Add(current);
                    current = new List<byte[]>();
                    size = envelope;
                }
                current.Add(item);
                size += n;
            }
            batches.Add(current);

            var total = new EventsResult();
            foreach (var batch in batches)
            {
                using var ms = new MemoryStream();
                var head = Encoding.UTF8.GetBytes("{\"events\":[");
                ms.Write(head, 0, head.Length);
                for (var i = 0; i < batch.Count; i++)
                {
                    if (i > 0) ms.WriteByte((byte)',');
                    ms.Write(batch[i], 0, batch[i].Length);
                }
                ms.WriteByte((byte)']');
                ms.WriteByte((byte)'}');
                var res = await Core.RequestAsync(HttpMethod.Post, "/v1/events", payload: ms.ToArray(), cancellationToken: cancellationToken).ConfigureAwait(false);
                total.Accepted += Count(res, "accepted");
                total.Duplicates += Count(res, "duplicates");
                AddAll(res, "rejected", total.Rejected);
                AddAll(res, "dropped_properties", total.DroppedProperties);
                total.Batches++;
            }
            return total;
        }

        private static int Count(JsonElement res, string name) =>
            res.ValueKind == JsonValueKind.Object && res.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var n) ? n : 0;

        private static void AddAll(JsonElement res, string name, List<JsonElement> into)
        {
            if (res.ValueKind == JsonValueKind.Object && res.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Array)
                foreach (var x in v.EnumerateArray()) into.Add(x);
        }
    }

    /// <summary>POST /v1/identify.</summary>
    public sealed class VisitorsResource : ResourceBase
    {
        internal VisitorsResource(HttpCore core) : base(core) { }

        /// <summary>Link a visitor's earlier events to the customer (phone, email or your external id).</summary>
        public Task<JsonElement> IdentifyAsync(string anonymousId, string? phone = null, string? email = null, string? externalId = null, CancellationToken cancellationToken = default)
        {
            if (string.IsNullOrEmpty(anonymousId)) throw Invalid.Argument("anonymousId is required", "anonymous_id", "required");
            if (phone == null && email == null && externalId == null)
                throw Invalid.Argument("give at least one of phone, email or externalId", "identifier", "required");
            var body = new Dictionary<string, string> { ["anonymous_id"] = anonymousId };
            if (phone != null) body["phone"] = phone;
            if (email != null) body["email"] = email;
            if (externalId != null) body["external_id"] = externalId;
            return Core.RequestAsync(HttpMethod.Post, "/v1/identify", payload: Body(body, false), cancellationToken: cancellationToken);
        }
    }

    /// <summary>Customer lookups.</summary>
    public sealed class CustomersResource : ResourceBase
    {
        internal CustomersResource(HttpCore core) : base(core) { }

        /// <summary>GET /v1/customers/lookup by exactly one of phone, email or external id.</summary>
        public Task<JsonElement> LookupAsync(string? phone = null, string? email = null, string? externalId = null, CancellationToken cancellationToken = default)
        {
            var given = new List<KeyValuePair<string, string>>();
            if (phone != null) given.Add(new KeyValuePair<string, string>("phone", phone));
            if (email != null) given.Add(new KeyValuePair<string, string>("email", email));
            if (externalId != null) given.Add(new KeyValuePair<string, string>("external_id", externalId));
            if (given.Count != 1) throw Invalid.Argument("give exactly one of phone, email or externalId", "identifier", "exactly_one");
            return Core.RequestAsync(HttpMethod.Get, "/v1/customers/lookup", query: given, cancellationToken: cancellationToken);
        }

        /// <summary>GET /v1/customers/{id}.</summary>
        public Task<JsonElement> RetrieveAsync(string customerId, CancellationToken cancellationToken = default) =>
            Core.RequestAsync(HttpMethod.Get, "/v1/customers/" + Id(customerId, nameof(customerId)), cancellationToken: cancellationToken);

        /// <summary>GET /v1/customers/{id}/points.</summary>
        public Task<JsonElement> PointsAsync(string customerId, CancellationToken cancellationToken = default) =>
            Core.RequestAsync(HttpMethod.Get, "/v1/customers/" + Id(customerId, nameof(customerId)) + "/points", cancellationToken: cancellationToken);
    }

    /// <summary>Bills.</summary>
    public sealed class BillsResource : ResourceBase
    {
        internal BillsResource(HttpCore core) : base(core) { }

        /// <summary>
        /// POST /v1/bills/preview: what a bill would earn and cost, without recording it. Amounts are decimal or
        /// string, never double or float (those are refused before anything is sent).
        /// </summary>
        public Task<JsonElement> PreviewAsync(object body, CancellationToken cancellationToken = default) =>
            Core.RequestAsync(HttpMethod.Post, "/v1/bills/preview", payload: Body(body, true), cancellationToken: cancellationToken);

        /// <summary>
        /// POST /v1/bills. A UUID Idempotency-Key is made when you give none, and reused on every retry. If it
        /// throws, <see cref="LoyaltteException.IdempotencyKey"/> is the key used: pass it to a later attempt.
        /// The same bill number again returns the first receipt with <c>replayed: true</c>.
        /// </summary>
        public Task<JsonElement> CreateAsync(object body, string? idempotencyKey = null, CancellationToken cancellationToken = default)
        {
            var key = HttpCore.CheckIdempotencyKey(idempotencyKey);
            return Core.RequestAsync(HttpMethod.Post, "/v1/bills", payload: Body(body, true), idempotent: true, idempotencyKey: key, cancellationToken: cancellationToken);
        }
    }

    /// <summary>Returns.</summary>
    public sealed class ReturnsResource : ResourceBase
    {
        internal ReturnsResource(HttpCore core) : base(core) { }

        /// <summary>
        /// POST /v1/returns. Same idempotency rules as bills. A return has no natural unique key, so after a thrown
        /// error retry with the SAME key (<see cref="LoyaltteException.IdempotencyKey"/>, or one derived from your
        /// return number), or it may record twice.
        /// </summary>
        public Task<JsonElement> CreateAsync(object body, string? idempotencyKey = null, CancellationToken cancellationToken = default)
        {
            var key = HttpCore.CheckIdempotencyKey(idempotencyKey);
            return Core.RequestAsync(HttpMethod.Post, "/v1/returns", payload: Body(body, true), idempotent: true, idempotencyKey: key, cancellationToken: cancellationToken);
        }
    }
}
