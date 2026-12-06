using System;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;

namespace Loyaltte
{
    /// <summary>Options for <see cref="LoyaltteClient"/>. Every one is optional.</summary>
    public sealed class LoyaltteClientOptions
    {
        /// <summary>The API address. https only (plain http only for localhost). Never take it from user input: the key is sent there.</summary>
        public string BaseUrl { get; set; } = "https://api.loyaltte.com";

        /// <summary>Per attempt, default 30 seconds.</summary>
        public TimeSpan Timeout { get; set; } = TimeSpan.FromSeconds(30);

        /// <summary>How many times a failed call is repeated, default 7 (the contract's 8 attempts). 0 turns retries off.</summary>
        public int MaxRetries { get; set; } = 7;

        /// <summary>
        /// Your own HttpClient (e.g. from IHttpClientFactory). The SDK never sets its headers, BaseAddress or
        /// Timeout and does not dispose it. Make sure its handler does not follow redirects, so the key is never
        /// sent to another host.
        /// </summary>
        public HttpClient? HttpClient { get; set; }

        /// <summary>Or just a handler (e.g. a stub in tests). The client then owns the HttpClient it builds.</summary>
        public HttpMessageHandler? HttpMessageHandler { get; set; }

        /// <summary>Replaces Task.Delay between attempts, so tests run instantly.</summary>
        public Func<TimeSpan, CancellationToken, Task>? SleepAsync { get; set; }

        /// <summary>Replaces the jitter source (0 up to 1), for tests.</summary>
        public Func<double>? Random { get; set; }
    }
}
