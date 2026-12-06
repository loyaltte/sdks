<?php
function saveForLater(array $body, string $idempotencyKey): void
{
    // your own retry queue: keep the body and the key together
}

// region bill
use Loyaltte\ConflictError;
use Loyaltte\Loyaltte;
use Loyaltte\LoyaltteError;

function recordBill(Loyaltte $client, array $order): array
{
    $body = [
        'store_id'    => '8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f',
        'bill_number' => $order['number'], // unique per bill
        'amount'      => $order['total'],  // a decimal string such as '4200.00', never a float
        'customer'    => ['phone' => $order['phone']],
    ];
    try {
        // Your own key: a retry after a crash is safe too.
        return $client->bills->create($body, 'order-' . $order['id']);
    } catch (ConflictError $e) {
        throw $e; // that key or bill number was used for a different bill
    } catch (LoyaltteError $e) {
        if ($e->idempotencyKey) {
            // The SDK gave up, and the bill may or may not exist. Try again later with the SAME key.
            saveForLater($body, $e->idempotencyKey);
        }
        throw $e;
    }
}
// endregion
