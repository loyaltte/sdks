<?php

declare(strict_types=1);

namespace Loyaltte\Http;

/** No response came back. */
class TransportException extends \RuntimeException
{
    /** @var bool True when the request certainly never reached the server (DNS, connect, a broken-off TLS handshake). */
    public $neverReached;

    /** @var bool True when the TLS certificate could not be verified (expired, self-signed, wrong host, unknown issuer). Never retried. */
    public $tlsFailure;

    public function __construct(string $message, bool $neverReached = false, ?\Throwable $previous = null, bool $tlsFailure = false)
    {
        parent::__construct($message, 0, $previous);
        $this->neverReached = $neverReached;
        $this->tlsFailure = $tlsFailure;
    }
}
