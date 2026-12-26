package com.pico.companion.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.util.DisplayMetrics
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

data class ScreenSnapshot(
    val packageName: String?,
    val text: String,
    val blockedReason: String? = null
)

/**
 * Properly scoped Android AccessibilityService.
 * Prefers semantic node inspection and actions over fixed coordinates.
 * Automatically blocks inspection of password fields and sensitive banking/auth screens.
 */
class PicoAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        activeInstance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Passive observation is kept minimal to protect privacy and battery.
    }

    override fun onInterrupt() {
        // No persistent speech queue held here.
    }

    override fun onDestroy() {
        super.onDestroy()
        if (activeInstance === this) activeInstance = null
    }

    fun readSafeScreenText(maxChars: Int = 2500): ScreenSnapshot {
        val root = rootInActiveWindow ?: return ScreenSnapshot(null, "", "No active screen is available to read.")
        val pkg = root.packageName?.toString()
        if (isProtectedPackage(pkg)) {
            return ScreenSnapshot(
                pkg,
                "",
                "I paused reading because this looks like a protected banking, wallet, or password screen."
            )
        }

        val builder = StringBuilder()
        collectSafeText(root, builder, maxChars)
        return ScreenSnapshot(pkg, builder.toString().trim())
    }

    private fun collectSafeText(node: AccessibilityNodeInfo?, out: StringBuilder, maxChars: Int) {
        if (node == null || out.length >= maxChars) return
        // Never extract password fields.
        if (node.isPassword) return

        val label = node.text?.toString() ?: node.contentDescription?.toString()
        if (!label.isNullOrBlank()) {
            out.append(label.trim()).append(". ")
        }
        for (i in 0 until node.childCount) {
            val child = node.getChild(i) ?: continue
            collectSafeText(child, out, maxChars)
            child.recycle()
        }
    }

    /**
     * Prefers matching visible button/element text before falling back to normalized gestures.
     */
    fun clickElementByText(targetText: String): Boolean {
        val root = rootInActiveWindow ?: return false
        if (isProtectedPackage(root.packageName?.toString())) return false
        val matches = root.findAccessibilityNodeInfosByText(targetText)
        val target = matches.firstOrNull { it.isClickable && !it.isPassword } ?: return false
        return target.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    }

    fun enterTextInFocusedField(value: String): Boolean {
        val root = rootInActiveWindow ?: return false
        if (isProtectedPackage(root.packageName?.toString())) return false
        val focused = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT) ?: return false
        if (focused.isPassword) return false
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, value)
        }
        return focused.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    /**
     * Normalized coordinate tap (0.0..1.0) scaled to current display dimensions and orientation.
     */
    fun dispatchNormalizedTap(normX: Float, normY: Float): Boolean {
        if (normX !in 0f..1f || normY !in 0f..1f) return false
        val root = rootInActiveWindow ?: return false
        if (isProtectedPackage(root.packageName?.toString())) return false
        val metrics: DisplayMetrics = resources.displayMetrics
        val x = normX * metrics.widthPixels
        val y = normY * metrics.heightPixels
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, 60L))
            .build()
        return dispatchGesture(gesture, null, null)
    }

    private fun isProtectedPackage(pkg: String?): Boolean {
        if (pkg.isNullOrBlank()) return false
        val lower = pkg.lowercase()
        return lower.contains("bank") || lower.contains("wallet") || lower.contains("password") || lower.contains("authenticator")
    }

    companion object {
        @Volatile
        var activeInstance: PicoAccessibilityService? = null
            private set
    }
}
