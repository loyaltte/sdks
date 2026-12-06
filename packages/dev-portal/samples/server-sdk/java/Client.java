// region client
import com.loyaltte.Loyaltte;

class Client {
    // One client for the whole process. It is thread-safe: share it.
    static final Loyaltte LOYALTTE = new Loyaltte(System.getenv("LOYALTTE_SECRET_KEY"));
}
// endregion
