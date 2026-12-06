// Driven like packages/dev-portal/samples/server/*/_harness.*: one command per stdin line, one answer per line.
//   sign<TAB>secret<TAB>b64(customer)<TAB>timestamp<TAB>install_id|-
//   verify<TAB>secret<TAB>now<TAB>b64(header)<TAB>b64(body)
// Run: dotnet run --project tools/Harness < cases.txt   (not packed into the NuGet package)
using System;
using System.IO;
using System.Text;

namespace Loyaltte.Harness
{
    public static class Program
    {
        public static int Main()
        {
            Run(Console.In, Console.Out);
            return 0;
        }

        public static void Run(TextReader input, TextWriter output)
        {
            string? line;
            while ((line = input.ReadLine()) != null)
            {
                var parts = line.TrimEnd('\r').Split('\t');
                if (parts[0] == "sign" && parts.Length == 5)
                {
                    var customer = Encoding.UTF8.GetString(Convert.FromBase64String(parts[2]));
                    var install = parts[4] == "-" ? null : parts[4];
                    try
                    {
                        output.WriteLine(Identity.Sign(parts[1], customer, install, long.Parse(parts[3])).Signature);
                    }
                    catch (ValidationException)
                    {
                        output.WriteLine("REFUSED");
                    }
                }
                else if (parts[0] == "verify" && parts.Length == 5)
                {
                    var header = Encoding.UTF8.GetString(Convert.FromBase64String(parts[3]));
                    var ok = Webhook.Verify(parts[1], header, Convert.FromBase64String(parts[4]), now: long.Parse(parts[2]));
                    output.WriteLine(ok ? "true" : "false");
                }
            }
            output.Flush();
        }
    }
}
