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
        promise.resolve(mapOf("status" to "retryable"))
        return@AsyncFunction
      }
      val handler = Handler(Looper.getMainLooper())
      val client = try {
        InstallReferrerClient.newBuilder(context).build()
      } catch (_: Exception) {
        promise.resolve(mapOf("status" to "retryable"))
        return@AsyncFunction
      }
      val finished = AtomicBoolean(false)
      fun finish(status: String, value: String? = null) {
        if (!finished.compareAndSet(false, true)) return
        handler.removeCallbacksAndMessages(null)
        try { client.endConnection() } catch (_: Exception) {}
        promise.resolve(if (value == null) mapOf("status" to status) else mapOf("status" to status, "referrer" to value))
      }
      handler.postDelayed({ finish("retryable") }, 1200L)
      try {
        client.startConnection(object : InstallReferrerStateListener {
          override fun onInstallReferrerSetupFinished(code: Int) {
            if (finished.get()) return
            when (code) {
              InstallReferrerClient.InstallReferrerResponse.OK -> {
                try {
                  finish("complete", client.installReferrer.installReferrer ?: "")
                } catch (_: Exception) {
                  finish("retryable")
                }
              }
              InstallReferrerClient.InstallReferrerResponse.SERVICE_DISCONNECTED,
              InstallReferrerClient.InstallReferrerResponse.SERVICE_UNAVAILABLE -> finish("retryable")
              else -> finish("unavailable")
            }
          }
          override fun onInstallReferrerServiceDisconnected() {
            finish("retryable")
          }
        })
      } catch (_: Exception) {
        finish("retryable")
      }
    }
  }
}
