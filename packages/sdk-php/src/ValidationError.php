<?php

declare(strict_types=1);

namespace Loyaltte;

/** 400 or 422: invalid input; `fields` names each field. Also raised locally for bad arguments (floats as money). */
class ValidationError extends LoyaltteError
{
}
