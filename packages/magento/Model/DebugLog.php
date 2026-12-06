<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model;

use Loyaltte\Connector\Logger\Logger;
use Loyaltte\Connector\Model\Support\Mask;

/**
 * Debug log for var/log/loyaltte.log. Off unless the setting is on. Keys, phones and emails are masked.
 */
class DebugLog
{
    /** @var Logger */
    private $logger;

    /** @var Config */
    private $config;

    /**
     * @param Logger $logger
     * @param Config $config
     */
    public function __construct(Logger $logger, Config $config)
    {
        $this->logger = $logger;
        $this->config = $config;
    }

    /**
     * Log a debug line (when debug logging is on for the store view).
     *
     * @param string $message
     * @param array $context
     * @param int|null $storeId
     * @return void
     */
    public function debug(string $message, array $context = [], ?int $storeId = null): void
    {
        if ($this->config->isDebug($storeId)) {
            $this->logger->debug(Mask::text($message), Mask::context($context));
        }
    }

    /**
     * Log an error line. Always on, but masked: it holds no key, phone or email.
     *
     * @param string $message
     * @param array $context
     * @return void
     */
    public function error(string $message, array $context = []): void
    {
        $this->logger->error(Mask::text($message), Mask::context($context));
    }
}
