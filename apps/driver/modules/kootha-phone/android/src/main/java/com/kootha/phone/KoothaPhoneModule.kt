package com.kootha.phone

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** The few things the driver app needs from Android that no library offers. */
class KoothaPhoneModule : Module() {
  private val context: Context
    get() = appContext.reactContext?.applicationContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("KoothaPhone")

    Function("watchLocation") { title: String, text: String ->
      LocationWatch.start(context, title, text)
    }

    Function("locationArrived") {
      LocationWatch.arrived(context)
    }

    Function("stopWatching") {
      LocationWatch.stop(context)
    }

    Function("locationWasClosed") {
      LocationWatch.closedSoon(context)
    }

    Function("locationDidNotStart") {
      LocationWatch.didNotStart(context)
    }

    Function("takeLastStop") {
      LocationWatch.takeLastStop(context)
    }

    Function("closings") {
      closings(context)
    }

    // Like pressing Home. Android's own Back may end the screen, and with it location.
    Function("goToBackground") {
      appContext.currentActivity?.moveTaskToBack(true) ?: false
    }

    // Swiping the app away removes its screen and stops location. The code of the
    // work screen may not get time to say so, therefore it is also done here.
    OnActivityDestroys {
      appContext.reactContext?.applicationContext?.let { LocationWatch.closed(it) }
    }
  }

  /** When and why Android ended this app the last times. Newest first. */
  private fun closings(context: Context): List<Map<String, Any>> {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return emptyList()
    val manager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    return manager.getHistoricalProcessExitReasons(context.packageName, 0, 8).map {
      mapOf(
        "at" to it.timestamp.toDouble(),
        "reason" to it.reason,
        "details" to (it.description ?: "")
      )
    }
  }
}
