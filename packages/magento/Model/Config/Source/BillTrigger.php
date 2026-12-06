<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Config\Source;

use Loyaltte\Connector\Model\Config;
use Magento\Framework\Data\OptionSourceInterface;

/**
 * Options for "Record a bill when".
 */
class BillTrigger implements OptionSourceInterface
{
    /**
     * @inheritdoc
     */
    public function toOptionArray()
    {
        return [
            ['value' => Config::STATE_COMPLETE, 'label' => __('The order is complete (shipped and invoiced)')],
            ['value' => Config::STATE_INVOICE_PAID, 'label' => __('An invoice is paid')],
        ];
    }
}
