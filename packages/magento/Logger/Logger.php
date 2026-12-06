<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Logger;

use Monolog\Logger as MonologLogger;

/**
 * The module's own logger (handler wired in di.xml).
 */
class Logger extends MonologLogger
{
}
