package docs

import com.loyaltte.sdk.Loyaltte

// region member
suspend fun showMemberCard() {
    val card = Loyaltte.member() // the customer must be signed in
    println("${card.pointsBalance} points, tier ${card.tier?.name}, code ${card.memberCode}")
    // draw card.qrPayload as a QR code; call member() again after card.qrRefreshAfter
}
// endregion

// region inbox
suspend fun showInbox() {
    val inbox = Loyaltte.inbox() // newest first
    if (inbox.more) {
        val nextPage = Loyaltte.inbox(before = inbox.messages.last().createdAt)
        println(nextPage.messages.size)
    }
    Loyaltte.markRead(inbox.messages.map { it.id })
}
// endregion
