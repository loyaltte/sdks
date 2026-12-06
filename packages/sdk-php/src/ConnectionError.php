<?php

declare(strict_types=1);

namespace Loyaltte;

/** The request never got an answer: DNS, connect, TLS or timeout. */
class ConnectionError extends LoyaltteError
{
}
