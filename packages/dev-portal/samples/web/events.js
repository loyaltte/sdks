// region events
// Page views are sent for you. The rest is one call each.
loyaltte.productViewed({ id: "K-1029", name: "Teak sofa", price: 24999, currency: "INR" });
loyaltte.cartUpdated({ value: 24999, currency: "INR", items: [{ id: "K-1029", quantity: 1, price: 24999 }] });
loyaltte.checkoutStarted({ value: 24999, currency: "INR" });
loyaltte.track("coupon_applied", { code: "DIWALI" });
// endregion
