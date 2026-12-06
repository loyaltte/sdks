<?php

declare(strict_types=1);

namespace Loyaltte;

use Loyaltte\Http\CurlTransport;
use Loyaltte\Http\TransportException;
use Loyaltte\Http\TransportInterface;
use Loyaltte\Resource\Bills;
use Loyaltte\Resource\Customers;
use Loyaltte\Resource\Events;
use Loyaltte\Resource\Key;
use Loyaltte\Resource\Returns;
use Loyaltte\Resource\Visitors;

/**
 * The Loyaltte server client. Keep the secret key on your server, never in a page or an app.
 *
 *     $client = new \Loyaltte\Loyaltte(getenv('LOYALTTE_SECRET_KEY'));
 *     $client->customers->lookup(['phone' => '9876543210']);
 */
final class Loyaltte
{
    public const DEFAULT_BASE_URL = 'https://api.loyaltte.com';

    // x-retry in packages/sdk-spec/openapi.yaml
    private const RETRY_BASE_MS = 1000;
    private const RETRY_MAX_MS = 60000;
    private const RETRY_MULTIPLIER = 2;
    private const RETRY_MAX_ATTEMPTS = 8;
    private const RETRY_STATUSES = [408, 425, 429, 500, 502, 503, 504];

    /** x-limits.maxEventsPerBatch / maxBodyBytes */
    public const MAX_EVENTS_PER_BATCH = 100;
    public const MAX_BODY_BYTES = 65536;

    /** @var Key */
    public $key;
    /** @var Events */
    public $events;
    /** @var Visitors */
    public $visitors;
    /** @var Customers */
    public $customers;
    /** @var Bills */
    public $bills;
    /** @var Returns */
    public $returns;

    /** @var string */
    private $secretKey;
    /** @var string */
    private $baseUrl;
    /** @var float */
    private $timeout;
    /** @var int */
    private $maxRetries;
    /** @var TransportInterface */
    private $transport;
    /** @var callable(float): void */
    private $sleep;

    /**
     * @param array{base_url?: string, timeout?: float|int, max_retries?: int, transport?: TransportInterface, sleep?: callable(float): void} $options
     *        `sleep` receives seconds; inject it to run retries instantly in tests.
     */
    public function __construct(
        #[\SensitiveParameter]
        string $secretKey,
        array $options = []
    ) {
        $unknown = array_diff(array_keys($options), ['base_url', 'timeout', 'max_retries', 'transport', 'sleep']);
        if ($unknown !== []) {
            throw new ValidationError('Unknown option: ' . implode(', ', $unknown) . '.');
        }
        if ($secretKey === '') {
            throw new ValidationError('A secret key is required.');
        }
        if (strpos($secretKey, 'lak_') === 0) {
            throw new ValidationError('This is a publishable key (lak_...), which is for apps and web pages. The server SDK needs a secret key (lyt_live_... or lyt_test_...).');
        }
        if (strpos($secretKey, 'lps_') === 0) {
            throw new ValidationError('This is an identify secret (lps_...). Use it only with Identity::sign(); the server SDK needs a secret API key (lyt_live_... or lyt_test_...).');
        }
        if (preg_match('/^[\x21-\x7e]+$/', $secretKey) !== 1) {
            throw new ValidationError('The secret key has spaces, line breaks or other characters a key never contains. Check the environment variable.');
        }
        $this->secretKey = $secretKey;

        $baseUrl = rtrim((string) ($options['base_url'] ?? self::DEFAULT_BASE_URL), '/');
        $parts = parse_url($baseUrl);
        $scheme = is_array($parts) ? ($parts['scheme'] ?? '') : '';
        $host = is_array($parts) ? ($parts['host'] ?? '') : '';
        $local = in_array($host, ['localhost', '127.0.0.1', '[::1]', '::1'], true);
        if ($host === '' || !($scheme === 'https' || ($scheme === 'http' && $local))) {
            throw new ValidationError('base_url must be an https URL (http is allowed only for localhost).');
        }
        $this->baseUrl = $baseUrl;
        $this->timeout = (float) ($options['timeout'] ?? 30);
        if ($this->timeout <= 0) {
            throw new ValidationError('timeout must be positive.');
        }
        $this->maxRetries = (int) ($options['max_retries'] ?? (self::RETRY_MAX_ATTEMPTS - 1));
        if ($this->maxRetries < 0) {
            throw new ValidationError('max_retries cannot be negative.');
        }
        $this->transport = $options['transport'] ?? new CurlTransport();
        $this->sleep = $options['sleep'] ?? static function (float $seconds): void {
            usleep((int) round($seconds * 1000000));
        };

        $this->key = new Key($this);
        $this->events = new Events($this);
        $this->visitors = new Visitors($this);
        $this->customers = new Customers($this);
        $this->bills = new Bills($this);
        $this->returns = new Returns($this);
    }

    /** @return array<string, mixed> */
    public function __debugInfo(): array
    {
        return ['secretKey' => '[redacted]', 'baseUrl' => $this->baseUrl];
    }

    /** @return array<string, mixed> */
    public function __serialize(): array
    {
        throw new \LogicException('The Loyaltte client holds a secret key and cannot be serialised.');
    }

    /**
     * One API call, with retries. Used by the resources.
     *
     * @param array<string, scalar|null> $query
     * @param array<string, mixed>|null $body
     * @param string|null $idempotencyKey set for operations that are x-idempotent: the same key is sent on every attempt
     * @return array<string|int, mixed>
     * @internal
     */
    public function request(string $method, string $path, array $query = [], ?array $body = null, ?string $idempotencyKey = null): array
    {
        $url = $this->baseUrl . $path;
        $query = array_filter($query, static function ($v): bool {
            return $v !== null;
        });
        if ($query !== []) {
            $url .= '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986);
        }
        $headers = [
            'Authorization: Bearer ' . $this->secretKey,
            'Accept: application/json',
            'User-Agent: loyaltte-php/' . Version::VERSION,
            'X-Loyaltte-SDK: php/' . Version::VERSION,
        ];
        $payload = null;
        if ($body !== null) {
            $json = json_encode($body === [] ? new \stdClass() : $body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_PRESERVE_ZERO_FRACTION);
            if ($json === false) {
                throw new ValidationError('The request body could not be encoded as JSON: ' . json_last_error_msg());
            }
            $payload = $json;
            $headers[] = 'Content-Type: application/json';
        }
        if ($idempotencyKey !== null) {
            $headers[] = 'Idempotency-Key: ' . $idempotencyKey;
        }
        // Safe to repeat: reads, and writes carrying an Idempotency-Key (the server answers a repeat with the first result).
        $idempotent = $method === 'GET' || $idempotencyKey !== null;

        for ($attempt = 0;; $attempt++) {
            $last = $attempt >= $this->maxRetries;
            try {
                $response = $this->transport->send($method, $url, $headers, $payload, $this->timeout);
            } catch (TransportException $e) {
                if ($last || !($idempotent || $e->neverReached)) {
                    throw $this->connectionError($this->redact($e->getMessage()), $idempotencyKey); // not chained: the transport's trace holds the request headers
                }
                $this->backoff($attempt, null);
                continue;
            } catch (\Throwable $e) {
                // a broken custom transport: its trace would carry the request headers, so rethrow without it
                throw $this->connectionError($this->redact(get_class($e) . ': ' . $e->getMessage()), $idempotencyKey);
            }
            $status = $response['status'];
            if ($status >= 200 && $status < 300) {
                return $this->decode($response['body'], $status);
            }
            $retryAfter = $this->retryAfter($response['headers']);
            if (!$last && $this->shouldRetryStatus($status, $idempotent, $retryAfter)) {
                $this->backoff($attempt, $retryAfter);
                continue;
            }
            // scrubbed first: a frame's arguments show up in stack traces
            $error = $this->errorFor($status, $response['headers'], $this->redact($response['body']), $retryAfter);
            $error->idempotencyKey = $idempotencyKey;
            throw $error;
        }
    }

    private function connectionError(string $message, ?string $idempotencyKey): ConnectionError
    {
        $e = new ConnectionError($message, null, 'CONNECTION_ERROR');
        $e->idempotencyKey = $idempotencyKey;
        return $e;
    }

    private function shouldRetryStatus(int $status, bool $idempotent, ?float $retryAfter): bool
    {
        if (!in_array($status, self::RETRY_STATUSES, true)) {
            return false;
        }
        if ($idempotent) {
            return true;
        }
        // A write with no idempotency guarantee: only a 429 (rate limited, not processed) that says when to come back.
        return $status === 429 && $retryAfter !== null;
    }

    private function backoff(int $attempt, ?float $retryAfter): void
    {
        $cap = min(self::RETRY_MAX_MS, self::RETRY_BASE_MS * (self::RETRY_MULTIPLIER ** $attempt));
        $delayMs = (mt_rand() / mt_getrandmax()) * $cap; // full jitter
        if ($retryAfter !== null) {
            $delayMs = min((float) self::RETRY_MAX_MS, $retryAfter * 1000);
        }
        ($this->sleep)($delayMs / 1000);
    }

    /** @param array<string, string> $headers */
    private function retryAfter(array $headers): ?float
    {
        $value = $headers['retry-after'] ?? null;
        if ($value === null || $value === '') {
            return null;
        }
        if (is_numeric($value)) {
            return max(0.0, (float) $value);
        }
        $at = strtotime($value);
        return $at === false ? null : max(0.0, (float) ($at - time()));
    }

    /** @return array<string|int, mixed> */
    private function decode(string $raw, int $status): array
    {
        if (trim($raw) === '') {
            return [];
        }
        $data = json_decode($raw, true);
        if (!is_array($data)) {
            throw new ApiError('Loyaltte answered with something that is not JSON.', $status, 'BAD_RESPONSE');
        }
        return $data;
    }

    /** @param array<string, string> $headers */
    private function errorFor(int $status, array $headers, string $raw, ?float $retryAfter): LoyaltteError
    {
        $data = json_decode($raw, true);
        $err = is_array($data) && isset($data['error']) && is_array($data['error']) ? $data['error'] : [];
        $code = isset($err['code']) && is_string($err['code']) ? $err['code'] : null;
        $message = isset($err['message']) && is_string($err['message']) ? $err['message'] : 'HTTP ' . $status;
        $message = $this->redact($message);
        $fields = isset($err['fields']) && is_array($err['fields']) ? $err['fields'] : [];
        $requestId = isset($err['requestId']) && is_string($err['requestId']) ? $err['requestId'] : ($headers['x-request-id'] ?? null);
        $class = ApiError::class;
        if ($status === 400 || $status === 422) {
            $class = ValidationError::class;
        } elseif ($status === 401) {
            $class = AuthenticationError::class;
        } elseif ($status === 403) {
            $class = PermissionError::class;
        } elseif ($status === 404) {
            $class = NotFoundError::class;
        } elseif ($status === 409) {
            $class = ConflictError::class;
        } elseif ($status === 429) {
            $class = RateLimitError::class;
        }
        return new $class($message, $status, $code, $fields, $requestId, $retryAfter);
    }

    private function redact(string $text): string
    {
        return str_replace($this->secretKey, '[redacted]', $text);
    }
}
