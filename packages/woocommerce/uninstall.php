<?php
/**
 * Runs when the plugin is deleted: removes the plugin's options.
 *
 * Order and refund meta (_loyaltte_*) are kept on purpose: they are the history of what
 * was recorded in Loyaltte.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

foreach ( array(
	'loyaltte_wc_secret_key',
	'loyaltte_wc_key_info',
	'loyaltte_wc_store_id',
	'loyaltte_wc_trigger_status',
	'loyaltte_wc_identifier',
	'loyaltte_wc_web_key',
	'loyaltte_wc_debug',
	'loyaltte_wc_points_tab',
	'loyaltte_wc_site_id',
	'loyaltte_wc_version',
	'loyaltte_wc_flush_rewrite',
) as $loyaltte_wc_option ) {
	delete_option( $loyaltte_wc_option );
}

// Who dismissed the setup notice.
delete_metadata( 'user', 0, 'loyaltte_wc_setup_notice_dismissed', '', true );

// Pending jobs would find no settings: drop them.
if ( function_exists( 'as_unschedule_all_actions' ) ) {
	as_unschedule_all_actions( 'loyaltte_wc_record_bill', array(), 'loyaltte' );
	as_unschedule_all_actions( 'loyaltte_wc_record_return', array(), 'loyaltte' );
}
