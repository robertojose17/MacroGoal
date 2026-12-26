package expo.modules.partnerreferrer

import android.os.Handler
import android.os.Looper
import com.android.installreferrer.api.InstallReferrerClient
import com.android.installreferrer.api.InstallReferrerStateListener
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean

class PartnerInstallReferrerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MacroGoalInstallReferrer")
    AsyncFunction("readReferrer") { promise: Promise ->
      val context = appContext.reactContext?.applicationContext
      if (context == null) {
        promise.resolve(null)
        return@AsyncFunction
      }
      val handler = Handler(Looper.getMainLooper())
      val client = try {
        InstallReferrerClient.newBuilder(context).build()
      } catch (_: Exception) {
        promise.resolve(null)
        return@AsyncFunction
      }
      val finished = AtomicBoolean(false)
      fun finish(value: String?) {
        if (!finished.compareAndSet(false, true)) return
        handler.removeCallbacksAndMessages(null)
        try { client.endConnection() } catch (_: Exception) {}
        promise.resolve(value)
      }
      handler.postDelayed({ finish(null) }, 1200L)
      try {
        client.startConnection(object : InstallReferrerStateListener {
          override fun onInstallReferrerSetupFinished(code: Int) {
            if (finished.get()) return
            if (code != InstallReferrerClient.InstallReferrerResponse.OK) {
              finish(null)
              return
            }
            val value = try { client.installReferrer.installReferrer } catch (_: Exception) { null }
            finish(value)
          }
          override fun onInstallReferrerServiceDisconnected() {
            finish(null)
          }
        })
      } catch (_: Exception) {
        finish(null)
      }
    }
  }
}
