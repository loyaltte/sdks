// region sign
import java.nio.charset.StandardCharsets;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.util.HexFormat;

public final class LoyaltteSign {
    public record Signed(String customerId, long timestamp, String signature) {}

    /**
     * Hex HMAC-SHA256, keyed with your identify secret, of "customerId:timestamp:installId".
     * Pass installId = null for the older plain form "customerId:timestamp".
     */
    public static Signed signIdentity(String identifySecret, String customerId, String installId, long timestamp) throws Exception {
        if (installId != null && installId.contains(":")) {
            throw new IllegalArgumentException("installId must not contain ':' (it separates the signed parts)");
        }
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(identifySecret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        String text = installId == null ? customerId + ":" + timestamp : customerId + ":" + timestamp + ":" + installId;
        byte[] message = text.getBytes(StandardCharsets.UTF_8);
        return new Signed(customerId, timestamp, HexFormat.of().formatHex(mac.doFinal(message)));
    }
}
// endregion
