package net.agenticcorporation.visionclaw

import android.app.Application
import android.util.Log
import com.meta.wearable.dat.core.Wearables

class VisionClawApp : Application() {
    lateinit var sessionManager: VisionClawSessionManager
        private set

    override fun onCreate() {
        super.onCreate()
        // DAT must be initialized before any SDK call. Runtime Bluetooth
        // permission is requested in MainActivity; registration will not
        // complete until it is granted.
        Wearables.initialize(this)
            .onFailure { error, _ ->
                Log.e(TAG, "DAT initialize failed: ${error.description}")
            }
        sessionManager = VisionClawSessionManager(applicationContext)
    }

    private companion object { const val TAG = "VisionClaw" }
}
