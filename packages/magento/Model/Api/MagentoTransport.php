<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Api;

use Loyaltte\Http\TransportException;
use Loyaltte\Http\TransportInterface;
use Magento\Framework\HTTP\LaminasClientFactory;

/**
 * Runs the SDK's HTTP calls on Magento's own HTTP client (Laminas). TLS verification stays on.
 */
class MagentoTransport implements TransportInterface
{
    /** @var LaminasClientFactory */
    private $clientFactory;

    /**
     * @param LaminasClientFactory $clientFactory
     */
    public function __construct(LaminasClientFactory $clientFactory)
    {
        $this->clientFactory = $clientFactory;
    }

    /**
     * @inheritdoc
     */
    public function send(string $method, string $url, array $headers, ?string $body, float $timeout): array
    {
        $parsed = [];
        foreach ($headers as $line) {
            $parts = explode(':', $line, 2);
            if (count($parts) === 2) {
                $parsed[trim($parts[0])] = trim($parts[1]);
            }
        }
        $client = $this->clientFactory->create();
        $client->setUri($url);
        $client->setMethod($method);
        $client->setHeaders($parsed);
        $client->setOptions([
            'timeout' => max(1, (int)ceil($timeout)),
            'maxredirects' => 0,
            'adapter' => \Laminas\Http\Client\Adapter\Curl::class,
            'curloptions' => [CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2],
        ]);
        if ($body !== null) {
            $client->setRawBody($body);
        }
        try {
            $response = $client->send();
        } catch (\Throwable $e) {
            // Whether the request reached the server is unknown, so say "maybe": the key makes a repeat safe.
            throw new TransportException('Could not reach Loyaltte: ' . $e->getMessage(), false, $e);
        }
        $responseHeaders = [];
        foreach ($response->getHeaders() as $header) {
            $responseHeaders[strtolower($header->getFieldName())] = $header->getFieldValue();
        }
        return [
            'status' => (int)$response->getStatusCode(),
            'headers' => $responseHeaders,
            'body' => (string)$response->getBody(),
        ];
    }
}
