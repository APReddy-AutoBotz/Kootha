package com.kootha.phone

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.SharedPreferences
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings

/**
 * Tells the driver when location has stopped although the work still runs: Kootha was
 * swiped away, the phone ended it or was restarted, or no location comes any more.
 * Nothing is collected here.
 */
internal object LocationWatch {
  /** The screen of the app was removed, for example by swiping it away. */
  private const val SCREEN = "screen"
  /** The whole app was ended. A new one noticed it. */
  private const val PROCESS = "process"
  /** The phone refused to switch location on, for example because Kootha was not on the screen. */
  private const val START = "start"
  private const val RESTART = "restart"
  private const val UPDATE = "update"

  private const val CHANNEL = "kootha-location-stopped"
  private const val ID = 7318
  /** After this long without a place, look whether the app is still there. */
  private const val QUIET_MS = 3 * 60 * 1000L
  /** A sleeping phone may hold places back for about 15 minutes. Longer is a problem. */
  private const val SILENT_MS = 20 * 60 * 1000L
  private const val FLAGS = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

  // True only inside the running app that saves location. When the phone has ended
  // that app, the alarm below wakes a new one, and there this is false.
  @Volatile private var saving = false
  @Volatile private var alarmSetAt = 0L
  @Volatile private var toldAt = 0L

  private fun store(context: Context): SharedPreferences =
    context.getSharedPreferences("kootha-location-watch", Context.MODE_PRIVATE)

  private fun notices(context: Context) =
    context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  private fun alarms(context: Context) =
    context.getSystemService(Context.ALARM_SERVICE) as AlarmManager

  private fun alarm(context: Context): PendingIntent =
    PendingIntent.getBroadcast(context, ID, Intent(context, LocationWatchReceiver::class.java), FLAGS)

  private fun setAlarm(context: Context) {
    alarmSetAt = SystemClock.elapsedRealtime()
    alarms(context).setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, alarmSetAt + QUIET_MS, alarm(context))
  }

  @Synchronized
  fun start(context: Context, title: String, text: String) {
    store(context).edit()
      .putBoolean("on", true).putString("title", title).putString("text", text)
      .putLong("arrivedAt", System.currentTimeMillis())
      .apply()
    saving = true
    toldAt = 0
    notices(context).cancel(ID)
    setAlarm(context)
  }

  @Synchronized
  fun arrived(context: Context) {
    if (!saving || SystemClock.elapsedRealtime() - alarmSetAt < 50_000) return
    store(context).edit().putLong("arrivedAt", System.currentTimeMillis()).apply()
    if (toldAt > 0) notices(context).cancel(ID)
    toldAt = 0
    setAlarm(context)
  }

  /** The driver or the work itself stopped location. That needs no notice. */
  @Synchronized
  fun stop(context: Context) {
    saving = false
    if (!store(context).getBoolean("on", false)) return
    store(context).edit().putBoolean("on", false).apply()
    alarms(context).cancel(alarm(context))
    notices(context).cancel(ID)
  }

  /** The app was closed although the work still runs. Tells the driver once. */
  @Synchronized
  fun closed(context: Context) {
    if (end(context)) show(context)
  }

  /** For the app's own code, when a place arrives and nobody is there to take it. */
  fun closedSoon(context: Context) {
    if (saving) return closed(context)
    // Android started the app in the background only to hand over this place, and ends
    // it again after about two seconds. An app opened in between would get no places.
    Handler(Looper.getMainLooper()).postDelayed({ if (!saving) closed(context) }, 5000)
  }

  @Synchronized
  fun didNotStart(context: Context) {
    if (end(context, START)) show(context)
  }

  @Synchronized
  fun restarted(context: Context, phone: Boolean) {
    if (!saving && end(context, if (phone) RESTART else UPDATE)) show(context)
  }

  /** Answers false when location was not on, or its end is known already. */
  private fun end(context: Context, by: String = if (saving) SCREEN else PROCESS): Boolean {
    saving = false
    val saved = store(context)
    if (!saved.getBoolean("on", false)) return false
    // Written at once: the phone may end the app in the next moment.
    saved.edit()
      .putBoolean("on", false).putString("stoppedBy", by)
      .putLong("stoppedAt", System.currentTimeMillis())
      .commit()
    alarms(context).cancel(alarm(context))
    return true
  }

  /** Nothing was heard for a while. Is the app gone, is the phone asleep, or is location off? */
  @Synchronized
  fun check(context: Context) {
    if (!saving) return closed(context)
    val now = System.currentTimeMillis()
    val asleep = (context.getSystemService(Context.POWER_SERVICE) as PowerManager).isDeviceIdleMode
    val silent = now - maxOf(toldAt, store(context).getLong("arrivedAt", now)) > SILENT_MS
    // With location switched off no place will come. Then there is nothing to wait for.
    if (!asleep && (silent || (toldAt == 0L && isSwitchedOff(context)))) {
      toldAt = now
      show(context)
    }
    setAlarm(context)
  }

  /** Location is off in the phone itself, for example to save battery. */
  private fun isSwitchedOff(context: Context): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      !(context.getSystemService(Context.LOCATION_SERVICE) as LocationManager).isLocationEnabled
    } else {
      @Suppress("DEPRECATION")
      Settings.Secure.getInt(context.contentResolver, Settings.Secure.LOCATION_MODE, 1) == 0
    }

  /** When and how location last stopped by a close. Each stop is given only once. */
  @Synchronized
  fun takeLastStop(context: Context): Map<String, Any>? {
    if (!saving) end(context)
    notices(context).cancel(ID)
    val saved = store(context)
    val by = saved.getString("stoppedBy", null) ?: return null
    saved.edit().remove("stoppedBy").apply()
    return mapOf(
      "by" to by,
      "at" to saved.getLong("stoppedAt", 0).toDouble(),
      "arrivedAt" to saved.getLong("arrivedAt", 0).toDouble()
    )
  }

  private fun show(context: Context) {
    val saved = store(context)
    val title = saved.getString("title", null) ?: "Kootha"
    val text = saved.getString("text", null) ?: ""
    val manager = notices(context)
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      manager.createNotificationChannel(NotificationChannel(CHANNEL, title, NotificationManager.IMPORTANCE_HIGH))
      Notification.Builder(context, CHANNEL)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(context).setPriority(Notification.PRIORITY_HIGH).setDefaults(Notification.DEFAULT_ALL)
    }
    context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
      it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      builder.setContentIntent(PendingIntent.getActivity(context, ID, it, FLAGS))
    }
    manager.notify(
      ID,
      builder
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle(title)
        .setContentText(text)
        .setStyle(Notification.BigTextStyle().bigText(text))
        .setAutoCancel(true)
        .build()
    )
  }
}

class LocationWatchReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val app = context.applicationContext
    when (intent.action) {
      Intent.ACTION_BOOT_COMPLETED -> LocationWatch.restarted(app, phone = true)
      Intent.ACTION_MY_PACKAGE_REPLACED -> LocationWatch.restarted(app, phone = false)
      else -> LocationWatch.check(app)
    }
  }
}
