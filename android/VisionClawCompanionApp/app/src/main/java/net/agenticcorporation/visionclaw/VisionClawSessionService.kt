package net.agenticcorporation.visionclaw

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Foreground service (type microphone|connectedDevice) that keeps Meta glasses
 * voice capture, Bluetooth SCO/BLE audio routing, and the Gemini Live session
 * alive when the Android phone screen locks or goes into a pocket.
 *
 * Strictly user-initiated: started only when the user taps "Start AI" and
 * stopped immediately on "Stop AI", the notification "Stop" action, or session close.
 */
class VisionClawSessionService : Service() {

    private var wakeLock: PowerManager.WakeLock? = null
    private var isForeground = false

    override fun onCreate() {
        super.onCreate()
        ensureNotificationChannel()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val app = application as? VisionClawApp
        val sessionManager = app?.sessionManager

        when (intent?.action) {
            ACTION_STOP -> {
                sessionManager?.stopAi(reason = "notification stop", stopService = false)
                stopSessionForeground(sessionManager)
                return START_NOT_STICKY
            }

            ACTION_UPDATE_STATUS -> {
                val status = intent.getStringExtra(EXTRA_STATUS) ?: DEFAULT_STATUS
                if (isForeground) {
                    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                    nm.notify(NOTIFICATION_ID, buildNotification(status))
                }
                return START_NOT_STICKY
            }

            else -> {
                val status = intent?.getStringExtra(EXTRA_STATUS) ?: DEFAULT_STATUS
                val hasMic = ContextCompat.checkSelfPermission(
                    this, Manifest.permission.RECORD_AUDIO,
                ) == PackageManager.PERMISSION_GRANTED
                val hasBt = ContextCompat.checkSelfPermission(
                    this, Manifest.permission.BLUETOOTH_CONNECT,
                ) == PackageManager.PERMISSION_GRANTED

                val serviceTypes = ForegroundServicePolicy.resolveForegroundServiceTypes(
                    hasRecordAudio = hasMic,
                    hasBluetoothConnect = hasBt,
                )
                if (serviceTypes == 0) {
                    sessionManager?.log(
                        "Foreground service skipped: grant RECORD_AUDIO or BLUETOOTH_CONNECT first",
                    )
                    stopSessionForeground(sessionManager)
                    return START_NOT_STICKY
                }

                val notification = buildNotification(status)
                val started = runCatching {
                    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, serviceTypes)
                }.onFailure { err ->
                    sessionManager?.log("Foreground service failed to start: ${err.message}")
                }.isSuccess

                if (!started) {
                    stopSessionForeground(sessionManager)
                    return START_NOT_STICKY
                }

                isForeground = true
                acquireWakeLock()
                sessionManager?.setServiceActive(true)
                sessionManager?.log(
                    "Foreground service active (${ForegroundServicePolicy.describeForegroundMode(serviceTypes)})",
                )
                return START_NOT_STICKY
            }
        }
    }

    override fun onDestroy() {
        releaseWakeLock()
        isForeground = false
        val sessionManager = (application as? VisionClawApp)?.sessionManager
        sessionManager?.setServiceActive(false)
        super.onDestroy()
    }

    private fun stopSessionForeground(sessionManager: VisionClawSessionManager?) {
        releaseWakeLock()
        isForeground = false
        sessionManager?.setServiceActive(false)
        ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        runCatching {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            val lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, WAKE_LOCK_TAG).apply {
                setReferenceCounted(false)
                acquire(WAKE_LOCK_TIMEOUT_MS)
            }
            wakeLock = lock
        }
    }

    private fun releaseWakeLock() {
        runCatching {
            wakeLock?.let { if (it.isHeld) it.release() }
        }
        wakeLock = null
    }

    private fun ensureNotificationChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(
            CHANNEL_ID,
            getString(R.string.notification_channel_name),
            NotificationManager.IMPORTANCE_LOW,
        ).apply {
            description = getString(R.string.notification_channel_description)
            setShowBadge(false)
        }
        nm.createNotificationChannel(channel)
    }

    private fun buildNotification(statusText: String): Notification {
        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val openPending = PendingIntent.getActivity(
            this,
            REQ_OPEN,
            openIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        val stopIntent = Intent(this, VisionClawSessionService::class.java).apply {
            action = ACTION_STOP
        }
        val stopPending = PendingIntent.getService(
            this,
            REQ_STOP,
            stopIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_visionclaw)
            .setContentTitle(getString(R.string.notification_title))
            .setContentText(statusText)
            .setStyle(NotificationCompat.BigTextStyle().bigText(statusText))
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(openPending)
            .addAction(0, getString(R.string.notification_stop_action), stopPending)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "visionclaw_voice_session"
        const val NOTIFICATION_ID = 3401
        const val ACTION_START = "net.agenticcorporation.visionclaw.action.START_SESSION"
        const val ACTION_STOP = "net.agenticcorporation.visionclaw.action.STOP_SESSION"
        const val ACTION_UPDATE_STATUS = "net.agenticcorporation.visionclaw.action.UPDATE_STATUS"
        const val EXTRA_STATUS = "status_text"
        private const val DEFAULT_STATUS = "Hands-free voice session running (screen-lock safe)"
        private const val WAKE_LOCK_TAG = "VisionClaw:VoiceSession"
        private const val WAKE_LOCK_TIMEOUT_MS = 4 * 60 * 60 * 1000L // 4 hours safety cap
        private const val REQ_OPEN = 100
        private const val REQ_STOP = 101

        fun hasStartablePermissions(context: Context): Boolean {
            val hasMic = ContextCompat.checkSelfPermission(
                context, Manifest.permission.RECORD_AUDIO,
            ) == PackageManager.PERMISSION_GRANTED
            val hasBt = ContextCompat.checkSelfPermission(
                context, Manifest.permission.BLUETOOTH_CONNECT,
            ) == PackageManager.PERMISSION_GRANTED
            return ForegroundServicePolicy.resolveForegroundServiceTypes(hasMic, hasBt) != 0
        }

        fun start(context: Context, statusText: String = DEFAULT_STATUS): Boolean {
            // Never call startForegroundService() without a valid FGS runtime permission,
            // or Android 12+ will throw ForegroundServiceDidNotStartInTimeException.
            if (!hasStartablePermissions(context)) return false
            val intent = Intent(context, VisionClawSessionService::class.java).apply {
                action = ACTION_START
                putExtra(EXTRA_STATUS, statusText)
            }
            ContextCompat.startForegroundService(context, intent)
            return true
        }

        fun updateStatus(context: Context, statusText: String) {
            val intent = Intent(context, VisionClawSessionService::class.java).apply {
                action = ACTION_UPDATE_STATUS
                putExtra(EXTRA_STATUS, statusText)
            }
            runCatching { context.startService(intent) }
        }

        fun stop(context: Context) {
            val intent = Intent(context, VisionClawSessionService::class.java).apply {
                action = ACTION_STOP
            }
            runCatching { context.stopService(intent) }
        }
    }
}
