<?php
// Same stdin protocol as packages/dev-portal/samples/server/php/_harness.php (driven by scripts/check-samples.mjs):
// one command per line, one answer per line.
//   sign   <secret> <base64 customer id> <timestamp> <install id | ->  ->  the hex signature, or REFUSED
//   verify <secret> <now> <base64 header> <base64 raw body>
require __DIR__ . '/../vendor/autoload.php';

use Loyaltte\Identity;
use Loyaltte\ValidationError;
use Loyaltte\Webhook;

while (($line = fgets(STDIN)) !== false) {
    $p = explode("\t", rtrim($line, "\n"));
    if ($p[0] === 'sign') {
        try {
            echo Identity::sign($p[1], (string) base64_decode($p[2]), $p[4] === '-' ? null : $p[4], (int) $p[3])['signature'], "\n";
        } catch (ValidationError $e) {
            echo "REFUSED\n";
        }
    } elseif ($p[0] === 'verify') {
        echo Webhook::verify($p[1], (string) base64_decode($p[3]), (string) base64_decode($p[4]), 300, (int) $p[2]) ? 'true' : 'false', "\n";
    }
}
