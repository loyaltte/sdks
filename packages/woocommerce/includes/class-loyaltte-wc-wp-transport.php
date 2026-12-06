<?php
/**
 * Runs the Loyaltte PHP SDK's HTTP calls through WordPress (wp_remote_request).
 *
 * WordPress HTTP respects the site's proxy settings and works on hosts that block raw
 * curl options. TLS verification stays on. A failure is rethrown without WP_Error
 * details, which can echo request data.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

use Loyaltte_WC_Sdk\Http\TransportException;
use Loyaltte_WC_Sdk\Http\TransportInterface;

/**
 * WordPress transport.
 */
class Loyaltte_WC_Wp_Transport implements TransportInterface {

	/**
	 * Send one request.
	 *
	 * @param string      $method  HTTP method.
	 * @param string      $url     URL.
	 * @param string[]    $headers Header lines such as "Accept: application/json".
	 * @param string|null $body    Body.
	 * @param float       $timeout Seconds.
	 * @return array{status:int,headers:array<string,string>,body:string}
	 * @throws TransportException When no response came back.
	 */
	public function send( string $method, string $url, array $headers, ?string $body, float $timeout ): array {
		$map = array();
		foreach ( $headers as $line ) {
			$pos = strpos( $line, ':' );
			if ( false !== $pos ) {
				$map[ trim( substr( $line, 0, $pos ) ) ] = trim( substr( $line, $pos + 1 ) );
			}
		}
		$args = array(
			'method'      => $method,
			'headers'     => $map,
			'timeout'     => $timeout,
			'redirection' => 0,
			'sslverify'   => true,
		);
		if ( null !== $body ) {
			$args['body'] = $body;
		}

		$response = wp_remote_request( $url, $args );
		if ( is_wp_error( $response ) ) {
			throw new TransportException( 'The request to Loyaltte failed: ' . Loyaltte_WC_Util::scrub( $response->get_error_message(), 200 ) ); // phpcs:ignore WordPress.Security.EscapeOutput.ExceptionNotEscaped -- an exception message, scrubbed, never printed raw.
		}

		$out = array();
		foreach ( wp_remote_retrieve_headers( $response ) as $name => $value ) {
			$out[ strtolower( (string) $name ) ] = is_array( $value ) ? (string) end( $value ) : (string) $value;
		}
		return array(
			'status'  => (int) wp_remote_retrieve_response_code( $response ),
			'headers' => $out,
			'body'    => (string) wp_remote_retrieve_body( $response ),
		);
	}
}
