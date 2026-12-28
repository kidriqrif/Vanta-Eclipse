package com.vantrexagames.vantaeclipse

import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.android.gms.games.PlayGames
import com.google.android.gms.games.PlayGamesSdk

/**
 * Placeholder for Google Play Games: leaderboards and achievements. Off, and its SDK left out of
 * the app, until `playGamesId` in android/gradle.properties is set. The game does not call it yet.
 */
@CapacitorPlugin(name = "PlayGames")
class PlayGamesPlugin : Plugin() {
    private val enabled get() = context.getString(R.string.game_services_project_id).isNotEmpty()

    /** Signs the player in quietly when the app starts. */
    override fun load() {
        if (enabled) PlayGamesSdk.initialize(context)
    }

    @PluginMethod
    fun submitScore(call: PluginCall) {
        val id = call.getString("leaderboardId")
        val score = call.getDouble("score")
        if (!enabled) return call.unavailable()
        if (id == null || score == null) return call.reject("leaderboardId and score are required")
        PlayGames.getLeaderboardsClient(activity).submitScore(id, score.toLong())
        call.resolve()
    }

    @PluginMethod
    fun unlockAchievement(call: PluginCall) {
        val id = call.getString("achievementId")
        if (!enabled) return call.unavailable()
        if (id == null) return call.reject("achievementId is required")
        PlayGames.getAchievementsClient(activity).unlock(id)
        call.resolve()
    }
}
