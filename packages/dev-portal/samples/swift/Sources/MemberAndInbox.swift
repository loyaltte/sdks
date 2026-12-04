import LoyaltteSDK

// region member
func showMemberCard() async throws {
    let card = try await Loyaltte.member() // the customer must be signed in
    print(card.pointsBalance, card.tierName ?? "-", card.memberCode ?? "-")
    // draw card.qr?.payload as a QR code; ask again after card.qr?.refreshAfter
}
// endregion

// region inbox
func showInbox() async throws {
    let inbox = try await Loyaltte.inbox() // newest first
    if let cursor = inbox.nextPageCursor {
        let next = try await Loyaltte.inbox(before: cursor)
        print(next.messages.count)
    }
    try await Loyaltte.markRead(inbox.messages.map(\.id))
}
// endregion

// region completion
func memberWithCompletion() {
    Loyaltte.member { result in // every async method has a completion form, called on the main queue
        switch result {
        case .success(let card): print(card.pointsBalance)
        case .failure(let error): print(error.code)
        }
    }
}
// endregion
