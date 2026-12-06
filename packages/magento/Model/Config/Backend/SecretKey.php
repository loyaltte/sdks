<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Config\Backend;

use Magento\Config\Model\Config\Backend\Encrypted;
use Magento\Framework\Exception\LocalizedException;

/**
 * The secret key, encrypted at rest. Refuses a publishable key or an identify secret.
 */
class SecretKey extends Encrypted
{
    /**
     * @inheritdoc
     */
    public function beforeSave()
    {
        $value = trim((string)$this->getValue());
        // An obscured placeholder (asterisks) means "unchanged": the parent handles it.
        if ($value !== '' && preg_match('/^\*+$/', $value) !== 1) {
            if (strpos($value, 'lak_') === 0 || strpos($value, 'lps_') === 0) {
                throw new LocalizedException(
                    __('That is a publishable key or an identify secret. Paste a server secret key (lyt_live_... or lyt_test_...).')
                );
            }
            if (preg_match('/^lyt_(live|test)_[A-Za-z0-9_\-]{8,}$/', $value) !== 1) {
                throw new LocalizedException(__('That does not look like a Loyaltte secret key (lyt_live_... or lyt_test_...).'));
            }
            $this->setValue($value);
        }
        return parent::beforeSave();
    }
}
