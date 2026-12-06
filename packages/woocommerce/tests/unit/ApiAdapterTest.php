<?php
use Loyaltte_WC_Sdk\Http\TransportException;
use Loyaltte_WC_Sdk\Http\TransportInterface;
use PHPUnit\Framework\TestCase;

/** Fake transport: records requests, answers from a queue. */
final class FakeTransport implements TransportInterface {
	public $requests = array();
	public $answers  = array();

	public function send( string $method, string $url, array $headers, ?string $body, float $timeout ): array {
		$this->requests[] = compact( 'method', 'url', 'headers', 'body' );
		$answer           = array_shift( $this->answers );
		if ( $answer instanceof Throwable ) {
			throw $answer;
		}
		return $answer;
	}
}

final class ApiAdapterTest extends TestCase {

	const KEY = 'lyt_test_stub_0123456789abcdef';

	private function api( FakeTransport $t ) {
		return new Loyaltte_WC_Api( self::KEY, 'https://api.example.test', $t );
	}

	private function answer( $status, $body, $headers = array() ) {
		return array(
			'status'  => $status,
			'headers' => $headers,
			'body'    => json_encode( $body ),
		);
	}

	public function test_record_bill_sends_key_header_and_returns_body() {
		$t            = new FakeTransport();
		$t->answers[] = $this->answer(
			201,
			array(
				'points_earned' => 12,
				'replayed'      => false,
			)
		);
		$res          = $this->api( $t )->record_bill(
			array(
				'bill_number' => '1',
				'amount'      => '10.00',
				'store_id'    => 'x',
			),
			'wc-ab-order-1'
		);
		$this->assertTrue( $res['ok'] );
		$this->assertSame( 12, $res['body']['points_earned'] );
		$this->assertSame( 'POST', $t->requests[0]['method'] );
		$this->assertSame( 'https://api.example.test/v1/bills', $t->requests[0]['url'] );
		$this->assertContains( 'Idempotency-Key: wc-ab-order-1', $t->requests[0]['headers'] );
		$this->assertStringContainsString( '"amount":"10.00"', $t->requests[0]['body'] );
	}

	public function test_no_in_process_retries_one_request_per_call() {
		$t            = new FakeTransport();
		$t->answers[] = $this->answer(
			503,
			array(
				'error' => array(
					'code'    => 'X',
					'message' => 'down',
				),
			),
			array( 'retry-after' => '30' )
		);
		$res          = $this->api( $t )->record_bill(
			array(
				'bill_number' => '1',
				'amount'      => '10.00',
				'store_id'    => 'x',
			),
			'k'
		);
		$this->assertFalse( $res['ok'] );
		$this->assertSame( 503, $res['status'] );
		$this->assertSame( 30, $res['retry_after'] );
		$this->assertCount( 1, $t->requests );
	}

	public function test_error_mapping() {
		$t            = new FakeTransport();
		$t->answers[] = $this->answer(
			403,
			array(
				'error' => array(
					'code'      => 'FORBIDDEN',
					'message'   => 'no',
					'fields'    => array( 'scope' => 'bills:write' ),
					'requestId' => 'req_1',
				),
			)
		);
		$res          = $this->api( $t )->check_key();
		$this->assertSame( 403, $res['status'] );
		$this->assertSame( 'FORBIDDEN', $res['code'] );
		$this->assertSame( 'bills:write', $res['fields']['scope'] );
		$this->assertSame( 'req_1', $res['request_id'] );
	}

	public function test_network_failure_is_status_zero_and_has_no_key() {
		$t            = new FakeTransport();
		$t->answers[] = new TransportException( 'timeout talking to ' . self::KEY );
		$res          = $this->api( $t )->check_key();
		$this->assertSame( 0, $res['status'] );
		$this->assertStringNotContainsString( self::KEY, json_encode( $res ) );
	}

	public function test_float_amount_is_a_final_error_not_a_retry() {
		$t   = new FakeTransport();
		$res = $this->api( $t )->record_bill(
			array(
				'bill_number' => '1',
				'amount'      => 10.5,
				'store_id'    => 'x',
			),
			'k'
		);
		$this->assertSame( 400, $res['status'] );
		$this->assertCount( 0, $t->requests );
		$this->assertSame( 'fail', Loyaltte_WC_Retry::decide( $res['status'], $res['code'], $res['retry_after'], 1 )['action'] );
	}

	public function test_wrong_key_types_are_refused_without_a_request() {
		foreach ( array( 'lak_fake_publishable_key_0000', 'lps_fake_identify_secret_0000' ) as $key ) {
			$t   = new FakeTransport();
			$res = ( new Loyaltte_WC_Api( $key, 'https://api.example.test', $t ) )->check_key();
			$this->assertFalse( $res['ok'] );
			$this->assertCount( 0, $t->requests );
			$this->assertStringNotContainsString( $key, json_encode( $res ) );
		}
	}

	public function test_empty_key_and_debug_info() {
		$res = ( new Loyaltte_WC_Api( '' ) )->check_key();
		$this->assertSame( 'NO_KEY', $res['code'] );
		$this->assertStringNotContainsString( self::KEY, print_r( $this->api( new FakeTransport() ), true ) ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_print_r
	}

	public function test_lookup_uses_one_reference() {
		$t            = new FakeTransport();
		$t->answers[] = $this->answer( 200, array( 'found' => false ) );
		$this->api( $t )->lookup_customer( array( 'phone' => '9876543210' ) );
		$this->assertStringContainsString( '/v1/customers/lookup?phone=9876543210', $t->requests[0]['url'] );
	}
}
