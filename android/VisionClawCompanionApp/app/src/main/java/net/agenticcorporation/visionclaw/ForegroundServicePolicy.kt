package net.agenticcorporation.visionclaw

/**
 * Pure JVM policy helper for resolving Android 14+ foreground service types
 * based on currently granted runtime permissions.
 *
 * Constants mirror android.content.pm.ServiceInfo:
 * - FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE = 1 shl 4 (16)
 * - FOREGROUND_SERVICE_TYPE_MICROPHONE       = 1 shl 7 (128)
 */
object ForegroundServicePolicy {
    const val TYPE_CONNECTED_DEVICE: Int = 1 shl 4
    const val TYPE_MICROPHONE: Int = 1 shl 7

    /**
     * Android 14+ throws SecurityException if startForeground() requests a
     * foreground service type whose runtime permission is not currently granted.
     * Compute the exact safe bitmask from granted permissions; returns 0 if
     * neither permission is held.
     */
    fun resolveForegroundServiceTypes(
        hasRecordAudio: Boolean,
        hasBluetoothConnect: Boolean,
    ): Int {
        var mask = 0
        if (hasRecordAudio) mask = mask or TYPE_MICROPHONE
        if (hasBluetoothConnect) mask = mask or TYPE_CONNECTED_DEVICE
        return mask
    }

    fun describeForegroundMode(serviceTypes: Int): String {
        val hasMic = (serviceTypes and TYPE_MICROPHONE) != 0
        val hasBt = (serviceTypes and TYPE_CONNECTED_DEVICE) != 0
        return when {
            hasMic && hasBt -> "microphone + glasses Bluetooth"
            hasMic -> "microphone only"
            hasBt -> "glasses Bluetooth only"
            else -> "unavailable"
        }
    }
}
