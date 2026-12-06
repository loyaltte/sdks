// The .NET SDK's end of the server contract (packages/sdk-spec/contract/README.md, "Server SDK harness"):
// one JSON command per line on stdin, one JSON answer per line on stdout. Driven by
//   node packages/sdk-spec/contract/server-run.mjs --harness "dotnet run --project tools/ContractHarness -c Release"
// Not packed into the NuGet package.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading;
using System.Threading.Tasks;

namespace Loyaltte.ContractHarness
{
    public static class Program
    {
        private static LoyaltteClient? _client;
        private static readonly List<long> Waits = new List<long>();
        private static readonly List<Exception> Seen = new List<Exception>();

        public static async Task<int> Main()
        {
            var stdout = new StreamWriter(Console.OpenStandardOutput(), new System.Text.UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            string? line;
            while ((line = Console.In.ReadLine()) != null)
            {
                if (line.Trim().Length == 0) continue;
                var command = JsonNode.Parse(line)!.AsObject();
                JsonObject reply;
                try
                {
                    var result = await Handle(command).ConfigureAwait(false);
                    reply = new JsonObject { ["id"] = command["id"]?.DeepClone(), ["ok"] = true, ["result"] = result };
                }
                catch (Exception e)
                {
                    Seen.Add(e);
                    reply = new JsonObject { ["id"] = command["id"]?.DeepClone(), ["ok"] = false, ["error"] = Describe(e) };
                }
                stdout.WriteLine(reply.ToJsonString());
            }
            return 0;
        }

        private static string TypeName(Exception e) => e switch
        {
            AuthenticationException _ => "AuthenticationError",
            PermissionDeniedException _ => "PermissionError",
            NotFoundException _ => "NotFoundError",
            ConflictException _ => "ConflictError",
            ValidationException _ => "ValidationError",
            RateLimitException _ => "RateLimitError",
            ApiException _ => "ApiError",
            ApiConnectionException _ => "ConnectionError",
            LoyaltteException _ => "LoyaltteError",
            _ => e.GetType().Name,
        };

        private static JsonNode Describe(Exception e)
        {
            var o = new JsonObject { ["type"] = TypeName(e), ["message"] = e.Message };
            if (e is LoyaltteException l)
            {
                o["status"] = l.Status;
                o["code"] = l.Code;
                o["fields"] = l.Fields.Count == 0 ? null : JsonSerializer.SerializeToNode(l.Fields);
                o["request_id"] = l.RequestId;
                o["retry_after"] = l.RetryAfter == null ? null : (JsonNode)JsonValue.Create(l.RetryAfter.Value.TotalSeconds)!;
                o["idempotency_key"] = l.IdempotencyKey;
            }
            return o;
        }

        private static JsonElement Elem(JsonNode? n) => n == null ? default : JsonSerializer.SerializeToElement(n);

        private static string? Str(JsonNode? n) => n == null ? null : n.GetValue<string>();

        private static async Task<JsonNode?> Handle(JsonObject command)
        {
            switch (command["cmd"]!.GetValue<string>())
            {
                case "init":
                {
                    var options = new LoyaltteClientOptions { BaseUrl = command["base_url"]!.GetValue<string>() };
                    if (command["max_retries"] != null) options.MaxRetries = command["max_retries"]!.GetValue<int>();
                    if (command["timeout_ms"] != null) options.Timeout = TimeSpan.FromMilliseconds(command["timeout_ms"]!.GetValue<double>());
                    if (command["fake_sleep"]?.GetValue<bool>() == true)
                        options.SleepAsync = (d, ct) => { lock (Waits) Waits.Add((long)Math.Round(d.TotalMilliseconds)); return Task.CompletedTask; };
                    _client = new LoyaltteClient(command["secret_key"]!.GetValue<string>(), options);
                    return new JsonObject { ["sdk_header"] = "dotnet/" + Loyaltte.Version.Current };
                }
                case "call":
                    return await Call(command).ConfigureAwait(false);
                case "waits":
                {
                    var a = new JsonArray();
                    lock (Waits) foreach (var w in Waits) a.Add(w);
                    return a;
                }
                case "texts":
                {
                    var texts = new JsonArray();
                    if (_client != null)
                    {
                        texts.Add(_client.ToString());
                        texts.Add($"{_client}");
                        texts.Add(JsonSerializer.Serialize(_client, new JsonSerializerOptions { IncludeFields = true, ReferenceHandler = System.Text.Json.Serialization.ReferenceHandler.IgnoreCycles }));
                    }
                    foreach (var e in Seen)
                    {
                        texts.Add(e.ToString());
                        texts.Add(e.Message);
                        texts.Add(e.StackTrace ?? "");
                        texts.Add(Describe(e).ToJsonString());
                        foreach (var k in e.Data.Keys) texts.Add(k + "=" + e.Data[k]);
                        if (e.InnerException != null) texts.Add(e.InnerException.ToString());
                    }
                    return texts;
                }
                default:
                    throw new InvalidOperationException("unknown command " + command["cmd"]);
            }
        }

        private static async Task<JsonNode?> Call(JsonObject command)
        {
            var c = _client ?? throw new InvalidOperationException("init first");
            var input = command["input"]?.AsObject() ?? new JsonObject();
            var body = input["body"];
            var query = input["query"]?.AsObject();
            var path = input["path"]?.AsObject();
            var key = Str(command["idempotency_key"]);
            JsonElement result;
            switch (command["operation"]!.GetValue<string>())
            {
                case "checkKey": result = await c.Key.RetrieveAsync().ConfigureAwait(false); break;
                case "serverTrackEvents":
                {
                    var events = new List<object>();
                    foreach (var e in body!["events"]!.AsArray()) events.Add(Elem(e));
                    var r = await c.Events.SendAsync(events).ConfigureAwait(false);
                    return new JsonObject
                    {
                        ["accepted"] = r.Accepted,
                        ["duplicates"] = r.Duplicates,
                        ["rejected"] = JsonSerializer.SerializeToNode(r.Rejected),
                        ["dropped_properties"] = JsonSerializer.SerializeToNode(r.DroppedProperties),
                    };
                }
                case "serverIdentify":
                    result = await c.Visitors.IdentifyAsync(Str(body!["anonymous_id"])!, Str(body["phone"]), Str(body["email"]), Str(body["external_id"])).ConfigureAwait(false);
                    break;
                case "lookupCustomer":
                    result = await c.Customers.LookupAsync(Str(query?["phone"]), Str(query?["email"]), Str(query?["external_id"])).ConfigureAwait(false);
                    break;
                case "getCustomer": result = await c.Customers.RetrieveAsync(Str(path!["customer_id"])!).ConfigureAwait(false); break;
                case "getCustomerPoints": result = await c.Customers.PointsAsync(Str(path!["customer_id"])!).ConfigureAwait(false); break;
                case "previewBill": result = await c.Bills.PreviewAsync(Elem(body)).ConfigureAwait(false); break;
                case "recordBill": result = await c.Bills.CreateAsync(Elem(body), key).ConfigureAwait(false); break;
                case "recordReturn": result = await c.Returns.CreateAsync(Elem(body), key).ConfigureAwait(false); break;
                default: throw new InvalidOperationException("no such operation " + command["operation"]);
            }
            return JsonNode.Parse(result.GetRawText());
        }
    }
}
