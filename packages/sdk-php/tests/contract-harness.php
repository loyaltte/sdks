<?php
// The PHP SDK's end of the server contract (packages/sdk-spec/contract/README.md, "Server SDK harness"):
// one JSON command per line on stdin, one JSON answer per line on stdout. Driven by
//   node packages/sdk-spec/contract/server-run.mjs --harness "php packages/sdk-php/tests/contract-harness.php"
declare(strict_types=1);

$autoload = __DIR__ . '/../vendor/autoload.php';
if (is_file($autoload)) {
    require $autoload;
} else {
    spl_autoload_register(static function (string $class): void {
        if (strpos($class, 'Loyaltte\\') === 0) {
            $file = __DIR__ . '/../src/' . str_replace('\\', '/', substr($class, 9)) . '.php';
            if (is_file($file)) {
                require $file;
            }
        }
    });
}

use Loyaltte\Loyaltte;
use Loyaltte\LoyaltteError;
use Loyaltte\Version;

error_reporting(E_ALL);
ini_set('display_errors', 'stderr');

/** @var Loyaltte|null $client */
$client = null;
/** @var array<int, float|int> $waits */
$waits = [];
/** @var array<int, \Throwable> $seen */
$seen = [];

$describe = static function (\Throwable $e): array {
    if ($e instanceof LoyaltteError) {
        return [
            'type' => (new \ReflectionClass($e))->getShortName(),
            'status' => $e->status,
            'code' => $e->errorCode,
            'message' => $e->getMessage(),
            'fields' => $e->fields === [] ? null : $e->fields,
            'request_id' => $e->requestId,
            'retry_after' => $e->retryAfter,
            'idempotency_key' => $e->idempotencyKey,
        ];
    }
    return ['type' => get_class($e), 'message' => $e->getMessage()];
};

$handle = static function (array $c) use (&$client, &$waits): mixed {
    switch ($c['cmd']) {
        case 'init':
            $options = ['base_url' => $c['base_url']];
            if (isset($c['max_retries'])) {
                $options['max_retries'] = $c['max_retries'];
            }
            if (isset($c['timeout_ms'])) {
                $options['timeout'] = $c['timeout_ms'] / 1000;
            }
            if (!empty($c['fake_sleep'])) {
                $options['sleep'] = static function (float $seconds) use (&$waits): void {
                    $waits[] = (int) round($seconds * 1000);
                };
            }
            $client = new Loyaltte($c['secret_key'], $options);
            return ['sdk_header' => 'php/' . Version::VERSION];
        case 'call':
            if ($client === null) {
                throw new \RuntimeException('init first');
            }
            $in = $c['input'] ?? [];
            $body = $in['body'] ?? [];
            $key = $c['idempotency_key'] ?? null;
            switch ($c['operation']) {
                case 'checkKey':
                    return $client->key->retrieve();
                case 'serverTrackEvents':
                    return $client->events->send($body['events'] ?? []);
                case 'serverIdentify':
                    return $client->visitors->identify($body);
                case 'lookupCustomer':
                    return $client->customers->lookup($in['query'] ?? []);
                case 'getCustomer':
                    return $client->customers->retrieve($in['path']['customer_id']);
                case 'getCustomerPoints':
                    return $client->customers->points($in['path']['customer_id']);
                case 'previewBill':
                    return $client->bills->preview($body);
                case 'recordBill':
                    return $client->bills->create($body, $key);
                case 'recordReturn':
                    return $client->returns->create($body, $key);
            }
            throw new \RuntimeException('no such operation ' . $c['operation']);
        case 'waits':
            return $waits;
        case 'texts':
            $texts = [];
            if ($client !== null) {
                $texts[] = print_r($client, true);
                ob_start();
                var_dump($client);
                $texts[] = (string) ob_get_clean();
                try {
                    $texts[] = var_export($client, true); // throws on the resources' back-reference since PHP 8.5
                } catch (\Throwable $e) {
                    $texts[] = $e->getMessage();
                }
                $texts[] = (string) json_encode($client);
                foreach (['key', 'events', 'visitors', 'customers', 'bills', 'returns'] as $r) {
                    $texts[] = print_r($client->$r, true);
                }
                try {
                    $texts[] = serialize($client);
                } catch (\Throwable $e) {
                    $texts[] = $e->getMessage();
                }
            }
            global $seen;
            foreach ($seen as $e) {
                $texts[] = (string) $e;
                $texts[] = $e->getTraceAsString();
                $texts[] = print_r($e, true);
                $texts[] = (string) json_encode($e);
                $texts[] = $e->getMessage();
            }
            return $texts;
    }
    throw new \RuntimeException('unknown command ' . $c['cmd']);
};

while (($line = fgets(STDIN)) !== false) {
    if (trim($line) === '') {
        continue;
    }
    $c = json_decode($line, true, 512, JSON_BIGINT_AS_STRING);
    try {
        $reply = ['id' => $c['id'], 'ok' => true, 'result' => $handle($c)];
    } catch (\Throwable $e) {
        $seen[] = $e;
        $reply = ['id' => $c['id'], 'ok' => false, 'error' => $describe($e)];
    }
    $out = json_encode($reply, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION | JSON_PARTIAL_OUTPUT_ON_ERROR);
    fwrite(STDOUT, $out . "\n");
}
