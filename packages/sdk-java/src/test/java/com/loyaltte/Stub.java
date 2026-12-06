package com.loyaltte;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** A scripted local HTTP server: answers queue up in order; every request is recorded. */
final class Stub implements AutoCloseable {
    static final class Req {
        String method;
        String path;
        String query;
        Map<String, String> headers = new LinkedHashMap<>();
        String body;
    }

    static final class Resp {
        final int status;
        final String body;
        final Map<String, String> headers = new LinkedHashMap<>();
        boolean drop; // close the connection without answering

        Resp(int status, String body) {
            this.status = status;
            this.body = body;
        }

        Resp header(String k, String v) {
            headers.put(k, v);
            return this;
        }

        static Resp drop() {
            Resp r = new Resp(0, "");
            r.drop = true;
            return r;
        }
    }

    final HttpServer server;
    final List<Req> requests = Collections.synchronizedList(new ArrayList<>());
    private final Deque<Resp> script = new ArrayDeque<>();
    Resp fallback = new Resp(200, "{}");

    Stub() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", this::handle);
        server.start();
    }

    Stub reply(Resp... r) {
        synchronized (script) {
            for (Resp x : r) script.add(x);
        }
        return this;
    }

    String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private void handle(HttpExchange ex) throws IOException {
        Req r = new Req();
        r.method = ex.getRequestMethod();
        r.path = ex.getRequestURI().getRawPath();
        r.query = ex.getRequestURI().getRawQuery();
        ex.getRequestHeaders().forEach((k, v) -> r.headers.put(k.toLowerCase(), v.get(0)));
        r.body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
        requests.add(r);
        Resp resp;
        synchronized (script) {
            resp = script.isEmpty() ? fallback : script.poll();
        }
        if (resp.drop) {
            ex.close(); // no response bytes
            return;
        }
        byte[] out = resp.body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().add("Content-Type", "application/json");
        resp.headers.forEach((k, v) -> ex.getResponseHeaders().add(k, v));
        ex.sendResponseHeaders(resp.status, out.length == 0 ? -1 : out.length);
        if (out.length > 0) ex.getResponseBody().write(out);
        ex.close();
    }

    @Override
    public void close() {
        server.stop(0);
    }
}
