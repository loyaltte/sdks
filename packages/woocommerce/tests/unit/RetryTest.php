<?php
use PHPUnit\Framework\TestCase;

final class RetryTest extends TestCase {

	public function test_success_is_done() {
		foreach ( array( 200, 201 ) as $status ) {
			$this->assertSame( 'done', Loyaltte_WC_Retry::decide( $status, '', null, 1 )['action'] );
		}
	}

	/** @dataProvider retryable */
	public function test_retry_statuses( $status ) {
		$this->assertSame( 'retry', Loyaltte_WC_Retry::decide( $status, '', null, 1 )['action'] );
	}

	public function retryable() {
		return array( array( 0 ), array( 408 ), array( 425 ), array( 429 ), array( 500 ), array( 502 ), array( 503 ), array( 504 ) );
	}

	/** @dataProvider final_statuses */
	public function test_final_statuses( $status, $code ) {
		$this->assertSame( 'fail', Loyaltte_WC_Retry::decide( $status, $code, null, 1 )['action'] );
	}

	public function final_statuses() {
		return array(
			array( 400, 'VALIDATION_ERROR' ),
			array( 401, '' ),
			array( 403, '' ),
			array( 404, '' ),
			array( 409, 'IDEMPOTENCY_CONFLICT' ),
			array( 409, 'INSUFFICIENT_POINTS' ),
			array( 413, '' ),
			array( 422, '' ),
		);
	}

	public function test_409_in_progress_is_retried() {
		$this->assertSame( 'retry', Loyaltte_WC_Retry::decide( 409, 'IDEMPOTENCY_IN_PROGRESS', null, 1 )['action'] );
	}

	public function test_gives_up_after_eight_attempts() {
		$this->assertSame( 'retry', Loyaltte_WC_Retry::decide( 503, '', null, 7 )['action'] );
		$this->assertSame( 'fail', Loyaltte_WC_Retry::decide( 503, '', null, 8 )['action'] );
	}

	public function test_retry_after_is_honoured_and_capped() {
		$this->assertSame( 120, Loyaltte_WC_Retry::decide( 429, '', 120, 1 )['delay'] );
		$this->assertSame( 3600, Loyaltte_WC_Retry::decide( 429, '', 99999, 1 )['delay'] );
	}

	public function test_backoff_grows_and_has_bounds() {
		$this->assertSame( 60, Loyaltte_WC_Retry::delay( 1, null, 1.0 ) );
		$this->assertSame( 30, Loyaltte_WC_Retry::delay( 1, null, 0.0 ) );
		$this->assertSame( 120, Loyaltte_WC_Retry::delay( 2, null, 1.0 ) );
		$this->assertSame( 3600, Loyaltte_WC_Retry::delay( 20, null, 1.0 ) );
		$this->assertGreaterThanOrEqual( 1, Loyaltte_WC_Retry::delay( 1, null, -5 ) );
	}
}
