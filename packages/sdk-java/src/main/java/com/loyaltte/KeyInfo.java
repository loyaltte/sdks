package com.loyaltte;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** The answer of {@code key().retrieve()}: which account and mode the key is for. */
public final class KeyInfo {
    private final String keyId;
    private final String mode;
    private final List<String> scopes;
    private final String accountId;
    private final String accountName;
    private final List<String> stores;
    private final Map<String, Object> raw;

    @SuppressWarnings("unchecked")
    KeyInfo(Map<String, Object> m) {
        this.raw = m;
        this.keyId = str(m.get("key_id"));
        this.mode = str(m.get("mode"));
        this.scopes = strings(m.get("scopes"));
        this.stores = strings(m.get("stores"));
        Object account = m.get("account");
        this.accountId = account instanceof Map ? str(((Map<String, Object>) account).get("id")) : null;
        this.accountName = account instanceof Map ? str(((Map<String, Object>) account).get("name")) : null;
    }

    static String str(Object o) {
        return o instanceof String ? (String) o : null;
    }

    static List<String> strings(Object o) {
        List<String> out = new ArrayList<>();
        if (o instanceof List) for (Object x : (List<?>) o) if (x instanceof String) out.add((String) x);
        return Collections.unmodifiableList(out);
    }

    public String getKeyId() {
        return keyId;
    }

    /** {@code "live"} or {@code "test"}. */
    public String getMode() {
        return mode;
    }

    public boolean isLive() {
        return "live".equals(mode);
    }

    public List<String> getScopes() {
        return scopes;
    }

    public String getAccountId() {
        return accountId;
    }

    public String getAccountName() {
        return accountName;
    }

    public List<String> getStores() {
        return stores;
    }

    /** The decoded response as is. */
    public Map<String, Object> toMap() {
        return raw;
    }
}
