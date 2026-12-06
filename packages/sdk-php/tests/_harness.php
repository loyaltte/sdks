<?php
// Same stdin protocol as packages/dev-portal/samples/server/php/_harness.php (driven by scripts/check-samples.mjs):
// one command per line, one answer per line.
//   sign   <secret> <base64 customer id> <timestamp> <install id | ->
//   verify <secret> <now> <base64 header> <base64 raw body>
require __DIR__ . '/../vendor/autoload.php';

use Loyaltte\Identity;
use Loyaltte\Webhook;

while (($line = fgets(STDIN)) !== false) {
    $p = explode("\t", rtrim($line, "\n"));
    if ($p[0] === 'sign') {
        echo Identity::sign($p[1], (string) base64_decode($p[2]), $p[4] === '-' ? null : $p[4], (int) $p[3])['signature'], "\n";
    } elseif ($p[0] === 'verify') {
        echo Webhook::verify($p[1], (string) base64_decode($p[3]), (string) base64_decode($p[4]), 300, (int) $p[2]) ? 'true' : 'false', "\n";
    }
}
