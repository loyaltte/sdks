<?php
/**
 * Unit-test bootstrap: the pure classes and the bundled SDK only. No WordPress.
 *
 * @package Loyaltte_For_WooCommerce
 */

define( 'ABSPATH', __DIR__ . '/' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedConstantFound -- WordPress's own constant, faked for unit tests.
define( 'LOYALTTE_WC_VERSION', '0.1.4' );

$loyaltte_wc_root = dirname( __DIR__ );
if ( ! is_file( $loyaltte_wc_root . '/lib/sdk/autoload.php' ) ) {
	fwrite( STDERR, "Run bin/vendor-sdk.sh first (composer test does).\n" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite
	exit( 1 );
}
require_once $loyaltte_wc_root . '/lib/sdk/autoload.php';
require_once $loyaltte_wc_root . '/vendor/autoload.php';
foreach ( array( 'util', 'payload', 'retry', 'api' ) as $loyaltte_wc_name ) {
	require_once $loyaltte_wc_root . '/includes/class-loyaltte-wc-' . $loyaltte_wc_name . '.php';
}
