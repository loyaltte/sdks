import com.loyaltte.Identity;
import com.loyaltte.Webhook;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

// Driven like packages/dev-portal/samples/server/*/_harness.*: one command per stdin line, one answer per line.
//   ./gradlew harness && java -Dfile.encoding=UTF-8 -cp build/classes/java/main:build/harness Harness < cases
public final class Harness {
    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            String[] p = line.split("\t", -1);
            if (p[0].equals("sign")) {
                String customer = new String(Base64.getDecoder().decode(p[2]), StandardCharsets.UTF_8);
                String install = p[4].equals("-") ? null : p[4];
                try {
                    System.out.println(Identity.sign(p[1], customer, install, Long.parseLong(p[3])).getSignature());
                } catch (com.loyaltte.ValidationException e) {
                    System.out.println("REFUSED");
                }
            } else if (p[0].equals("verify")) {
                String header = new String(Base64.getDecoder().decode(p[3]), StandardCharsets.UTF_8);
                System.out.println(Webhook.verify(java.util.Collections.singletonList(p[1]), header,
                        Base64.getDecoder().decode(p[4]), Webhook.DEFAULT_TOLERANCE, Long.parseLong(p[2])));
            }
        }
    }
}
