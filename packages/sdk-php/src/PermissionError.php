<?php

declare(strict_types=1);

namespace Loyaltte;

/** 403: the key lacks the permission (fields.scope names it) or the plan lacks the feature. */
class PermissionError extends LoyaltteError
{
}
