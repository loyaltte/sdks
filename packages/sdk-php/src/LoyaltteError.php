<?php

declare(strict_types=1);

namespace Loyaltte;

/**
 * Base class of every error the SDK raises. Never carries the secret key.
 */
class LoyaltteError extends \RuntimeException
{
    /** @var int|null HTTP status, null for errors that never got a response. */
    public $status;
    /** @var string|null Machine code from the API (NOT_FOUND, VALIDATION_ERROR, ...). */
    public $errorCode;
    /** @var array<string, mixed> Per-field detail, on some validation errors. */
    public $fields;
    /** @var string|null Quote it to support. */
    public $requestId;
    /** @var string|null The Idempotency-Key of a failed bill or return: resend with the same key if you retry yourself. */
    public $idempotencyKey;
    /** @var float|null Seconds the server asked you to wait. */
    public $retryAfter;

    /**
     * @param array<string, mixed> $fields
     */
    public function __construct(
        string $message,
        ?int $status = null,
        ?string $errorCode = null,
        array $fields = [],
        ?string $requestId = null,
        ?float $retryAfter = null,
        ?\Throwable $previous = null
    ) {
        parent::__construct($message, 0, $previous);
        $this->status = $status;
        $this->errorCode = $errorCode;
        $this->fields = $fields;
        $this->requestId = $requestId;
        $this->retryAfter = $retryAfter;
    }
}
