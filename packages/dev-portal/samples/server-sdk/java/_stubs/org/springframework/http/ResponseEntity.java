package org.springframework.http;

import java.util.LinkedHashMap;
import java.util.Map;

public final class ResponseEntity<T> {
    public final int status;
    public final T body;
    public final Map<String, String> headers;

    private ResponseEntity(int status, T body, Map<String, String> headers) {
        this.status = status;
        this.body = body;
        this.headers = headers;
    }

    public static Builder status(int status) { return new Builder(status); }
    public static Builder ok() { return new Builder(200); }
    public static Builder badRequest() { return new Builder(400); }

    public static final class Builder {
        private final int status;
        private final Map<String, String> headers = new LinkedHashMap<>();

        private Builder(int status) { this.status = status; }

        public Builder header(String name, String value) { headers.put(name, value); return this; }
        public <T> ResponseEntity<T> build() { return new ResponseEntity<>(status, null, headers); }
        public <T> ResponseEntity<T> body(T body) { return new ResponseEntity<>(status, body, headers); }
    }
}
