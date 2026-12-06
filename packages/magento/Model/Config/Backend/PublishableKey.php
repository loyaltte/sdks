<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Config\Backend;

use Magento\Framework\App\Config\Value;
use Magento\Framework\Exception\LocalizedException;

/**
 * The publishable key for the page snippet: must be lak_..., never a secret.
 */
class PublishableKey extends Value
{
    /**
     * @inheritdoc
     */
    public function beforeSave()
    {
        $value = trim((string)$this->getValue());
        if ($value !== '' && preg_match('/^lak_[A-Za-z0-9_\-]+$/', $value) !== 1) {
            throw new LocalizedException(
                __('The publishable key starts with lak_. Never put a secret key in a web page.')
            );
        }
        $this->setValue($value);
        return parent::beforeSave();
    }
}
