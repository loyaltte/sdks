package com.loyaltte;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class JsonTest {
    @Test
    @SuppressWarnings("unchecked")
    void parsesEverything() {
        Map<String, Object> m = (Map<String, Object>) Json.parse(
                " {\"a\":1,\"b\":[true,false,null,\"x\\n\\u00e5\\ud83d\\ude00\"],\"c\":{\"d\":-2.50},\"e\":1e2,\"f\":123456789012345678901} ");
        assertEquals(1L, m.get("a"));
        List<Object> b = (List<Object>) m.get("b");
        assertEquals(Boolean.TRUE, b.get(0));
        assertNull(b.get(2));
        assertEquals("x\n\u00e5\ud83d\ude00", b.get(3));
        assertEquals(new BigDecimal("-2.50"), ((Map<String, Object>) m.get("c")).get("d"));
        assertEquals(new BigDecimal("1e2"), m.get("e"));
        assertEquals(new BigInteger("123456789012345678901"), m.get("f"));
    }

    @Test
    void rejectsBadJson() {
        for (String s : new String[] {"", "{", "[1,]", "{\"a\":}", "{'a':1}", "01", "1.", "-", "\"a\nb\"", "\"\\x\"", "\"\\u12G4\"",
                "[1] x", "nul", "{\"a\":1,}", "\"abc", "+1", ".5", "{\"a\" 1}", "[1 2]"}) {
            assertThrows(Json.ParseException.class, () -> Json.parse(s), s);
        }
        assertThrows(Json.ParseException.class, () -> Json.parse("[".repeat(Json.MAX_DEPTH + 5)));
    }

    @Test
    void writes() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("s", "a\"b\\c\n\u0001\u00e5");
        m.put("n", 5);
        m.put("d", new BigDecimal("1E+3"));
        m.put("l", Arrays.asList(1, null, true, "x"));
        m.put("z", new Object[] {2L});
        assertEquals("{\"s\":\"a\\\"b\\\\c\\n\\u0001\u00e5\",\"n\":5,\"d\":1000,\"l\":[1,null,true,\"x\"],\"z\":[2]}", Json.write(m));
        assertEquals("\"\\ud800\"", Json.write("\ud800"));
        assertEquals("\"\ud83d\ude00\"", Json.write("\ud83d\ude00"));
        assertThrows(IllegalArgumentException.class, () -> Json.write(Double.NaN));
        assertThrows(IllegalArgumentException.class, () -> Json.write(new Object()));
    }

    @Test
    void roundTrip() {
        String text = "{\"a\":[1,2,{\"b\":\"\u65e5\u672c\"}],\"c\":null}";
        assertEquals(text, Json.write(Json.parse(text)));
    }
}
