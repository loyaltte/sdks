import LoyaltteSDK

// region consent
func privacyChoices() async throws {
    try await Loyaltte.setChannelConsent([.sms: false, .email: false]) // the customer's own choice; needs identify
    await Loyaltte.setPushEnabled(false) // pushes to this install off (works offline)
    await Loyaltte.optOut() // pushes off AND no events collected; the queue is deleted
    await Loyaltte.optIn()
}
// endregion

// region delegate
final class LoyaltteEvents: LoyaltteDelegate {
    func loyaltte(didFail error: LoyaltteError) { /* a call was refused or an event dropped */ }
    func loyaltte(pausedStateChanged reason: LoyaltteStopReason, isPaused: Bool) { /* .invalidKey, .eventsOff, .pushOff, .optedOut */ }
    func loyaltteSessionEnded() { /* ask your server for a new signature and identify again */ }
    func loyaltte(unsupportedVersion minimum: String?) { /* update the SDK; it keeps working */ }
}

let eventsDelegate = LoyaltteEvents()

func listen() {
    Loyaltte.delegate = eventsDelegate // held weakly: keep your own reference
}
// endregion
