import com.loyaltte.Loyaltte;
import com.loyaltte.LookupParams;
import com.loyaltte.PointsBalance;
import java.util.Map;

class Lookup {
// region lookup
    static PointsBalance pointsFor(Loyaltte client, String phone) {
        Map<String, Object> found = client.customers().lookup(LookupParams.phone(phone));
        if (!Boolean.TRUE.equals(found.get("found"))) return null;

        @SuppressWarnings("unchecked")
        Map<String, Object> customer = (Map<String, Object>) found.get("customer");
        return client.customers().points((String) customer.get("id"));
    }
// endregion
}
