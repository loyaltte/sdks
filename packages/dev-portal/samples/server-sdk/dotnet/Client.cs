// region client
using Loyaltte;

static class Client
{
    // One client for the whole process. It is thread-safe: register it as a singleton and share it.
    public static readonly LoyaltteClient Loyaltte =
        new LoyaltteClient(Environment.GetEnvironmentVariable("LOYALTTE_SECRET_KEY")!);
}
// endregion
