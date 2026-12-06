<?php

declare(strict_types=1);

namespace Loyaltte\Http;

/** The default transport: ext-curl, TLS verification always on. */
final class CurlTransport implements TransportInterface
{
    // curl errors that happen before any byte of the request is sent
    private const NEVER_REACHED = [
        6,  // CURLE_COULDNT_RESOLVE_HOST
        7,  // CURLE_COULDNT_CONNECT
        35, // CURLE_SSL_CONNECT_ERROR
        51, // CURLE_PEER_FAILED_VERIFICATION
        58, // CURLE_SSL_CERTPROBLEM
        60, // CURLE_PEER_FAILED_VERIFICATION (CA)
        5,  // CURLE_COULDNT_RESOLVE_PROXY
    ];

    public function send(string $method, string $url, array $headers, ?string $body, float $timeout): array
    {
        $ch = curl_init();
        if ($ch === false) {
            throw new TransportException('Could not start curl.', true);
        }
        $responseHeaders = [];
        curl_setopt_array($ch, [
            CURLOPT_URL => $url,
            CURLOPT_CUSTOMREQUEST => $method,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT_MS => (int) round($timeout * 1000),
            CURLOPT_CONNECTTIMEOUT_MS => (int) round(min($timeout, 10.0) * 1000),
            CURLOPT_FOLLOWLOCATION => false, // never forward the Authorization header to a redirect target
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_HEADERFUNCTION => static function ($c, string $line) use (&$responseHeaders): int {
                $parts = explode(':', $line, 2);
                if (count($parts) === 2) {
                    $responseHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                }
                return strlen($line);
            },
        ]);
        if ($body !== null) {
            curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
        }
        $raw = curl_exec($ch);
        $errno = curl_errno($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $error = curl_error($ch);
        unset($ch); // frees the handle (curl_close is deprecated since PHP 8.5)
        if ($raw === false || $errno !== 0) {
            throw new TransportException(
                'Could not reach Loyaltte (curl ' . $errno . '): ' . $error,
                in_array($errno, self::NEVER_REACHED, true)
            );
        }
        return ['status' => $status, 'headers' => $responseHeaders, 'body' => (string) $raw];
    }
}
