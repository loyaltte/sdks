<?php
/**
 * The only place the plugin talks to Loyaltte's server API (/v1).
 *
 * It wraps the bundled Loyaltte PHP SDK (namespace Loyaltte_WC_Sdk, see bin/vendor-sdk.sh)
 * with a WordPress transport. Retries are NOT done inside the SDK: Action Scheduler
 * retries later, with the same Idempotency-Key, so a slow Loyaltte never holds a web
 * request open. If the SDK's API changes, this file is the only one to touch.
 *
 * Every method returns the same plain array: ok, status (0 = no answer), body, code,
 * message, fields, request_id, retry_after. The secret key is never in a message.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

use Loyaltte_WC_Sdk\Http\TransportInterface;
use Loyaltte_WC_Sdk\Loyaltte;
use Loyaltte_WC_Sdk\LoyaltteError;
use Loyaltte_WC_Sdk\ConnectionError;

/**
 * Server API adapter.
 */
class Loyaltte_WC_Api {

	/**
	 * Secret key.
	 *
	 * @var string
	 */
	private $secret_key;

	/**
	 * Base URL (null: the SDK default, or the LOYALTTE_API_BASE_URL constant).
	 *
	 * @var string|null
	 */
	private $base_url;

	/**
	 * Transport (null: WordPress HTTP).
	 *
	 * @var TransportInterface|null
	 */
	private $transport;

	/**
	 * Constructor.
	 *
	 * @param string                  $secret_key Secret server key.
	 * @param string|null             $base_url   API address.
	 * @param TransportInterface|null $transport  Transport, for tests.
	 */
	public function __construct( $secret_key, $base_url = null, $transport = null ) {
		$this->secret_key = (string) $secret_key;
		$this->base_url   = null !== $base_url ? $base_url : ( defined( 'LOYALTTE_API_BASE_URL' ) ? (string) LOYALTTE_API_BASE_URL : null );
		$this->transport  = $transport;
	}

	/**
	 * Never reveal the key through var_dump or print_r.
	 *
	 * @return array<string,string>
	 */
	public function __debugInfo() {
		return array( 'key' => '[redacted]' );
	}

	/**
	 * GET /v1/key: account, mode, permissions and stores.
	 *
	 * @return array<string,mixed>
	 */
	public function check_key() {
		return $this->call(
			function ( Loyaltte $client ) {
				return $client->key->retrieve();
			}
		);
	}

	/**
	 * GET /v1/customers/lookup by one of phone, email or external_id.
	 *
	 * @param array<string,string> $ref Reference.
	 * @return array<string,mixed>
	 */
	public function lookup_customer( array $ref ) {
		return $this->call(
			function ( Loyaltte $client ) use ( $ref ) {
				return $client->customers->lookup( $ref );
			}
		);
	}

	/**
	 * POST /v1/bills.
	 *
	 * @param array<string,mixed> $body            Bill.
	 * @param string              $idempotency_key Idempotency-Key.
	 * @return array<string,mixed>
	 */
	public function record_bill( array $body, $idempotency_key ) {
		return $this->call(
			function ( Loyaltte $client ) use ( $body, $idempotency_key ) {
				return $client->bills->create( $body, $idempotency_key );
			}
		);
	}

	/**
	 * POST /v1/returns.
	 *
	 * @param array<string,mixed> $body            Return.
	 * @param string              $idempotency_key Idempotency-Key.
	 * @return array<string,mixed>
	 */
	public function record_return( array $body, $idempotency_key ) {
		return $this->call(
			function ( Loyaltte $client ) use ( $body, $idempotency_key ) {
				return $client->returns->create( $body, $idempotency_key );
			}
		);
	}

	/**
	 * Run one SDK call and flatten the outcome.
	 *
	 * @param callable $operation Receives the SDK client, returns the decoded body.
	 * @return array<string,mixed>
	 */
	private function call( callable $operation ) {
		if ( '' === $this->secret_key ) {
			return self::failure( 401, 'NO_KEY', 'Add a Loyaltte secret key in WooCommerce > Settings > Loyaltte.' );
		}
		try {
			$options = array(
				'timeout'     => 15,
				'max_retries' => 0,
				'transport'   => null !== $this->transport ? $this->transport : new Loyaltte_WC_Wp_Transport(),
			);
			if ( null !== $this->base_url ) {
				$options['base_url'] = $this->base_url;
			}
			$body = $operation( new Loyaltte( $this->secret_key, $options ) );
			return array(
				'ok'          => true,
				'status'      => 200,
				'body'        => is_array( $body ) ? $body : array(),
				'code'        => '',
				'message'     => '',
				'fields'      => array(),
				'request_id'  => '',
				'retry_after' => null,
			);
		} catch ( LoyaltteError $e ) {
			// phpcs:disable WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase -- property names of the SDK's error class.
			// A ConnectionError has no HTTP status: report 0 so it is retried. Other errors without
			// a status are refused arguments (a wrong key type, a float amount): final.
			$status = null !== $e->status ? (int) $e->status : ( $e instanceof ConnectionError ? 0 : 400 );
			$res    = self::failure( $status, (string) $e->errorCode, str_replace( $this->secret_key, '[key]', $e->getMessage() ) );

			$res['fields']      = is_array( $e->fields ) ? $e->fields : array();
			$res['request_id']  = (string) $e->requestId;
			$res['retry_after'] = null !== $e->retryAfter ? (int) ceil( $e->retryAfter ) : null;
			// phpcs:enable WordPress.NamingConventions.ValidVariableName.UsedPropertyNotSnakeCase
			return $res;
		}
	}

	/**
	 * A failed result.
	 *
	 * @param int    $status  HTTP status, 0 for no answer.
	 * @param string $code    Error code.
	 * @param string $message Message (scrubbed here).
	 * @return array<string,mixed>
	 */
	private static function failure( $status, $code, $message ) {
		return array(
			'ok'          => false,
			'status'      => (int) $status,
			'body'        => array(),
			'code'        => $code,
			'message'     => Loyaltte_WC_Util::scrub( $message ),
			'fields'      => array(),
			'request_id'  => '',
			'retry_after' => null,
		);
	}
}
