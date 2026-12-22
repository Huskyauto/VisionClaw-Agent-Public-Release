package net.agenticcorporation.visionclaw

import org.junit.Assert.assertEquals
import org.junit.Test

class ForegroundServicePolicyTest {
    @Test
    fun resolvesBothMicrophoneAndConnectedDeviceWhenBothPermissionsGranted() {
        val types = ForegroundServicePolicy.resolveForegroundServiceTypes(
            hasRecordAudio = true,
            hasBluetoothConnect = true,
        )
        assertEquals(
            ForegroundServicePolicy.TYPE_MICROPHONE or ForegroundServicePolicy.TYPE_CONNECTED_DEVICE,
            types,
        )
        assertEquals(
            "microphone + glasses Bluetooth",
            ForegroundServicePolicy.describeForegroundMode(types),
        )
    }

    @Test
    fun resolvesMicrophoneOnlyWhenBluetoothPermissionMissing() {
        val types = ForegroundServicePolicy.resolveForegroundServiceTypes(
            hasRecordAudio = true,
            hasBluetoothConnect = false,
        )
        assertEquals(ForegroundServicePolicy.TYPE_MICROPHONE, types)
        assertEquals("microphone only", ForegroundServicePolicy.describeForegroundMode(types))
    }

    @Test
    fun resolvesConnectedDeviceOnlyWhenAudioPermissionMissing() {
        val types = ForegroundServicePolicy.resolveForegroundServiceTypes(
            hasRecordAudio = false,
            hasBluetoothConnect = true,
        )
        assertEquals(ForegroundServicePolicy.TYPE_CONNECTED_DEVICE, types)
        assertEquals(
            "glasses Bluetooth only",
            ForegroundServicePolicy.describeForegroundMode(types),
        )
    }

    @Test
    fun returnsZeroWhenNeitherRuntimePermissionIsGranted() {
        val types = ForegroundServicePolicy.resolveForegroundServiceTypes(
            hasRecordAudio = false,
            hasBluetoothConnect = false,
        )
        assertEquals(0, types)
        assertEquals("unavailable", ForegroundServicePolicy.describeForegroundMode(types))
    }
}
