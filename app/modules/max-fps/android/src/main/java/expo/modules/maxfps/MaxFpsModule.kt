package expo.modules.maxfps

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** Some Android phones hold apps at 60 fps unless the window asks for more. This asks for the screen's top rate. */
class MaxFpsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("MaxFps")

    Function("setActive") { active: Boolean ->
      val activity = appContext.currentActivity ?: return@Function
      activity.runOnUiThread {
        @Suppress("DEPRECATION")
        val display = activity.windowManager.defaultDisplay ?: return@runOnUiThread
        val now = display.mode
        val best = display.supportedModes
          .filter { it.physicalWidth == now.physicalWidth && it.physicalHeight == now.physicalHeight }
          .maxByOrNull { it.refreshRate }
        val window = activity.window
        // 0 hands the choice back to the phone.
        window.attributes = window.attributes.also { it.preferredDisplayModeId = if (active) best?.modeId ?: 0 else 0 }
      }
    }
  }
}
