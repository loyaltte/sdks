// region webhook
import com.loyaltte.Webhook;
import com.loyaltte.WebhookSignatureException;
import java.util.Map;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class WebhookController {
    @PostMapping("/loyaltte/webhook")
    public ResponseEntity<?> hook(@RequestBody byte[] raw, // the raw bytes, NOT a parsed object
                                  @RequestHeader("Loyaltte-Signature") String signature) {
        try {
            Map<String, Object> event = Webhook.constructEvent(
                System.getenv("LOYALTTE_WEBHOOK_SECRET"), // whsec_…
                signature,
                raw);
            // event.get("id") is unique: ignore one you have handled. Answer 2xx quickly.
            // handle event.get("type") and event.get("data") here
            return ResponseEntity.ok().build();
        } catch (WebhookSignatureException e) {
            return ResponseEntity.badRequest().build();
        }
    }
}
// endregion
