<?php

declare(strict_types=1);

namespace Loyaltte\Http;

/**
 * Sends one HTTP request. Swap it to run on another HTTP stack (for example wp_remote_request in WordPress)
 * or to fake the network in tests.
 *
 * Return `['status' => int, 'headers' => array<string,string> (lower-case names), 'body' => string]`.
 * Throw TransportException when no response came back. Never disable TLS verification.
 */
interface TransportInterface
{
    /**
     * @param array<int, string> $headers lines such as "Accept: application/json"
     * @return array{status: int, headers: array<string, string>, body: string}
     * @throws TransportException
     */
    public function send(string $method, string $url, array $headers, ?string $body, float $timeout): array;
}
