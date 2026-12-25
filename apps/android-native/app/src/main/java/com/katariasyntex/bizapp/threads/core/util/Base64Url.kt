package com.katariasyntex.bizapp.threads.core.util

private const val ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"

/** URL-safe base64 without padding, matching the server's claimSecret format. */
fun base64UrlNoPad(bytes: ByteArray): String {
    val out = StringBuilder((bytes.size * 4 + 2) / 3)
    var i = 0
    while (i < bytes.size) {
        val b0 = bytes[i].toInt() and 0xFF
        val b1 = if (i + 1 < bytes.size) bytes[i + 1].toInt() and 0xFF else 0
        val b2 = if (i + 2 < bytes.size) bytes[i + 2].toInt() and 0xFF else 0
        out.append(ALPHABET[b0 shr 2])
        out.append(ALPHABET[((b0 and 0x03) shl 4) or (b1 shr 4)])
        if (i + 1 < bytes.size) out.append(ALPHABET[((b1 and 0x0F) shl 2) or (b2 shr 6)])
        if (i + 2 < bytes.size) out.append(ALPHABET[b2 and 0x3F])
        i += 3
    }
    return out.toString()
}
