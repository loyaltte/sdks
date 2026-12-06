<?php
/**
 * Copyright (c) Loyaltte. MIT licensed.
 */
declare(strict_types=1);

namespace Loyaltte\Connector\Model\Support;

/**
 * Request bodies for POST /v1/bills and POST /v1/returns, from plain arrays (no Magento classes).
 */
class PayloadBuilder
{
    /**
     * Bill body, or null when there is nothing to earn on.
     *
     * The amount is the merchandise total (grand total less shipping). Lines are net of discounts and include
     * tax, so the lines add up to the amount.
     *
     * @param array $order keys: loyaltte_store_id, increment_id, grand_total, shipping_incl_tax,
     *        occurred_at (ISO 8601 with offset), phone, email, items[] (sku, name, qty, row_total_incl_tax, discount)
     * @return array|null
     */
    public function bill(array $order): ?array
    {
        $amount = round((float)$order['grand_total'] - (float)($order['shipping_incl_tax'] ?? 0), 2);
        if ($amount <= 0) {
            return null;
        }
        $body = [
            'store_id' => (string)$order['loyaltte_store_id'],
            'bill_number' => substr((string)$order['increment_id'], 0, 255),
            'amount' => Money::format($amount),
            'occurred_at' => (string)$order['occurred_at'],
        ];
        $customer = Phone::customerRef($order['phone'] ?? null, $order['email'] ?? null);
        if ($customer !== null) {
            $body['customer'] = $customer;
        }
        $items = [];
        foreach (array_slice((array)($order['items'] ?? []), 0, 500) as $item) {
            $line = round((float)$item['row_total_incl_tax'] - (float)($item['discount'] ?? 0), 2);
            $row = [
                'name' => mb_substr((string)($item['name'] ?? ''), 0, 500),
                'amount' => Money::format(max(0.0, $line)),
                'quantity' => Money::quantity($item['qty'] ?? 1),
            ];
            $sku = trim((string)($item['sku'] ?? ''));
            if ($sku !== '') {
                $row['sku'] = mb_substr($sku, 0, 255);
            }
            $items[] = $row;
        }
        if ($items !== []) {
            $body['items'] = $items;
        }
        return $body;
    }

    /**
     * Return body for a full or partial credit memo, linked to the order's bill number.
     *
     * @param string $billNumber the order increment id
     * @param string $returnNumber the credit memo increment id
     * @param string|int|float $creditmemoTotal
     * @return array|null
     */
    public function creditmemo(string $billNumber, string $returnNumber, $creditmemoTotal): ?array
    {
        if (round((float)$creditmemoTotal, 2) <= 0) {
            return null;
        }
        return [
            'bill_number' => substr($billNumber, 0, 255),
            'return_number' => substr($returnNumber, 0, 255),
            'amount' => Money::format($creditmemoTotal),
        ];
    }
}
