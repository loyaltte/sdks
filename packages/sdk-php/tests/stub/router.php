<?php
// Test stub for CurlTransportTest. GET /v1/customers/lookup echoes headers; POST /v1/bills fails once with 503
// and then succeeds, reporting whether the Idempotency-Key repeated.
header('Content-Type: application/json');
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$file = sys_get_temp_dir() . '/loyaltte-stub-count';
if ($path === '/v1/customers/lookup') {
    echo json_encode(['found' => true, 'auth' => $_SERVER['HTTP_AUTHORIZATION'] ?? null, 'sdk' => $_SERVER['HTTP_X_LOYALTTE_SDK'] ?? null]);
} elseif ($path === '/v1/bills') {
    $key = $_SERVER['HTTP_IDEMPOTENCY_KEY'] ?? '';
    $prev = is_file($file) ? (string) file_get_contents($file) : '';
    if ($prev === '') {
        file_put_contents($file, $key);
        http_response_code(503);
        header('Retry-After: 0');
        echo json_encode(['error' => ['code' => 'UNAVAILABLE', 'message' => 'try again']]);
    } else {
        unlink($file);
        http_response_code(201);
        echo json_encode(['attempts' => 2, 'same_key' => $prev === $key && $key !== '']);
    }
} else {
    http_response_code(404);
    echo json_encode(['error' => ['code' => 'NOT_FOUND', 'message' => 'no']]);
}
