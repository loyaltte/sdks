<?php

declare(strict_types=1);

namespace Loyaltte\Http;

/** No response came back. */
class TransportException extends \RuntimeException
{
    /** @var bool True when the request certainly never reached the server (DNS, connect, TLS handshake). */
    public $neverReached;

    public function __construct(string $message, bool $neverReached = false, ?\Throwable $previous = null)
    {
        parent::__construct($message, 0, $previous);
        $this->neverReached = $neverReached;
    }
}
