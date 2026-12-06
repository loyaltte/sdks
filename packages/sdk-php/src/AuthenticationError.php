<?php

declare(strict_types=1);

namespace Loyaltte;

/** 401: no key, or the key is revoked, expired or mistyped. */
class AuthenticationError extends LoyaltteError
{
}
