// CameraTorch for jinsb - a port of elixss/CameraTorch (GPL-3.0) to a jinsb script.
//
// Original: https://github.com/elixss/CameraTorch
//
// The original standalone app uses Terminus (kernel read/write and a
// SpringBoard RemoteCall) to observe SBCaptureHardwareButtonPressNotification
// and call -[SBFlashlightActivityManager
// flashlightActivityElementRequestsTogglingFlashlight:]. SpringBoard posts
// that notification from -[SBCaptureHardwareButton
// _handleButtonDownAtTimestamp:isAccessibilityEvent:] once per physical
// Camera Control press.
//
// jinsb already hooks SpringBoard on the main thread, so no kernel exploit or
// remote call is needed. This port hooks that button-down method directly and
// toggles the native flashlight immediately on every Camera Control press: no
// timer, no click-counter wait, no 0.45 s double-click delay. The manager comes
// from UIApplication's app-intents coordinator (its _flashlightActivityManager
// ivar), as in the original.

let manager = null;                   // SBFlashlightActivityManager (SpringBoard object proxy)

function uiApplication() {
  try { return cls("UIApplication").sharedApplication(); } catch (e) { return null; }
}

function flashlightManager() {
  if (manager) return manager;
  const app = uiApplication();
  if (!app) return null;
  try {
    if (!app.respondsToSelector_("appIntentsCoordinator")) return null;
    const coordinator = app.appIntentsCoordinator();
    if (!coordinator) return null;
    manager = coordinator.valueForKey_("flashlightActivityManager");
  } catch (e) { log("CameraTorch: flashlight manager: " + e); }
  return manager;
}

function toggleFlashlight() {
  const flashlight = flashlightManager();
  if (!flashlight) {
    log("CameraTorch: no flashlight manager yet (unlock once after a restart and press again)");
    return;
  }
  try {
    if (!flashlight.respondsToSelector_("flashlightActivityElementRequestsTogglingFlashlight:")) {
      log("CameraTorch: SpringBoard flashlight manager has an unexpected layout");
      manager = null;
      return;
    }
    flashlight.flashlightActivityElementRequestsTogglingFlashlight_(null);
  } catch (e) {
    log("CameraTorch: toggle failed: " + e);
  }
}

// Every physical Camera Control press. The original system handling runs
// first, then the flashlight toggles right away. When jinsb switches the tweak
// off, the hook only passes the call to the original.
hook("SBCaptureHardwareButton", "_handleButtonDownAtTimestamp:isAccessibilityEvent:", (self, orig) => {
  orig();
  try { toggleFlashlight(); } catch (e) { log("CameraTorch: " + e); }
});

log("CameraTorch ready on iOS " + device.system + " (" + device.model + ")");
