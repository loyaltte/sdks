package org.springframework.web.bind.annotation;

import java.lang.annotation.*;

// Stand-in for Spring so the samples compile without it.
@Retention(RetentionPolicy.RUNTIME)
public @interface PostMapping {
    String[] value() default {};
}
