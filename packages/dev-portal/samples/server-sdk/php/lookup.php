<?php
// region lookup
use Loyaltte\Loyaltte;

function pointsFor(Loyaltte $client, string $phone): ?array
{
    $found = $client->customers->lookup(['phone' => $phone]);
    if (!$found['found']) {
        return null;
    }
    $customer = $found['customer'];
    $points = $client->customers->points($customer['id']);
    return ['name' => $customer['name'], 'tier' => $customer['tier'], 'balance' => $points['balance'], 'expiringSoon' => $points['expiring_soon']];
}
// endregion
