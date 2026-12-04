import LoyaltteSDK

struct SignedIn {
    let signature: String
    let timestamp: Int
}

/// Your own endpoint: it signs "<customerId>:<timestamp>:<installId>" with the identify secret.
protocol MyApi {
    func signLoyaltteIdentity(customerId: String, installId: String) async throws -> SignedIn
}

// region sign-in
func signCustomerIn(api: MyApi, customerId: String) async throws -> Bool {
    guard let install = Loyaltte.installId else { return false } // nil until configure has run
    let signed = try await api.signLoyaltteIdentity(customerId: customerId, installId: install)
    do {
        let result = try await Loyaltte.identify(
            customerId: customerId, signature: signed.signature, timestamp: signed.timestamp)
        return result.isSignedIn // .notMember: not in the programme
    } catch let error as LoyaltteError {
        switch error {
        case .forbidden, .noConnection: return false // bad or stale signature; sign-in is online-only
        default: throw error
        }
    }
}
// endregion

// region sign-out
func signCustomerOut() async {
    await Loyaltte.signOut() // the device forgets at once, even offline
}
// endregion
