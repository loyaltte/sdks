<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Controller\Adminhtml\Connection;

use Loyaltte\Connector\Model\Api\ApiException;
use Loyaltte\Connector\Model\Api\ClientInterface;
use Magento\Backend\App\Action;
use Magento\Backend\App\Action\Context;
use Magento\Framework\App\Action\HttpPostActionInterface;
use Magento\Framework\Controller\Result\JsonFactory;

/**
 * Settings page "Test connection": checks the key and says which account, mode, permissions and stores.
 * POST only, admin form key, ACL Loyaltte_Connector::config.
 */
class Test extends Action implements HttpPostActionInterface
{
    public const ADMIN_RESOURCE = 'Loyaltte_Connector::config';

    /** @var ClientInterface */
    private $client;

    /** @var JsonFactory */
    private $jsonFactory;

    /**
     * @param Context $context
     * @param ClientInterface $client
     * @param JsonFactory $jsonFactory
     */
    public function __construct(Context $context, ClientInterface $client, JsonFactory $jsonFactory)
    {
        parent::__construct($context);
        $this->client = $client;
        $this->jsonFactory = $jsonFactory;
    }

    /**
     * @inheritdoc
     */
    public function execute()
    {
        $result = $this->jsonFactory->create();
        $typed = trim((string)$this->getRequest()->getParam('secret_key'));
        // An untouched obscure field posts asterisks: use the saved key.
        $key = $typed === '' || preg_match('/^\*+$/', $typed) === 1 ? null : $typed;
        try {
            $info = $this->client->checkKey(
                (int)$this->getRequest()->getParam('website', 0),
                $key,
                // A typed URL is only used with a typed key: the saved key never goes to a URL from the request.
                $key !== null ? trim((string)$this->getRequest()->getParam('base_url')) : null
            );
        } catch (ApiException $e) {
            return $result->setData(['ok' => false, 'message' => $e->getMessage()]);
        } catch (\Magento\Framework\Exception\NoSuchEntityException $e) {
            return $result->setData(['ok' => false, 'message' => (string)__('Unknown website.')]);
        }
        $scopes = array_values(array_filter((array)($info['scopes'] ?? []), 'is_string'));
        $stores = array_values(array_filter((array)($info['stores'] ?? []), 'is_string'));
        $warnings = [];
        if (!in_array('bills:write', $scopes, true)) {
            $warnings[] = (string)__('This key cannot record bills and returns (bills:write). Orders will not earn points.');
        }
        if (!in_array('customers:read', $scopes, true)) {
            $warnings[] = (string)__('This key cannot read customers (customers:read). My points will not work.');
        }
        return $result->setData([
            'ok' => true,
            'summary' => (string)__(
                'Connected to %1 (%2 mode).',
                (string)($info['account']['name'] ?? ''),
                (string)($info['mode'] ?? '')
            ),
            'details' => [
                (string)__('Permissions: %1', $scopes ? implode(', ', $scopes) : (string)__('none')),
                (string)__('Loyaltte stores: %1', $stores ? implode(', ', $stores) : (string)__('none')),
            ],
            'warnings' => $warnings,
        ]);
    }
}
