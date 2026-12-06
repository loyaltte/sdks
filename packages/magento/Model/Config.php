<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model;

use Loyaltte\Connector\Model\Support\IdempotencyKey;
use Magento\Framework\App\Config\ReinitableConfigInterface;
use Magento\Framework\App\Config\ScopeConfigInterface;
use Magento\Framework\App\Config\Storage\WriterInterface;
use Magento\Framework\Encryption\EncryptorInterface;
use Magento\Store\Model\ScopeInterface;

/**
 * Reads the module's settings (Stores > Configuration > Loyaltte).
 */
class Config
{
    public const STATE_COMPLETE = 'complete';
    public const STATE_INVOICE_PAID = 'invoice_paid';
    public const DEFAULT_BASE_URL = 'https://api.loyaltte.com';
    public const DEFAULT_APP_URL = 'https://app.loyaltte.com';

    private const PATH = 'loyaltte/';
    private const INSTALL_ID_PATH = 'loyaltte/internal/install_id';

    /** @var ScopeConfigInterface */
    private $scopeConfig;

    /** @var EncryptorInterface */
    private $encryptor;

    /** @var WriterInterface */
    private $writer;

    /** @var ReinitableConfigInterface */
    private $reinitable;

    /**
     * @param ScopeConfigInterface $scopeConfig
     * @param EncryptorInterface $encryptor
     * @param WriterInterface $writer
     * @param ReinitableConfigInterface $reinitable
     */
    public function __construct(
        ScopeConfigInterface $scopeConfig,
        EncryptorInterface $encryptor,
        WriterInterface $writer,
        ReinitableConfigInterface $reinitable
    ) {
        $this->scopeConfig = $scopeConfig;
        $this->encryptor = $encryptor;
        $this->writer = $writer;
        $this->reinitable = $reinitable;
    }

    /**
     * Whether the store view has a key and a Loyaltte store, i.e. can record bills.
     *
     * @param int|null $storeId
     * @return bool
     */
    public function isConfigured(?int $storeId = null): bool
    {
        return $this->secretKey($storeId) !== '' && $this->loyaltteStoreId($storeId) !== '';
    }

    /**
     * The secret key, decrypted. Never log or render it.
     *
     * @param int|null $storeId
     * @return string
     */
    public function secretKey(?int $storeId = null): string
    {
        $value = (string)$this->get('general/secret_key', $storeId);
        return $value === '' ? '' : trim((string)$this->encryptor->decrypt($value));
    }

    /**
     * The Loyaltte store (UUID) this Magento store view records bills against.
     *
     * @param int|null $storeId
     * @return string
     */
    public function loyaltteStoreId(?int $storeId = null): string
    {
        return trim((string)$this->get('general/loyaltte_store_id', $storeId));
    }

    /**
     * API base URL.
     *
     * @param int|null $storeId
     * @return string
     */
    public function baseUrl(?int $storeId = null): string
    {
        $url = rtrim(trim((string)$this->get('general/api_base_url', $storeId)), '/');
        return $url !== '' ? $url : self::DEFAULT_BASE_URL;
    }

    /**
     * Which order state records a bill: complete or invoice_paid.
     *
     * @param int|null $storeId
     * @return string
     */
    public function billTrigger(?int $storeId = null): string
    {
        $value = (string)$this->get('general/bill_trigger', $storeId);
        return $value === self::STATE_INVOICE_PAID ? self::STATE_INVOICE_PAID : self::STATE_COMPLETE;
    }

    /**
     * Whether the My points page shows balances.
     *
     * @param int|null $storeId
     * @return bool
     */
    public function isMyPointsEnabled(?int $storeId = null): bool
    {
        return (bool)$this->get('tracking/my_points', $storeId);
    }

    /**
     * Whether debug logging is on.
     *
     * @param int|null $storeId
     * @return bool
     */
    public function isDebug(?int $storeId = null): bool
    {
        return (bool)$this->get('general/debug', $storeId);
    }

    /**
     * Whether the website tracking snippet is on and has a publishable key.
     *
     * @param int|null $storeId
     * @return bool
     */
    public function isTrackingEnabled(?int $storeId = null): bool
    {
        return (bool)$this->get('tracking/enabled', $storeId) && $this->publishableKey($storeId) !== '';
    }

    /**
     * Publishable key (lak_..., public by design: it sits in the page).
     *
     * @param int|null $storeId
     * @return string
     */
    public function publishableKey(?int $storeId = null): string
    {
        return trim((string)$this->get('tracking/publishable_key', $storeId));
    }

    /**
     * Loyaltte app URL that serves loyaltte.js.
     *
     * @param int|null $storeId
     * @return string
     */
    public function appUrl(?int $storeId = null): string
    {
        $url = rtrim(trim((string)$this->get('tracking/app_url', $storeId)), '/');
        return $url !== '' ? $url : self::DEFAULT_APP_URL;
    }

    /**
     * The short stable install id used in idempotency keys. Created once, saved at default scope.
     *
     * @return string
     */
    public function installId(): string
    {
        $id = (string)$this->scopeConfig->getValue(self::INSTALL_ID_PATH);
        if ($id === '') {
            $id = IdempotencyKey::newInstallId();
            $this->writer->save(self::INSTALL_ID_PATH, $id);
            $this->reinitable->reinit();
        }
        return $id;
    }

    /**
     * Read one setting at store view scope.
     *
     * @param string $path
     * @param int|null $storeId
     * @return mixed
     */
    private function get(string $path, ?int $storeId)
    {
        return $this->scopeConfig->getValue(self::PATH . $path, ScopeInterface::SCOPE_STORE, $storeId);
    }
}
