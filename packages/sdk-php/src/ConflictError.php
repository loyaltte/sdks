<?php

declare(strict_types=1);

namespace Loyaltte;

/** 409: the Idempotency-Key was reused for another request, is in progress, or the record's state conflicts. */
class ConflictError extends LoyaltteError
{
}
