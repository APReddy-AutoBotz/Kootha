package com.kootha.phone

import android.app.Application
import android.content.Context
import com.facebook.react.modules.network.OkHttpClientFactory
import com.facebook.react.modules.network.OkHttpClientProvider
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import java.io.IOException
import java.util.concurrent.TimeUnit
import okhttp3.ConnectionPool

/**
 * Gives every request a time limit that also works in the background. React Native sets
 * none, and the app's own timers stand still while another app is on the screen. A
 * request over a lost signal could then wait for many minutes, and hold up all places.
 */
class KoothaPhonePackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(object : ApplicationLifecycleListener {
      override fun onCreate(application: Application) {
        OkHttpClientProvider.setOkHttpClientFactory(OkHttpClientFactory {
          val connections = ConnectionPool()
          OkHttpClientProvider.createClientBuilder(application)
            .connectionPool(connections)
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(60, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .addInterceptor { chain ->
              // Everything but a photo is small and answered quickly.
              val small = chain.request().url.encodedPath.contains("/rpc/")
              try {
                (if (small) chain.withReadTimeout(15, TimeUnit.SECONDS) else chain).proceed(chain.request())
              } catch (error: IOException) {
                // The signal was lost. Other open connections are dead then as well.
                connections.evictAll()
                throw error
              }
            }
            .build()
        })
      }
    })
}
