<?php
use PHPUnit\Framework\TestCase;

final class UtilTest extends TestCase {

	/** @dataProvider amounts */
	public function test_format_amount( $in, $out ) {
		$this->assertSame( $out, Loyaltte_WC_Util::format_amount( $in ) );
	}

	public function amounts() {
		return array(
			array( '1234.5', '1234.50' ),
			array( 1234, '1234.00' ),
			array( 0.1 + 0.2, '0.30' ),
			array( '19.995', '20.00' ),
			array( '1049.999', '1050.00' ),
			array( '0', '0.00' ),
			array( ' 12.1 ', '12.10' ),
			array( 'abc', null ),
			array( '', null ),
			array( null, null ),
			array( '-5.5', '-5.50' ),
		);
	}

	public function test_paise_round_trip_never_drifts() {
		$sum = 0;
		foreach ( array( '0.10', '0.20', '0.30' ) as $v ) {
			$sum += Loyaltte_WC_Util::to_paise( $v );
		}
		$this->assertSame( '0.60', Loyaltte_WC_Util::from_paise( $sum ) );
	}

	/** @dataProvider quantities */
	public function test_format_quantity( $in, $out ) {
		$this->assertSame( $out, Loyaltte_WC_Util::format_quantity( $in ) );
	}

	public function quantities() {
		return array( array( 2, '2' ), array( '3', '3' ), array( 1.5, '1.5' ), array( 0, '1' ), array( 'x', '1' ), array( 0.25, '0.25' ) );
	}

	/** @dataProvider phones */
	public function test_normalise_phone( $in, $out ) {
		$this->assertSame( $out, Loyaltte_WC_Util::normalise_phone( $in ) );
	}

	public function phones() {
		return array(
			array( '9876543210', '9876543210' ),
			array( '+91 98765 43210', '9876543210' ),
			array( '+91-9876543210', '9876543210' ),
			array( '919876543210', '9876543210' ),
			array( '09876543210', '9876543210' ),
			array( '(098) 7654-3210', '9876543210' ),
			array( '0091 9876543210', null ),
			array( '1234567890', null ),
			array( '98765', null ),
			array( '+44 7700 900123', null ),
			array( '', null ),
			array( null, null ),
			array( array( '9876543210' ), null ),
		);
	}

	public function test_customer_ref_phone_then_email() {
		$this->assertSame( array( 'phone' => '9876543210' ), Loyaltte_WC_Util::customer_ref( 'phone_email', '+91 98765 43210', 'a@b.com' ) );
		$this->assertSame( array( 'email' => 'a@b.com' ), Loyaltte_WC_Util::customer_ref( 'phone_email', 'garbage', 'a@b.com' ) );
		$this->assertSame( array( 'email' => 'a@b.com' ), Loyaltte_WC_Util::customer_ref( 'email', '9876543210', 'a@b.com' ) );
		$this->assertNull( Loyaltte_WC_Util::customer_ref( 'phone_email', '', '' ) );
		$this->assertNull( Loyaltte_WC_Util::customer_ref( 'email', '9876543210', 'not-an-email' ) );
	}

	public function test_site_id_is_stable_and_short() {
		$a = Loyaltte_WC_Util::make_site_id( 'https://shop.example.com/', 'salt' );
		$this->assertSame( $a, Loyaltte_WC_Util::make_site_id( 'HTTPS://shop.example.com', 'salt' ) );
		$this->assertNotSame( $a, Loyaltte_WC_Util::make_site_id( 'https://shop.example.com', 'other' ) );
		$this->assertMatchesRegularExpression( '/^[0-9a-f]{8}$/', $a );
	}

	public function test_idempotency_keys() {
		$this->assertSame( 'wc-ab12cd34-order-77', Loyaltte_WC_Util::bill_key( 'ab12cd34', 77 ) );
		$this->assertSame( 'wc-ab12cd34-refund-91', Loyaltte_WC_Util::return_key( 'ab12cd34', '91' ) );
		$this->assertLessThanOrEqual( 255, strlen( Loyaltte_WC_Util::bill_key( 'ab12cd34', PHP_INT_MAX ) ) );
	}

	public function test_masks_never_leave_the_full_value() {
		$this->assertSame( '********10', Loyaltte_WC_Util::mask_phone( '9876543210' ) );
		$this->assertSame( '***', Loyaltte_WC_Util::mask_phone( '12' ) );
		$this->assertSame( 'a***@e***.com', Loyaltte_WC_Util::mask_email( 'asha@example.com' ) );
		$this->assertSame( '***', Loyaltte_WC_Util::mask_email( 'nonsense' ) );
		$this->assertSame( 'wxyz', Loyaltte_WC_Util::key_tail( 'lyt_test_stub_abcdwxyz' ) );
		$this->assertSame( '', Loyaltte_WC_Util::key_tail( 'short' ) );
	}

	public function test_scrub_removes_keys_emails_phones_and_tags() {
		$text = 'Bad key lyt_live_SECRET123 for asha@example.com phone +91 98765 43210 and 9876543210 <b>x</b>';
		$out  = Loyaltte_WC_Util::scrub( $text );
		$this->assertStringNotContainsString( 'SECRET123', $out );
		$this->assertStringNotContainsString( 'example.com', $out );
		$this->assertStringNotContainsString( '98765', $out );
		$this->assertStringNotContainsString( '<b>', $out );
		$this->assertStringContainsString( '[key]', $out );
		$this->assertSame( 20, strlen( Loyaltte_WC_Util::scrub( str_repeat( 'a', 100 ), 20 ) ) - 2 );
	}

	public function test_wrong_key_types() {
		$this->assertTrue( Loyaltte_WC_Util::is_wrong_key_type( 'lak_abc' ) );
		$this->assertTrue( Loyaltte_WC_Util::is_wrong_key_type( 'lps_abc' ) );
		$this->assertFalse( Loyaltte_WC_Util::is_wrong_key_type( 'lyt_live_abc' ) );
	}
}
