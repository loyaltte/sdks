package com.loyaltte;

/** Exactly one way to find a customer: phone, email or your own external id. */
public final class LookupParams {
    private final String name;
    private final String value;

    private LookupParams(String name, String value) {
        if (value == null || value.trim().isEmpty()) throw ValidationException.invalid(name + " must be a non-empty string", name, "required");
        this.name = name;
        this.value = value;
    }

    public static LookupParams phone(String phone) {
        return new LookupParams("phone", phone);
    }

    public static LookupParams email(String email) {
        return new LookupParams("email", email);
    }

    public static LookupParams externalId(String externalId) {
        return new LookupParams("external_id", externalId);
    }

    String name() {
        return name;
    }

    String value() {
        return value;
    }
}
