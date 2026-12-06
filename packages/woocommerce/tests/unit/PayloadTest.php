<?php
use PHPUnit\Framework\TestCase;

final class PayloadTest extends TestCase {

	const STORE = '8a2d4e6f-1b3c-4d5e-8f70-9a1b2c3d4e5f';
	const NOW   = 1794000000;

	private function snap( array $over = array() ) {
		return array_merge(
			array(
				'number'      => '1042',
				'total'       => '1250.00',
				'shipping'    => '50.00',
				'phone'       => '+91 98765 43210',
				'email'       => 'asha@example.com',
				'occurred_at' => gmdate( 'c', self::NOW - 3600 ),
				'occurred_ts' => self::NOW - 3600,
				'lines'       => array(
					array(
						'sku'      => 'KV-BS-118',
						'name'     => 'Cotton bedsheet',
						'quantity' => 1,
						'amount'   => 900.0,
						'category' => 'Bedding',
					),
					array(
						'sku'      => '',
						'name'     => 'Pillow',
						'quantity' => 2,
						'amount'   => 300.5,
						'category' => '',
					),
				),
			),
			$over
		);
	}

	public function test_bill_amount_excludes_shipping_and_is_a_string() {
		$p = Loyaltte_WC_Payload::bill( $this->snap(), self::STORE, 'phone_email', self::NOW );
		$this->assertSame( '1200.00', $p['amount'] );
		$this->assertSame( '1042', $p['bill_number'] );
		$this->assertSame( self::STORE, $p['store_id'] );
		$this->assertSame( array( 'phone' => '9876543210' ), $p['customer'] );
		$this->assertSame( gmdate( 'c', self::NOW - 3600 ), $p['occurred_at'] );
	}

	public function test_bill_lines() {
		$p = Loyaltte_WC_Payload::bill( $this->snap(), self::STORE, 'phone_email', self::NOW );
		$this->assertSame(
			array(
				array(
					'name'     => 'Cotton bedsheet',
					'amount'   => '900.00',
					'quantity' => '1',
					'sku'      => 'KV-BS-118',
					'category' => 'Bedding',
				),
				array(
					'name'     => 'Pillow',
					'amount'   => '300.50',
					'quantity' => '2',
				),
			),
			$p['items']
		);
		$this->assertIsString( $p['items'][0]['amount'] );
	}

	public function test_bill_is_json_encodable_without_floats() {
		$json = json_encode( Loyaltte_WC_Payload::bill( $this->snap(), self::STORE, 'phone_email', self::NOW ) );
		$this->assertStringContainsString( '"amount":"1200.00"', $json );
		$this->assertDoesNotMatchRegularExpression( '/"amount":\d/', $json );
	}

	public function test_zero_goods_total_records_nothing() {
		$this->assertNull( Loyaltte_WC_Payload::bill( $this->snap( array( 'total' => '50.00' ) ), self::STORE, 'phone_email', self::NOW ) );
		$this->assertNull( Loyaltte_WC_Payload::bill( $this->snap( array( 'total' => '0' ) ), self::STORE, 'phone_email', self::NOW ) );
		$this->assertNull( Loyaltte_WC_Payload::bill( $this->snap( array( 'total' => 'x' ) ), self::STORE, 'phone_email', self::NOW ) );
	}

	public function test_old_orders_omit_occurred_at_and_future_ones_too() {
		$old = Loyaltte_WC_Payload::bill( $this->snap( array( 'occurred_ts' => self::NOW - 8 * 86400 ) ), self::STORE, 'phone_email', self::NOW );
		$this->assertArrayNotHasKey( 'occurred_at', $old );
		$future = Loyaltte_WC_Payload::bill( $this->snap( array( 'occurred_ts' => self::NOW + 3600 ) ), self::STORE, 'phone_email', self::NOW );
		$this->assertArrayNotHasKey( 'occurred_at', $future );
		$retry = Loyaltte_WC_Payload::bill( $this->snap(), self::STORE, 'phone_email', self::NOW, false );
		$this->assertArrayNotHasKey( 'occurred_at', $retry );
	}

	public function test_customer_falls_back_to_email_or_walk_in() {
		$p = Loyaltte_WC_Payload::bill( $this->snap( array( 'phone' => '12345' ) ), self::STORE, 'phone_email', self::NOW );
		$this->assertSame( array( 'email' => 'asha@example.com' ), $p['customer'] );
		$p = Loyaltte_WC_Payload::bill(
			$this->snap(
				array(
					'phone' => '',
					'email' => '',
				)
			),
			self::STORE,
			'phone_email',
			self::NOW
		);
		$this->assertArrayNotHasKey( 'customer', $p );
	}

	public function test_same_snapshot_gives_identical_body() {
		$a = Loyaltte_WC_Payload::bill( $this->snap(), self::STORE, 'phone_email', self::NOW );
		$b = Loyaltte_WC_Payload::bill( $this->snap(), self::STORE, 'phone_email', self::NOW + 600 );
		$this->assertSame( $a, $b, 'a retry minutes later must send the same body or the key would conflict' );
	}

	public function test_full_return() {
		$p = Loyaltte_WC_Payload::return_(
			'1042',
			'1042-R9',
			array(
				'amount'   => '1250.00',
				'shipping' => '50.00',
			)
		);
		$this->assertSame(
			array(
				'bill_number'   => '1042',
				'return_number' => '1042-R9',
				'amount'        => '1200.00',
			),
			$p
		);
	}

	public function test_partial_return_and_shipping_only_refund() {
		$p = Loyaltte_WC_Payload::return_(
			'1042',
			'1042-R10',
			array(
				'amount'   => 300.5,
				'shipping' => 0,
			)
		);
		$this->assertSame( '300.50', $p['amount'] );
		$this->assertNull(
			Loyaltte_WC_Payload::return_(
				'1042',
				'1042-R11',
				array(
					'amount'   => '50.00',
					'shipping' => '50.00',
				)
			)
		);
		$this->assertNull( Loyaltte_WC_Payload::return_( '1042', '1042-R12', array( 'amount' => 'x' ) ) );
	}

	public function test_refund_amounts_may_arrive_negative() {
		$p = Loyaltte_WC_Payload::return_(
			'1',
			'1-R1',
			array(
				'amount'   => '-100.00',
				'shipping' => '-0.00',
			)
		);
		$this->assertSame( '100.00', $p['amount'] );
	}
}
