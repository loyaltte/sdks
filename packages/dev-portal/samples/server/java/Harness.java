import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Base64;

// Driven by scripts/check-samples.mjs: one command per stdin line, one answer per line. Not shown on the site.
public final class Harness {
    public static void main(String[] args) throws Exception {
        BufferedReader in = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        for (String line; (line = in.readLine()) != null; ) {
            String[] p = line.split("\t", -1);
            if (p[0].equals("sign")) {
                String customer = new String(Base64.getDecoder().decode(p[2]), StandardCharsets.UTF_8);
                try {
                    System.out.println(LoyaltteSign.signIdentity(p[1], customer, p[4].equals("-") ? null : p[4], Long.parseLong(p[3])).signature());
                } catch (IllegalArgumentException e) {
                    System.out.println("REFUSED");
                }
            } else if (p[0].equals("verify")) {
                String header = new String(Base64.getDecoder().decode(p[3]), StandardCharsets.UTF_8);
                System.out.println(LoyaltteVerify.verify(p[1], header, Base64.getDecoder().decode(p[4]), Long.parseLong(p[2])));
            }
        }
    }
}
