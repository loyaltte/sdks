<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Api;

/**
 * A failed Loyaltte call, free of SDK types and of any secret.
 */
class ApiException extends \RuntimeException
{
    /** @var int|null */
    private $status;

    /** @var string|null */
    private $errorCode;

    /** @var float|null */
    private $retryAfter;

    /**
     * @param string $message
     * @param int|null $status HTTP status; null when no answer came back; 0 for a local configuration problem
     * @param string|null $errorCode
     * @param float|null $retryAfter
     */
    public function __construct(string $message, ?int $status, ?string $errorCode = null, ?float $retryAfter = null)
    {
        parent::__construct($message);
        $this->status = $status;
        $this->errorCode = $errorCode;
        $this->retryAfter = $retryAfter;
    }

    /**
     * HTTP status, null for a network error, 0 for a local configuration problem.
     *
     * @return int|null
     */
    public function getStatus(): ?int
    {
        return $this->status;
    }

    /**
     * Loyaltte error code, if any.
     *
     * @return string|null
     */
    public function getErrorCode(): ?string
    {
        return $this->errorCode;
    }

    /**
     * Seconds from the Retry-After header.
     *
     * @return float|null
     */
    public function getRetryAfter(): ?float
    {
        return $this->retryAfter;
    }
}
