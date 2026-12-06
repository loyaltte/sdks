<?php

declare(strict_types=1);

namespace Loyaltte;

/** 429: too many requests for this key; see `retryAfter`. */
class RateLimitError extends LoyaltteError
{
}
