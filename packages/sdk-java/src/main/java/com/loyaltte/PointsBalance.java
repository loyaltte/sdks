package com.loyaltte;

import java.util.Map;

/** The answer of {@code customers().points(id)}. */
public final class PointsBalance {
    private final String customerId;
    private final long balance;
    private final long lifetimeEarned;
    private final long lifetimeRedeemed;
    private final long expiringSoon;
    private final Map<String, Object> raw;

    PointsBalance(Map<String, Object> m) {
        this.raw = m;
        this.customerId = KeyInfo.str(m.get("customer_id"));
        this.balance = num(m.get("balance"));
        this.lifetimeEarned = num(m.get("lifetime_earned"));
        this.lifetimeRedeemed = num(m.get("lifetime_redeemed"));
        this.expiringSoon = num(m.get("expiring_soon"));
    }

    private static long num(Object o) {
        return o instanceof Number ? ((Number) o).longValue() : 0L;
    }

    public String getCustomerId() {
        return customerId;
    }

    public long getBalance() {
        return balance;
    }

    public long getLifetimeEarned() {
        return lifetimeEarned;
    }

    public long getLifetimeRedeemed() {
        return lifetimeRedeemed;
    }

    /** Points expiring in the next 30 days. */
    public long getExpiringSoon() {
        return expiringSoon;
    }

    public Map<String, Object> toMap() {
        return raw;
    }
}
