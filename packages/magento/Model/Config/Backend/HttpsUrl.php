<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Config\Backend;

use Magento\Framework\App\Config\Value;
use Magento\Framework\Exception\LocalizedException;

/**
 * A URL the module sends data to or loads a script from: https only (http only for localhost), no credentials.
 */
class HttpsUrl extends Value
{
    /**
     * @inheritdoc
     */
    public function beforeSave()
    {
        $value = rtrim(trim((string)$this->getValue()), '/');
        if ($value !== '') {
            $parts = parse_url($value);
            $host = is_array($parts) ? (string)($parts['host'] ?? '') : '';
            $scheme = is_array($parts) ? (string)($parts['scheme'] ?? '') : '';
            $local = in_array($host, ['localhost', '127.0.0.1'], true);
            if ($host === '' || isset($parts['user']) || isset($parts['pass'])
                || !($scheme === 'https' || ($scheme === 'http' && $local))
            ) {
                throw new LocalizedException(__('Enter an https address (for example https://api.loyaltte.com).'));
            }
        }
        $this->setValue($value);
        return parent::beforeSave();
    }
}
