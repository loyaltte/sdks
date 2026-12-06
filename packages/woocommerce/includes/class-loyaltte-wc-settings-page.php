<?php
/**
 * WooCommerce > Settings > Loyaltte.
 *
 * The secret key lives in its own option (not autoloaded) and is never printed
 * back: the page shows only its last four characters. WooCommerce's own save
 * routine is told to ignore the key field (is_option => false); this class
 * saves it after validating it.
 *
 * @package Loyaltte_For_WooCommerce
 */

defined( 'ABSPATH' ) || exit;

if ( ! class_exists( 'WC_Settings_Page' ) ) {
	return;
}

/**
 * Settings tab.
 */
class Loyaltte_WC_Settings_Page extends WC_Settings_Page {

	/**
	 * Constructor.
	 */
	public function __construct() {
		$this->id    = 'loyaltte';
		$this->label = __( 'Loyaltte', 'loyaltte-for-woocommerce' );
		parent::__construct();

		add_action( 'woocommerce_admin_field_loyaltte_secret', array( $this, 'render_secret_field' ) );
		add_action( 'woocommerce_admin_field_loyaltte_test', array( $this, 'render_test_field' ) );
		add_filter( 'woocommerce_admin_settings_sanitize_option_' . Loyaltte_WC_Options::WEB_KEY, array( $this, 'sanitize_web_key' ), 10, 2 );
		add_filter( 'woocommerce_admin_settings_sanitize_option_' . Loyaltte_WC_Options::STORE_ID, array( $this, 'sanitize_store_id' ), 10, 2 );
	}

	/**
	 * Field definitions for the (only) section.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	protected function get_settings_for_default_section() {
		$info   = Loyaltte_WC_Options::key_info();
		$stores = isset( $info['stores'] ) && is_array( $info['stores'] ) ? $info['stores'] : array();

		$store_field = array(
			'title'    => __( 'Store', 'loyaltte-for-woocommerce' ),
			'id'       => Loyaltte_WC_Options::STORE_ID,
			'desc_tip' => __( 'The Loyaltte store that online orders are recorded against.', 'loyaltte-for-woocommerce' ),
			'default'  => '',
		);
		if ( array() !== $stores ) {
			$options = array( '' => __( 'Choose a store', 'loyaltte-for-woocommerce' ) );
			foreach ( $stores as $store_id ) {
				$options[ $store_id ] = $store_id;
			}
			$store_field['type']    = 'select';
			$store_field['class']   = 'wc-enhanced-select';
			$store_field['options'] = $options;
		} else {
			$store_field['type'] = 'text';
			$store_field['desc'] = __( 'Run "Test connection" to list the stores this key can use.', 'loyaltte-for-woocommerce' );
		}

		return array(
			array(
				'title' => __( 'Connection', 'loyaltte-for-woocommerce' ),
				'type'  => 'title',
				'desc'  => __( 'Orders from this shop are recorded in Loyaltte as bills, so customers earn points. Make a secret key in Loyaltte under Settings > API keys with the permissions "Record bills and returns" and "Read customers".', 'loyaltte-for-woocommerce' ),
				'id'    => 'loyaltte_wc_connection',
			),
			array(
				'title'     => __( 'Secret key', 'loyaltte-for-woocommerce' ),
				'id'        => 'loyaltte_wc_secret_key_input',
				'type'      => 'loyaltte_secret',
				'is_option' => false,
			),
			array(
				'title'     => __( 'Connection', 'loyaltte-for-woocommerce' ),
				'id'        => 'loyaltte_wc_test',
				'type'      => 'loyaltte_test',
				'is_option' => false,
			),
			$store_field,
			array(
				'type' => 'sectionend',
				'id'   => 'loyaltte_wc_connection',
			),
			array(
				'title' => __( 'Orders', 'loyaltte-for-woocommerce' ),
				'type'  => 'title',
				'desc'  => __( 'Only orders in Indian rupees are recorded. Shipping is not counted toward points.', 'loyaltte-for-woocommerce' ),
				'id'    => 'loyaltte_wc_orders',
			),
			array(
				'title'    => __( 'Record a bill when an order is', 'loyaltte-for-woocommerce' ),
				'id'       => Loyaltte_WC_Options::STATUS,
				'type'     => 'select',
				'class'    => 'wc-enhanced-select',
				'default'  => 'completed',
				'options'  => array(
					'completed'  => __( 'Completed', 'loyaltte-for-woocommerce' ),
					'processing' => __( 'Processing (paid)', 'loyaltte-for-woocommerce' ),
				),
				'desc_tip' => __( 'Use Processing when you want points as soon as payment is received. Refunds take points back either way.', 'loyaltte-for-woocommerce' ),
			),
			array(
				'title'    => __( 'Identify the customer by', 'loyaltte-for-woocommerce' ),
				'id'       => Loyaltte_WC_Options::IDENTIFIER,
				'type'     => 'select',
				'class'    => 'wc-enhanced-select',
				'default'  => 'phone_email',
				'options'  => array(
					'phone_email' => __( 'Billing phone, then email', 'loyaltte-for-woocommerce' ),
					'email'       => __( 'Billing email only', 'loyaltte-for-woocommerce' ),
				),
				'desc_tip' => __( 'Indian numbers are tidied up (+91 or 0 in front is fine). If the phone is missing or not an Indian mobile, the email is used.', 'loyaltte-for-woocommerce' ),
			),
			array(
				'title'    => __( 'Points tab in My Account', 'loyaltte-for-woocommerce' ),
				'id'       => Loyaltte_WC_Options::POINTS_TAB,
				'type'     => 'checkbox',
				'default'  => 'no',
				'desc'     => __( 'Show customers their points under My Account > Points.', 'loyaltte-for-woocommerce' ),
				'desc_tip' => __( 'The tab finds the customer by their billing phone (or email), which shoppers can change in their account. Someone who types in another person\'s number would see that person\'s points balance. Switch it on only if that is acceptable for your shop.', 'loyaltte-for-woocommerce' ),
			),
			array(
				'type' => 'sectionend',
				'id'   => 'loyaltte_wc_orders',
			),
			array(
				'title' => __( 'Website tracking', 'loyaltte-for-woocommerce' ),
				'type'  => 'title',
				'desc'  => __( 'Optional. Adds the Loyaltte tracker to your shop pages (page views, products, carts). Visitors are not signed in to Loyaltte from the shop in this version: that needs a signature made on your server for each browser.', 'loyaltte-for-woocommerce' ),
				'id'    => 'loyaltte_wc_web',
			),
			array(
				'title'       => __( 'Website key', 'loyaltte-for-woocommerce' ),
				'id'          => Loyaltte_WC_Options::WEB_KEY,
				'type'        => 'text',
				'default'     => '',
				'placeholder' => 'lak_…',
				'css'         => 'min-width:300px;',
				'desc_tip'    => __( 'The publishable key (starts with lak_) from Settings > Website tracking in Loyaltte. Leave empty to switch tracking off.', 'loyaltte-for-woocommerce' ),
			),
			array(
				'type' => 'sectionend',
				'id'   => 'loyaltte_wc_web',
			),
			array(
				'title' => __( 'Diagnostics', 'loyaltte-for-woocommerce' ),
				'type'  => 'title',
				'id'    => 'loyaltte_wc_diag',
			),
			array(
				'title'   => __( 'Debug log', 'loyaltte-for-woocommerce' ),
				'id'      => Loyaltte_WC_Options::DEBUG,
				'type'    => 'checkbox',
				'default' => 'no',
				'desc'    => sprintf(
					/* translators: %s: link to WooCommerce logs */
					__( 'Write what the plugin does to the WooCommerce logs (source "loyaltte"). Keys, phone numbers and emails are never logged. %s', 'loyaltte-for-woocommerce' ),
					'<a href="' . esc_url( admin_url( 'admin.php?page=wc-status&tab=logs' ) ) . '">' . esc_html__( 'Open logs', 'loyaltte-for-woocommerce' ) . '</a>'
				),
			),
			array(
				'type' => 'sectionend',
				'id'   => 'loyaltte_wc_diag',
			),
		);
	}

	/**
	 * Save: first the key (validated), then the ordinary options.
	 *
	 * WooCommerce has already verified its nonce and the manage_woocommerce capability.
	 *
	 * @return void
	 */
	public function save() {
		$this->save_secret_key();
		parent::save();
	}

	/**
	 * Save a new key if one was typed, or remove it when asked.
	 *
	 * @return void
	 */
	private function save_secret_key() {
		// phpcs:disable WordPress.Security.NonceVerification.Missing -- WooCommerce verified the settings nonce before calling save().
		if ( ! empty( $_POST['loyaltte_wc_secret_key_remove'] ) ) {
			Loyaltte_WC_Options::save_secret_key( '' );
			delete_option( Loyaltte_WC_Options::STORE_ID );
			WC_Admin_Settings::add_message( __( 'The Loyaltte key was removed.', 'loyaltte-for-woocommerce' ) );
			return;
		}
		$typed = isset( $_POST['loyaltte_wc_secret_key_input'] ) ? trim( sanitize_text_field( wp_unslash( $_POST['loyaltte_wc_secret_key_input'] ) ) ) : '';
		// phpcs:enable WordPress.Security.NonceVerification.Missing
		if ( '' === $typed ) {
			return;
		}
		if ( Loyaltte_WC_Util::is_wrong_key_type( $typed ) ) {
			WC_Admin_Settings::add_error( __( 'That is a website or sign-in key. This box needs a secret server key (made under Settings > API keys in Loyaltte). The key was not saved.', 'loyaltte-for-woocommerce' ) );
			return;
		}
		if ( strlen( $typed ) < 16 || 1 !== preg_match( '/^[A-Za-z0-9_\-]+$/', $typed ) ) {
			WC_Admin_Settings::add_error( __( 'That does not look like a Loyaltte secret key. The key was not saved.', 'loyaltte-for-woocommerce' ) );
			return;
		}

		$res = ( new Loyaltte_WC_Api( $typed ) )->check_key();
		if ( $res['ok'] ) {
			Loyaltte_WC_Options::save_secret_key( $typed );
			delete_option( Loyaltte_WC_Options::STORE_ID );
			Loyaltte_WC_Options::save_key_info( $res['body'] );
			$info = Loyaltte_WC_Options::key_info();
			WC_Admin_Settings::add_message(
				sprintf(
					/* translators: 1: account name, 2: live or test */
					__( 'Connected to %1$s (%2$s mode).', 'loyaltte-for-woocommerce' ),
					$info['account_name'],
					'live' === $info['mode'] ? __( 'live', 'loyaltte-for-woocommerce' ) : __( 'test', 'loyaltte-for-woocommerce' )
				)
			);
			return;
		}
		// Keep a key Loyaltte could not check only when it was a network problem, so a flaky moment does not lose it.
		if ( 0 === $res['status'] ) {
			Loyaltte_WC_Options::save_secret_key( $typed );
		}
		WC_Admin_Settings::add_error(
			sprintf(
				/* translators: %s: the reason */
				__( 'The key was not accepted: %s', 'loyaltte-for-woocommerce' ),
				Loyaltte_WC_Jobs::describe_failure( $res )
			)
		);
	}

	/**
	 * Only a publishable key (lak_…) may go in the website key box.
	 *
	 * @param mixed                $value  New value.
	 * @param array<string,string> $option Field definition.
	 * @return string
	 */
	public function sanitize_web_key( $value, $option ) {
		$value = trim( sanitize_text_field( (string) $value ) );
		if ( '' === $value ) {
			return '';
		}
		if ( 1 !== preg_match( '/^lak_[A-Za-z0-9_\-]{8,}$/', $value ) ) {
			WC_Admin_Settings::add_error( __( 'The website key must be a publishable key that starts with lak_. It was not saved.', 'loyaltte-for-woocommerce' ) );
			return (string) get_option( $option['id'], '' );
		}
		return $value;
	}

	/**
	 * A store id must be a UUID, and one of the key's stores when those are known.
	 *
	 * @param mixed                $value  New value.
	 * @param array<string,string> $option Field definition.
	 * @return string
	 */
	public function sanitize_store_id( $value, $option ) {
		$value = strtolower( trim( sanitize_text_field( (string) $value ) ) );
		if ( '' === $value ) {
			return '';
		}
		$info   = Loyaltte_WC_Options::key_info();
		$stores = isset( $info['stores'] ) && is_array( $info['stores'] ) ? array_map( 'strtolower', $info['stores'] ) : array();
		if ( 1 !== preg_match( '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $value ) || ( array() !== $stores && ! in_array( $value, $stores, true ) ) ) {
			WC_Admin_Settings::add_error( __( 'That is not one of this key\'s stores. The store was not changed.', 'loyaltte-for-woocommerce' ) );
			return (string) get_option( $option['id'], '' );
		}
		return $value;
	}

	/**
	 * Draw the secret key row: "Saved, ends in …abcd" with Replace, never the key.
	 *
	 * @param array<string,mixed> $field Field definition.
	 * @return void
	 */
	public function render_secret_field( $field ) {
		$tail  = Loyaltte_WC_Util::key_tail( Loyaltte_WC_Options::secret_key() );
		$saved = '' !== Loyaltte_WC_Options::secret_key();
		?>
		<tr valign="top">
			<th scope="row" class="titledesc">
				<label for="<?php echo esc_attr( $field['id'] ); ?>"><?php echo esc_html( $field['title'] ); ?></label>
			</th>
			<td class="forminp">
				<?php if ( $saved ) : ?>
					<span id="loyaltte-key-saved">
						<code>
							<?php
							/* translators: %s: last four characters of the key */
							echo esc_html( '' !== $tail ? sprintf( __( 'Saved, ends in …%s', 'loyaltte-for-woocommerce' ), $tail ) : __( 'Saved', 'loyaltte-for-woocommerce' ) );
							?>
						</code>
						<button type="button" class="button button-small" id="loyaltte-replace-key"><?php esc_html_e( 'Replace', 'loyaltte-for-woocommerce' ); ?></button>
					</span>
				<?php endif; ?>
				<span id="loyaltte-key-edit" class="<?php echo $saved ? 'hidden' : ''; ?>">
					<input type="password" id="<?php echo esc_attr( $field['id'] ); ?>" name="<?php echo esc_attr( $field['id'] ); ?>" value="" autocomplete="new-password" spellcheck="false" style="min-width:300px;" placeholder="<?php echo esc_attr__( 'Paste the secret key', 'loyaltte-for-woocommerce' ); ?>" />
				</span>
				<p class="description"><?php esc_html_e( 'Used only from this server. It is stored privately and never shown again. Website (lak_) and sign-in (lps_) keys are refused.', 'loyaltte-for-woocommerce' ); ?></p>
				<?php if ( $saved ) : ?>
					<p class="description">
						<label><input type="checkbox" name="loyaltte_wc_secret_key_remove" value="1" /> <?php esc_html_e( 'Remove the saved key', 'loyaltte-for-woocommerce' ); ?></label>
					</p>
				<?php endif; ?>
			</td>
		</tr>
		<?php
	}

	/**
	 * Draw the connection status and the "Test connection" button.
	 *
	 * @param array<string,mixed> $field Field definition.
	 * @return void
	 */
	public function render_test_field( $field ) {
		$info = Loyaltte_WC_Options::key_info();
		?>
		<tr valign="top">
			<th scope="row" class="titledesc"><?php echo esc_html( $field['title'] ); ?></th>
			<td class="forminp">
				<button type="button" class="button" id="loyaltte-test-connection" <?php disabled( '' === Loyaltte_WC_Options::secret_key() ); ?>><?php esc_html_e( 'Test connection', 'loyaltte-for-woocommerce' ); ?></button>
				<span class="spinner" id="loyaltte-test-spinner" style="float:none;"></span>
				<div id="loyaltte-test-result" aria-live="polite">
					<?php if ( array() !== $info && '' !== Loyaltte_WC_Options::secret_key() ) : ?>
						<?php self::render_key_info( $info ); ?>
					<?php elseif ( '' === Loyaltte_WC_Options::secret_key() ) : ?>
						<p class="description"><?php esc_html_e( 'Save a secret key first, then test it here.', 'loyaltte-for-woocommerce' ); ?></p>
					<?php endif; ?>
				</div>
			</td>
		</tr>
		<?php
	}

	/**
	 * Draw the cached key details (also built in JS after a live test).
	 *
	 * @param array<string,mixed> $info Cached key info.
	 * @return void
	 */
	private static function render_key_info( array $info ) {
		$scopes = isset( $info['scopes'] ) ? (array) $info['scopes'] : array();
		?>
		<div class="notice notice-success inline" style="margin:8px 0 0;">
			<p>
				<strong>
					<?php
					echo esc_html(
						sprintf(
							/* translators: %s: account name */
							__( 'Connected to %s', 'loyaltte-for-woocommerce' ),
							isset( $info['account_name'] ) ? $info['account_name'] : ''
						)
					);
					?>
				</strong>
				<mark class="order-status <?php echo isset( $info['mode'] ) && 'live' === $info['mode'] ? 'status-completed' : 'status-on-hold'; ?>"><span><?php echo isset( $info['mode'] ) && 'live' === $info['mode'] ? esc_html__( 'Live', 'loyaltte-for-woocommerce' ) : esc_html__( 'Test mode', 'loyaltte-for-woocommerce' ); ?></span></mark>
			</p>
			<p><?php esc_html_e( 'Permissions:', 'loyaltte-for-woocommerce' ); ?> <?php echo esc_html( implode( ', ', $scopes ) ); ?></p>
			<p>
				<?php
				echo esc_html(
					sprintf(
						/* translators: %d: number of stores */
						_n( '%d store available', '%d stores available', count( (array) $info['stores'] ), 'loyaltte-for-woocommerce' ),
						count( (array) $info['stores'] )
					)
				);
				?>
			</p>
		</div>
		<?php
		foreach ( Loyaltte_WC_Admin::key_warnings( $info ) as $warning ) {
			echo '<div class="notice notice-warning inline" style="margin:8px 0 0;"><p>' . esc_html( $warning ) . '</p></div>';
		}
	}
}
