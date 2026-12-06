<?php
// region client
require 'vendor/autoload.php';

use Loyaltte\Loyaltte;

// One client for the whole request. It keeps nothing but the key.
$client = new Loyaltte(getenv('LOYALTTE_SECRET_KEY'));
// endregion
