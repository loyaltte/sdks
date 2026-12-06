<?php
// Driven by scripts/check-samples.mjs: one command per stdin line, one answer per line. Not shown on the site.
require __DIR__ . '/sign.php';
require __DIR__ . '/verify.php';

while (($line = fgets(STDIN)) !== false) {
    $p = explode("\t", rtrim($line, "\n"));
    if ($p[0] === 'sign') {
        try {
            echo signLoyaltteIdentity($p[1], base64_decode($p[2]), $p[4] === '-' ? null : $p[4], (int) $p[3])['signature'], "\n";
        } catch (InvalidArgumentException $e) {
            echo "REFUSED\n";
        }
    } elseif ($p[0] === 'verify') {
        echo verifyLoyaltteSignature($p[1], base64_decode($p[3]), base64_decode($p[4]), (int) $p[2]) ? "true" : "false", "\n";
    }
}
