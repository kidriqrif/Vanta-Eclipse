package com.vantrexagames.vantaeclipse

import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.Bundle
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.BridgeActivity

/** Hosts the game's WebView. Pausing, resuming and saving are handled in src/context/GameProvider.tsx. */
class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(PlayGamesPlugin::class.java)
        registerPlugin(AppReviewPlugin::class.java)
        super.onCreate(savedInstanceState)
        allowTurning(resources.configuration)
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        allowTurning(newConfig) // a foldable opens and closes
    }

    /** Tablets turn as their owner's auto-rotate setting says. Phones stay upright, as in the manifest. */
    private fun allowTurning(config: Configuration) {
        requestedOrientation =
            if (config.smallestScreenWidthDp >= 600) ActivityInfo.SCREEN_ORIENTATION_FULL_USER
            else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }

    /** Full screen. Android brings the bars back after a dialog, an ad or a switch of app, so hide them each time. */
    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (!hasFocus) return
        WindowCompat.getInsetsController(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
    }
}
