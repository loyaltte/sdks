// region sign-in
import com.loyaltte.Identity;
import java.security.Principal;
import java.util.regex.Pattern;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class SignInController {
    record SignInRequest(String installId) {}

    private static final Pattern INSTALL_ID = Pattern.compile("[A-Za-z0-9._:-]{8,128}");

    @PostMapping("/loyaltte/sign-in")
    public ResponseEntity<?> signIn(@RequestBody SignInRequest body, Principal user) {
        if (user == null) return ResponseEntity.status(401).build(); // YOUR login: never trust an id sent by the app
        if (body.installId() == null || !INSTALL_ID.matcher(body.installId()).matches())
            return ResponseEntity.badRequest().build();

        var signed = Identity.sign(
            System.getenv("LOYALTTE_IDENTIFY_SECRET"), // lps_…, from Settings › App push
            user.getName(),                            // your customer id
            body.installId());                         // the signature then works for that install only
        return ResponseEntity.ok().header("Cache-Control", "no-store").body(signed.toMap());
    }
}
// endregion
