<?php
function alreadyHandled(string $eventId): bool
{
    return false; // your own store of event ids
}

// region webhook
use Loyaltte\Webhook;
use Loyaltte\WebhookSignatureError;

/** Returns the HTTP status to answer with. $rawBody is the body exactly as received. */
function loyaltteWebhook(string $signatureHeader, string $rawBody): int
{
    try {
        $event = Webhook::constructEvent(
            getenv('LOYALTTE_WEBHOOK_SECRET'), // whsec_…
            $signatureHeader,
            $rawBody // NOT json_decode(...) re-encoded
        );
    } catch (WebhookSignatureError $e) {
        return 400;
    }
    if (alreadyHandled($event['id'])) { // ids are unique; a retry has the same id
        return 200;
    }
    // handle $event['type'] and $event['data'] here
    return 200;
}
// endregion
