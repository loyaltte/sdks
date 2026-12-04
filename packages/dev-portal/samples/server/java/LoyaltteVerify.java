// region verify
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

public final class LoyaltteVerify {
    /** header is Loyaltte-Signature ("t=<unix time>,v1=<hex>[,v1=<hex>]"); rawBody is the body exactly as received. */
    public static boolean verify(String secret, String header, byte[] rawBody, long nowSeconds) throws Exception {
        Long t = null;
        List<String> candidates = new ArrayList<>();
        for (String piece : header.split(",")) {
            String[] kv = piece.trim().split("=", 2);
            if (kv.length != 2) continue;
            if (kv[0].equals("t") && kv[1].matches("\\d{1,12}")) t = Long.parseLong(kv[1]);
            if (kv[0].equals("v1")) candidates.add(kv[1]);
        }
        if (t == null || Math.abs(nowSeconds - t) > 300) return false; // missing, or older than five minutes: a replay

        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        ByteArrayOutputStream signed = new ByteArrayOutputStream();
        signed.write((t + ".").getBytes(StandardCharsets.UTF_8));
        signed.write(rawBody);
        byte[] expected = mac.doFinal(signed.toByteArray());

        for (String hex : candidates) { // either, during a rotation
            try {
                if (MessageDigest.isEqual(expected, HexFormat.of().parseHex(hex))) return true;
            } catch (IllegalArgumentException notHex) { /* ignore a malformed candidate */ }
        }
        return false;
    }
}
// endregion
