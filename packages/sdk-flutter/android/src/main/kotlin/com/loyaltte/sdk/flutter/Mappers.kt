package com.loyaltte.sdk.flutter

import com.loyaltte.sdk.Consent
import com.loyaltte.sdk.IdentifyResult
import com.loyaltte.sdk.Inbox
import com.loyaltte.sdk.InboxMessage
import com.loyaltte.sdk.LoyaltteNotification
import com.loyaltte.sdk.Member
import com.loyaltte.sdk.PausedReason

internal fun IdentifyResult.toWire() = WireIdentifyResult(signedIn = signedIn, firstName = firstName, sessionExpiresAt = sessionExpiresAt)

internal fun LoyaltteNotification.toWire(links: LinkPolicy) = WireNotification(
    messageId = messageId,
    deepLink = links.safe(deepLink),
    imageUrl = links.image(imageUrl),
    buttons = buttons.map { WireNotificationButton(it.id, it.label, links.safe(it.deepLink) ?: "") },
    silent = silent,
    data = data,
)

internal fun InboxMessage.toWire(links: LinkPolicy) = WireInboxMessage(
    id = id, title = title, body = body, imageUrl = links.image(imageUrl), deepLink = links.safe(deepLink),
    data = data, messageId = messageId, createdAt = createdAt, read = read,
)

internal fun Inbox.toWire(links: LinkPolicy) = WireInbox(
    messages = messages.map { it.toWire(links) },
    unread = unread.toLong(),
    more = more,
    // the next page is read "before" the last message's timestamp
    nextPageCursor = if (more) messages.lastOrNull()?.createdAt else null,
)

@Suppress("UNCHECKED_CAST")
internal fun Member.toWire() = WireMember(
    firstName = firstName,
    pointsBalance = pointsBalance.toLong(),
    pointsValue = pointsValue,
    currency = currency,
    pointsExpiringSoon = pointsExpiringSoon?.toLong(),
    tierName = tier?.name,
    memberCode = memberCode,
    qrPayload = qrPayload,
    qrExpiresAt = qrExpiresAt,
    qrRefreshAfter = qrRefreshAfter,
    rewards = rewards as List<Map<String, Any?>>,
    vouchers = vouchers as List<Map<String, Any?>>,
    sessionExpiresAt = sessionExpiresAt,
)

internal fun Consent.toWire() = WireConsent(
    pushOptedOut = push?.optedOut,
    pushReachable = push?.reachable,
    channels = channels.map { WireChannelConsent(it.channel, it.subscribed, it.status) },
)

internal fun PausedReason.wire(): String = when (this) {
    PausedReason.INVALID_KEY -> "invalidKey"
    PausedReason.EVENTS_OFF -> "eventsOff"
    PausedReason.PUSH_OFF -> "pushOff"
    PausedReason.OPTED_OUT -> "optedOut"
}
