<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Setup\Patch\Data;

use Loyaltte\Connector\Model\Config;
use Magento\Framework\Setup\Patch\DataPatchInterface;

/**
 * Creates the install id once, at setup:upgrade, so it exists before the first order is seen.
 */
class GenerateInstallId implements DataPatchInterface
{
    /** @var Config */
    private $config;

    /**
     * @param Config $config
     */
    public function __construct(Config $config)
    {
        $this->config = $config;
    }

    /**
     * @inheritdoc
     */
    public function apply()
    {
        $this->config->installId();
        return $this;
    }

    /**
     * @inheritdoc
     */
    public static function getDependencies()
    {
        return [];
    }

    /**
     * @inheritdoc
     */
    public function getAliases()
    {
        return [];
    }
}
