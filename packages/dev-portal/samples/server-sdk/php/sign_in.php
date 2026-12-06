<?php
// region sign-in
use Loyaltte\Identity;

/** POST /loyaltte/sign-in: returns [HTTP status, the signed values or null]. */
function loyaltteSignIn(?string $customerId, string $requestBody): array
{
    if ($customerId === null) { // YOUR login: never trust an id sent by the app
        return [401, null];
    }
    $installId = json_decode($requestBody, true)['installId'] ?? ''; // the SDK's install id
    if (!is_string($installId) || !preg_match('/^[A-Za-z0-9._:-]{8,128}$/', $installId)) {
        return [400, null];
    }
    return [200, Identity::sign(
        getenv('LOYALTTE_IDENTIFY_SECRET'), // lps_…, from Settings › App push
        $customerId,
        $installId // the signature then works for that install only
    )];
}
// endregion
