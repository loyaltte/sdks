using System;

namespace Loyaltte
{
    /// <summary>The Loyaltte server client. Keep the secret key on your server, in an environment variable or a secret store.</summary>
    public sealed class LoyaltteClient : IDisposable
    {
        private readonly HttpCore _core;

        /// <summary>Creates a client. Refuses a publishable key (lak_) and an identify secret (lps_).</summary>
        public LoyaltteClient(string secretKey, LoyaltteClientOptions? options = null)
        {
            _core = new HttpCore(secretKey, options ?? new LoyaltteClientOptions());
            Key = new KeyResource(_core);
            Events = new EventsResource(_core);
            Visitors = new VisitorsResource(_core);
            Customers = new CustomersResource(_core);
            Bills = new BillsResource(_core);
            Returns = new ReturnsResource(_core);
        }

        /// <summary>GET /v1/key.</summary>
        public KeyResource Key { get; }

        /// <summary>POST /v1/events.</summary>
        public EventsResource Events { get; }

        /// <summary>POST /v1/identify.</summary>
        public VisitorsResource Visitors { get; }

        /// <summary>Customer lookups.</summary>
        public CustomersResource Customers { get; }

        /// <summary>Bills.</summary>
        public BillsResource Bills { get; }

        /// <summary>Returns.</summary>
        public ReturnsResource Returns { get; }

        /// <summary>Releases the HttpClient the SDK built (an injected HttpClient is left alone).</summary>
        public void Dispose() => _core.Dispose();

        /// <summary>Never shows the key.</summary>
        public override string ToString() => "LoyaltteClient(BaseUrl=" + _core.BaseUrl + ", SecretKey=[redacted])";
    }
}
