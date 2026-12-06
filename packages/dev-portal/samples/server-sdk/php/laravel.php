<?php
// region laravel
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Loyaltte\Identity;
use Loyaltte\Webhook;
use Loyaltte\WebhookSignatureError;

Route::post('/loyaltte/sign-in', function (Request $request) {
    return response()->json(Identity::sign(
        config('services.loyaltte.identify_secret'),
        (string) $request->user()->id, // the customer Laravel has logged in
        $request->string('installId')->toString()
    ))->header('Cache-Control', 'no-store');
})->middleware('auth');

// Exclude this route from CSRF checks (it is called by Loyaltte, not a browser).
Route::post('/loyaltte/webhook', function (Request $request) {
    try {
        $event = Webhook::constructEvent(
            config('services.loyaltte.webhook_secret'),
            (string) $request->header('Loyaltte-Signature'),
            $request->getContent() // the raw body
        );
    } catch (WebhookSignatureError $e) {
        return response('', 400);
    }
    return response('', 200);
});
// endregion
