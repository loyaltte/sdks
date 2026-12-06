<?php
// Driven by scripts/check-samples.mjs: one command per stdin line, one answer per line. Not shown on the site.
//   signin<TAB>secret<TAB>customer|-<TAB>installId
//   webhook<TAB>secret<TAB>b64(header)<TAB>b64(body)
//   bill<TAB>mockBase<TAB>secretKey<TAB>orderId
//   lookup<TAB>mockBase<TAB>secretKey<TAB>phone
spl_autoload_register(function ($class) {
    $prefix = 'Loyaltte\\';
    if (strpos($class, $prefix) === 0) {
        $file = __DIR__ . '/../../../../sdk-php/src/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
        if (is_file($file)) {
            require $file;
        }
    }
});
require __DIR__ . '/sign_in.php';
require __DIR__ . '/webhook.php';
require __DIR__ . '/bill.php';
require __DIR__ . '/lookup.php';

use Loyaltte\Loyaltte;

while (($line = fgets(STDIN)) !== false) {
    $p = explode("\t", rtrim($line, "\n"));
    if ($p[0] === 'signin') {
        putenv('LOYALTTE_IDENTIFY_SECRET=' . $p[1]);
        [$status, $signed] = loyaltteSignIn($p[2] === '-' ? null : $p[2], json_encode(['installId' => $p[3]]));
        echo $status === 200 ? "200 {$signed['timestamp']} {$signed['signature']}" : $status, "\n";
    } elseif ($p[0] === 'webhook') {
        putenv('LOYALTTE_WEBHOOK_SECRET=' . $p[1]);
        echo loyaltteWebhook((string) base64_decode($p[2]), (string) base64_decode($p[3])), "\n";
    } else {
        $client = new Loyaltte($p[2], ['base_url' => $p[1]]);
        if ($p[0] === 'bill') {
            $order = ['id' => $p[3], 'number' => 'BLR-' . $p[3], 'total' => '4200.00', 'phone' => '9876500001'];
            $first = recordBill($client, $order);
            $second = recordBill($client, $order);
            echo ($first['replayed'] ? 'true' : 'false') . ',' . ($second['replayed'] ? 'true' : 'false'), "\n";
        } else {
            $r = pointsFor($client, $p[3]);
            echo $r === null ? 'none' : $r['balance'], "\n";
        }
    }
}
