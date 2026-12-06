<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Logger;

use Magento\Framework\Logger\Handler\Base;
use Monolog\Logger as MonologLogger;

/**
 * Writes var/log/loyaltte.log.
 */
class Handler extends Base
{
    /** @var string */
    protected $fileName = '/var/log/loyaltte.log';

    /** @var int */
    protected $loggerType = MonologLogger::DEBUG;
}
