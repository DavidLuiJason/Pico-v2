package com.pico.companion.resources

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Environment
import android.os.PowerManager
import android.os.StatFs

data class DeviceResourceSnapshot(
    val totalRamMb: Long,
    val availableRamMb: Long,
    val lowMemory: Boolean,
    val freeStorageMb: Long,
    val batteryPercent: Int,
    val powerSaveMode: Boolean
) {
    fun canLoadLargeOfflineModel(requiredRamMb: Long, requiredDiskMb: Long): Boolean {
        if (lowMemory || powerSaveMode) return false
        return availableRamMb >= requiredRamMb && freeStorageMb >= requiredDiskMb
    }
}

/**
 * Inspects real device RAM, free storage, battery level, and Power Save mode dynamically
 * instead of assuming fixed hardware capacity across Android devices.
 */
class DeviceResourceManager(private val context: Context) {

    fun snapshot(): DeviceResourceSnapshot {
        val activityManager = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val memInfo = ActivityManager.MemoryInfo()
        activityManager.getMemoryInfo(memInfo)

        val stat = StatFs(Environment.getDataDirectory().path)
        val freeBytes = stat.availableBlocksLong * stat.blockSizeLong

        val batteryIntent = context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, -1) ?: -1
        val batteryPct = if (level >= 0 && scale > 0) (level * 100) / scale else -1

        val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager

        return DeviceResourceSnapshot(
            totalRamMb = memInfo.totalMem / (1024L * 1024L),
            availableRamMb = memInfo.availMem / (1024L * 1024L),
            lowMemory = memInfo.lowMemory,
            freeStorageMb = freeBytes / (1024L * 1024L),
            batteryPercent = batteryPct,
            powerSaveMode = powerManager.isPowerSaveMode
        )
    }
}
