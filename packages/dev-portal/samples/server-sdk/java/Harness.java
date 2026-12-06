import com.loyaltte.Loyaltte;
import com.loyaltte.PointsBalance;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.Map;
import org.springframework.http.ResponseEntity;

// Driven by scripts/check-samples.mjs: one command per stdin line, one answer per line. Not shown on the site.
//   signin<TAB>secret<TAB>customer|-<TAB>installId     (the secret reaches the sample through LOYALTTE_IDENTIFY_SECRET)
//   webhook<TAB>secret<TAB>b64(header)<TAB>b64(body)   (and LOYALTTE_WEBHOOK_SECRET)
//   bill<TAB>mockBase<TAB>secretKey<TAB>orderId
//   lookup<TAB>mockBase<TAB>secretKey<TAB>phone
public final class Harness {
    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            String[] p = line.split("\t", -1);
            switch (p[0]) {
                case "signin" -> {
                    // the secret comes from the environment, as in production: the checker sets it for this process
                    ResponseEntity<?> r = new SignInController().signIn(
                        new SignInController.SignInRequest(p[3]), p[2].equals("-") ? null : () -> p[2]);
                    if (r.status == 200) {
                        @SuppressWarnings("unchecked")
                        Map<String, Object> m = (Map<String, Object>) r.body;
                        System.out.println("200 " + m.get("timestamp") + " " + m.get("signature") + " " + r.headers.get("Cache-Control"));
                    } else System.out.println(r.status);
                }
                case "webhook" -> System.out.println(new WebhookController().hook(
                    Base64.getDecoder().decode(p[3]), new String(Base64.getDecoder().decode(p[2]), StandardCharsets.UTF_8)).status);
                case "bill" -> {
                    Loyaltte c = Loyaltte.builder(p[2]).baseUrl(p[1]).build();
                    Map<String, Object> a = BillService.recordBill(c, p[3], "BLR-" + p[3], new BigDecimal("4200.00"), "9876500001");
                    Map<String, Object> b = BillService.recordBill(c, p[3], "BLR-" + p[3], new BigDecimal("4200.00"), "9876500001");
                    System.out.println(a.get("replayed") + "," + b.get("replayed"));
                }
                case "lookup" -> {
                    Loyaltte c = Loyaltte.builder(p[2]).baseUrl(p[1]).build();
                    PointsBalance pts = Lookup.pointsFor(c, p[3]);
                    System.out.println(pts == null ? "none" : String.valueOf(pts.getBalance()));
                }
                default -> { }
            }
        }
    }
}
