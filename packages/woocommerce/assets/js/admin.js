/* Loyaltte for WooCommerce: admin script. Plain JavaScript, no dependencies. */
( function () {
	'use strict';

	var cfg = window.loyalttteWc;
	if ( ! cfg ) {
		return;
	}

	function post( action, data ) {
		var body = new URLSearchParams();
		body.append( 'action', action );
		body.append( 'nonce', cfg.nonce );
		Object.keys( data || {} ).forEach( function ( key ) {
			body.append( key, data[ key ] );
		} );
		return fetch( cfg.ajaxUrl, { method: 'POST', credentials: 'same-origin', body: body } ).then( function ( res ) {
			return res.json();
		} );
	}

	function el( tag, className, text ) {
		var node = document.createElement( tag );
		if ( className ) {
			node.className = className;
		}
		if ( text !== undefined ) {
			node.textContent = text;
		}
		return node;
	}

	function notice( type, children ) {
		var box = el( 'div', 'notice notice-' + type + ' inline' );
		box.style.margin = '8px 0 0';
		children.forEach( function ( child ) {
			var p = el( 'p' );
			if ( typeof child === 'string' ) {
				p.textContent = child;
			} else {
				child.forEach( function ( part ) {
					p.appendChild( typeof part === 'string' ? document.createTextNode( part ) : part );
				} );
			}
			box.appendChild( p );
		} );
		return box;
	}

	// Settings: replace the saved key.
	var replace = document.getElementById( 'loyaltte-replace-key' );
	if ( replace ) {
		replace.addEventListener( 'click', function () {
			document.getElementById( 'loyaltte-key-edit' ).classList.remove( 'hidden' );
			document.getElementById( 'loyaltte-key-saved' ).style.display = 'none';
			document.getElementById( 'loyaltte_wc_secret_key_input' ).focus();
		} );
	}

	// Settings: test connection. Built with textContent, so nothing from the answer is parsed as HTML.
	var test = document.getElementById( 'loyaltte-test-connection' );
	if ( test ) {
		test.addEventListener( 'click', function () {
			var out = document.getElementById( 'loyaltte-test-result' );
			var spinner = document.getElementById( 'loyaltte-test-spinner' );
			test.disabled = true;
			spinner.classList.add( 'is-active' );
			out.textContent = cfg.i18n.testing;
			post( 'loyaltte_wc_test_connection' ).then( function ( json ) {
				out.textContent = '';
				if ( ! json.success ) {
					out.appendChild( notice( 'error', [ ( json.data && json.data.message ) || cfg.i18n.failed ] ) );
					return;
				}
				var d = json.data;
				var mark = el( 'mark', 'order-status ' + ( d.mode === 'live' ? 'status-completed' : 'status-on-hold' ) );
				mark.appendChild( el( 'span', '', d.mode === 'live' ? cfg.i18n.live : cfg.i18n.test ) );
				var strong = el( 'strong', '', cfg.i18n.connected + ' ' + d.account );
				out.appendChild( notice( 'success', [
					[ strong, ' ', mark ],
					cfg.i18n.permissions + ' ' + d.scopes.join( ', ' ),
					cfg.i18n.stores + ' ' + d.stores.length + ' ' + ( d.stores.length ? '(' + cfg.i18n.reload + ')' : '' )
				] ) );
				d.warnings.forEach( function ( w ) {
					out.appendChild( notice( 'warning', [ w ] ) );
				} );
			} ).catch( function () {
				out.textContent = '';
				out.appendChild( notice( 'error', [ cfg.i18n.failed ] ) );
			} ).then( function () {
				test.disabled = false;
				spinner.classList.remove( 'is-active' );
			} );
		} );
	}

	// Order screen: Retry now.
	var retry = document.getElementById( 'loyaltte-retry' );
	if ( retry ) {
		retry.addEventListener( 'click', function () {
			var result = document.getElementById( 'loyaltte-retry-result' );
			var spinner = document.getElementById( 'loyaltte-retry-spinner' );
			retry.disabled = true;
			spinner.classList.add( 'is-active' );
			post( 'loyaltte_wc_retry', { order_id: retry.getAttribute( 'data-order' ) } ).then( function ( json ) {
				spinner.classList.remove( 'is-active' );
				if ( json.success ) {
					result.textContent = cfg.i18n.retrying;
					window.setTimeout( function () {
						window.location.reload();
					}, 800 );
				} else {
					retry.disabled = false;
					result.textContent = ( json.data && json.data.message ) || cfg.i18n.failed;
				}
			} ).catch( function () {
				retry.disabled = false;
				spinner.classList.remove( 'is-active' );
				result.textContent = cfg.i18n.failed;
			} );
		} );
	}
}() );
