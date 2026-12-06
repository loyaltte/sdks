<?php
require __DIR__ . '/sign_in.php';
require __DIR__ . '/webhook.php';

// region sign-in-route
// POST /loyaltte/sign-in, in plain PHP. $_SESSION['customer_id'] is your own login.
[$status, $signed] = loyaltteSignIn($_SESSION['customer_id'] ?? null, file_get_contents('php://input'));
http_response_code($status);
header('Content-Type: application/json');
header('Cache-Control: no-store');
echo json_encode($signed);
// endregion

// region webhook-route
// POST /loyaltte/webhook, in plain PHP.
http_response_code(loyaltteWebhook(
    $_SERVER['HTTP_LOYALTTE_SIGNATURE'] ?? '',
    file_get_contents('php://input') // the raw body
));
// endregion
