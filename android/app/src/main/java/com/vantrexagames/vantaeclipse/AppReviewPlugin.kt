package com.vantrexagames.vantaeclipse

import android.util.Log
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.play.core.review.ReviewManagerFactory

/**
 * Google Play's in-app review sheet. The game decides when to ask (src/hooks/useReviewPrompt.ts);
 * Play decides whether anything shows. A failure resolves quietly: the player must never see one.
 */
@CapacitorPlugin(name = "AppReview")
class AppReviewPlugin : Plugin() {
    @PluginMethod
    fun requestReview(call: PluginCall) {
        val host = activity
        if (host == null) {
            Log.w("AppReview", "Review request skipped: no activity")
            call.resolve()
            return
        }
        val manager = ReviewManagerFactory.create(host)
        manager.requestReviewFlow().addOnCompleteListener { task ->
            if (!task.isSuccessful) {
                Log.w("AppReview", "Review request failed", task.exception)
                call.resolve()
                return@addOnCompleteListener
            }
            manager.launchReviewFlow(host, task.result).addOnCompleteListener {
                call.resolve()
            }
        }
    }
}
