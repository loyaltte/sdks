<?php
/**
 * A tiny stand-in for Loyaltte's /v1 API, for the plugin's end-to-end run only.
 * Records every request and enforces Idempotency-Key semantics:
 *   same key + same body      -> the first answer again, with replayed:true
 *   same key + different body -> 409 IDEMPOTENCY_CONFLICT
 * Keys in use here are obviously fake (lyt_test_stub_...).
 *
 * Control endpoints: GET /_stub/requests, POST /_stub/reset, POST /_stub/fail?n=1&status=503[&retry_after=2],
 * POST /_stub/scopes?list=a,b
 */

$state_file = sys_get_temp_dir() . '/loyaltte-stub-state.json';
$state      = is_file( $state_file ) ? json_decode( file_get_contents( $state_file ), true ) : array();
$state     += array(
	'requests' => array(),
	'bills'    => array(),
	'returns'  => array(),
	'idem'     => array(),
	'fail'     => array( 'n' => 0, 'status' => 503, 'retry_after' => null ),
	'scopes'   => array( 'bills:write', 'customers:read', 'customers:write' ),
);
$save = function () use ( &$state, $state_file ) {
	file_put_contents( $state_file, json_encode( $state ), LOCK_EX );
};

$method = $_SERVER['REQUEST_METHOD'];
$uri    = parse_url( $_SERVER['REQUEST_URI'] );
$path   = $uri['path'];
parse_str( isset( $uri['query'] ) ? $uri['query'] : '', $query );
$raw     = file_get_contents( 'php://input' );
$headers = array_change_key_case( function_exists( 'getallheaders' ) ? getallheaders() : array(), CASE_LOWER );

function send( $status, $body, $extra = array() ) {
	http_response_code( $status );
	header( 'Content-Type: application/json' );
	foreach ( $extra as $k => $v ) {
		header( "$k: $v" );
	}
	echo json_encode( $body, JSON_UNESCAPED_SLASHES );
	exit;
}
function err( $status, $code, $message, $fields = array(), $extra = array() ) {
	send( $status, array( 'error' => array( 'code' => $code, 'message' => $message, 'requestId' => 'req_stub', 'fields' => (object) $fields ) ), $extra );
}

// Control endpoints.
if ( 0 === strpos( $path, '/_stub/' ) ) {
	if ( '/_stub/requests' === $path ) {
		send( 200, $state['requests'] );
	}
	if ( '/_stub/reset' === $path ) {
		@unlink( $state_file );
		send( 200, array( 'reset' => true ) );
	}
	if ( '/_stub/fail' === $path ) {
		$state['fail'] = array( 'n' => (int) $query['n'], 'status' => (int) $query['status'], 'retry_after' => isset( $query['retry_after'] ) ? (int) $query['retry_after'] : null );
		$save();
		send( 200, $state['fail'] );
	}
	if ( '/_stub/scopes' === $path ) {
		$state['scopes'] = array_values( array_filter( explode( ',', (string) $query['list'] ) ) );
		$save();
		send( 200, $state['scopes'] );
	}
	send( 404, array() );
}

// Log (the key itself is never recorded, only that one was sent).
$auth = isset( $headers['authorization'] ) ? $headers['authorization'] : '';
$log  = array(
	'method'      => $method,
	'path'        => $path,
	'query'       => $query,
	'idem_key'    => isset( $headers['idempotency-key'] ) ? $headers['idempotency-key'] : null,
	'sdk'         => isset( $headers['x-loyaltte-sdk'] ) ? $headers['x-loyaltte-sdk'] : null,
	'auth_ok'     => 0 === strpos( $auth, 'Bearer lyt_test_stub_' ),
	'body'        => '' === $raw ? null : json_decode( $raw, true ),
	'at'          => gmdate( 'c' ),
);
$state['requests'][] = $log;

if ( ! $log['auth_ok'] ) {
	$save();
	err( 401, 'UNAUTHENTICATED', 'The key is revoked, expired or mistyped.' );
}
if ( $state['fail']['n'] > 0 && 0 === strpos( $path, '/v1/bills' ) || $state['fail']['n'] > 0 && 0 === strpos( $path, '/v1/returns' ) ) {
	--$state['fail']['n'];
	$extra = null !== $state['fail']['retry_after'] ? array( 'Retry-After' => (string) $state['fail']['retry_after'] ) : array();
	$save();
	err( $state['fail']['status'], 'UNAVAILABLE', 'Temporarily unavailable.', array(), $extra );
}

function points_for( $amount ) {
	return (int) floor( (float) $amount / 10 );
}
function balance_of( $state, $ref ) {
	$total = 0;
	foreach ( $state['bills'] as $b ) {
		if ( $b['ref'] === $ref ) {
			$total += $b['points'];
		}
	}
	foreach ( $state['returns'] as $r ) {
		if ( $r['ref'] === $ref ) {
			$total -= $r['taken_back'];
		}
	}
	return max( 0, $total );
}

if ( 'GET' === $method && '/v1/key' === $path ) {
	$save();
	send( 200, array(
		'key_id'  => '5b6c7d8e-9f0a-4b1c-8d2e-3f4a5b6c7d8e',
		'mode'    => 'test',
		'scopes'  => $state['scopes'],
		'account' => array( 'id' => '2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d', 'name' => 'Kaveri Living & Co.' ),
		'stores'  => array( '8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f', '9b3e5f70-2c4d-4e6f-9081-0b2c3d4e5f60' ),
	) );
}

if ( 'GET' === $method && '/v1/customers/lookup' === $path ) {
	if ( ! in_array( 'customers:read', $state['scopes'], true ) ) {
		$save();
		err( 403, 'FORBIDDEN', 'Missing permission.', array( 'scope' => 'customers:read' ) );
	}
	$ref = isset( $query['phone'] ) ? 'phone:' . $query['phone'] : ( isset( $query['email'] ) ? 'email:' . strtolower( $query['email'] ) : '' );
	$known = false;
	foreach ( $state['bills'] as $b ) {
		$known = $known || $b['ref'] === $ref;
	}
	$save();
	if ( ! $known ) {
		send( 200, array( 'found' => false ) );
	}
	$bal = balance_of( $state, $ref );
	send( 200, array( 'found' => true, 'customer' => array(
		'id' => '3f1c2a9e-5b7d-4c11-9a2e-7d4b8c6e1f20', 'name' => 'Ananya Rao', 'member' => true, 'program' => 'Kaveri Circle',
		'tier' => 'Gold', 'points_balance' => $bal, 'points_value' => number_format( $bal / 2, 2, '.', '' ),
	) ) );
}

if ( 'POST' === $method && ( '/v1/bills' === $path || '/v1/returns' === $path ) ) {
	if ( ! in_array( 'bills:write', $state['scopes'], true ) ) {
		$save();
		err( 403, 'FORBIDDEN', 'Missing permission.', array( 'scope' => 'bills:write' ) );
	}
	$key = isset( $headers['idempotency-key'] ) ? $headers['idempotency-key'] : '';
	$body = json_decode( $raw, true );
	if ( '' === $key || ! is_array( $body ) ) {
		$save();
		err( 400, 'VALIDATION_ERROR', 'Idempotency-Key and a JSON body are required.' );
	}
	$hash = md5( $path . json_encode( $body ) );
	if ( isset( $state['idem'][ $key ] ) ) {
		$prev = $state['idem'][ $key ];
		$save();
		if ( $prev['hash'] !== $hash ) {
			err( 409, 'IDEMPOTENCY_CONFLICT', 'This Idempotency-Key was used for a different request.' );
		}
		send( 201, array_merge( $prev['response'], array( 'replayed' => true ) ) );
	}

	if ( '/v1/bills' === $path ) {
		foreach ( array( 'store_id', 'amount', 'bill_number' ) as $f ) {
			if ( empty( $body[ $f ] ) ) {
				$save();
				err( 400, 'VALIDATION_ERROR', "$f is required.", array( $f => 'required' ) );
			}
		}
		if ( ! is_string( $body['amount'] ) || ! preg_match( '/^\d+\.\d{2}$/', $body['amount'] ) ) {
			$save();
			err( 400, 'VALIDATION_ERROR', 'amount must be a decimal string.', array( 'amount' => 'decimal string' ) );
		}
		foreach ( $state['bills'] as $b ) {
			if ( $b['number'] === $body['bill_number'] ) {
				$save();
				err( 409, 'CONFLICT', 'That bill number is already used by a different bill.' );
			}
		}
		$ref = isset( $body['customer']['phone'] ) ? 'phone:' . $body['customer']['phone'] : ( isset( $body['customer']['email'] ) ? 'email:' . strtolower( $body['customer']['email'] ) : '' );
		$points = points_for( $body['amount'] );
		$state['bills'][] = array( 'number' => $body['bill_number'], 'ref' => $ref, 'points' => $points, 'amount' => $body['amount'] );
		$response = array(
			'bill_id' => 'c0a8e1f2-3b4d-4e5f-9a6b-' . substr( md5( $body['bill_number'] ), 0, 12 ), 'bill_number' => $body['bill_number'],
			'customer_id' => '3f1c2a9e-5b7d-4c11-9a2e-7d4b8c6e1f20', 'replayed' => false,
			'subtotal' => $body['amount'], 'discount' => '0.00', 'payable' => $body['amount'],
			'points_earned' => $points, 'points_spent' => 0, 'points_balance' => balance_of( $state, $ref ),
		);
	} else {
		$found = null;
		foreach ( $state['bills'] as $b ) {
			if ( $b['number'] === ( isset( $body['bill_number'] ) ? $body['bill_number'] : '' ) ) {
				$found = $b;
			}
		}
		if ( ! $found ) {
			$save();
			err( 404, 'NOT_FOUND', 'Bill not found.' );
		}
		$taken = points_for( $body['amount'] );
		$state['returns'][] = array( 'number' => $body['return_number'], 'ref' => $found['ref'], 'taken_back' => $taken, 'amount' => $body['amount'] );
		$response = array(
			'bill_number' => $found['number'], 'replayed' => false, 'returned_amount' => $body['amount'],
			'points_taken_back' => $taken, 'points_given_back' => 0, 'points_balance' => balance_of( $state, $found['ref'] ),
		);
	}
	$state['idem'][ $key ] = array( 'hash' => $hash, 'response' => $response );
	$save();
	send( 201, $response );
}

$save();
err( 404, 'NOT_FOUND', 'No such endpoint.' );
