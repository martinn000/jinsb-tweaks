// AlwaysFocus for jinsb - keeps the iPhone Duo Lock Screen Focus (DND) quick
// action visible at all times.
//
// On iOS 27.1+ the iPhone Duo Lock Screen has a Focus quick action above the
// bottom controls. SpringBoard's CoverSheet creates a CSFocusQuickAction for it
// (CSQuickActionsViewController [_validateActions] passes the controller's
// _focusAction to CSQuickActionsView -setFocusAction:). The action's
// -showsButton only returns YES while a Focus mode is active, so the button is
// hidden the rest of the time.
//
// This tweak:
//   * hooks -[CSFocusQuickAction showsButton] to always return YES, so the
//     button stays visible (with its own fallback Focus symbol) even when no
//     Focus mode is active;
//   * hooks -[CSQuickActionsViewController _validateActions] to create a
//     CSFocusQuickAction with focusMode nil if CoverSheet has not created one
//     yet (initWithFocusMode:delegate: with nil is accepted by the class, and
//     its symbolName/selectedSymbolName have nil fallbacks).
//
// 1.0.0 also forced retainsFocusButtonInAOD to YES. That made
// CSQuickActionsView -_applyFocusButtonMaterial call setHidesBackground:YES on
// the button (the AOD material setting), so on the Lock Screen the glass
// background disappeared and only the moon glyph floated over the bottom
// controls. 1.1.0 leaves the native AOD material/focus-button retention logic
// alone, so the button keeps its native glass background and slot.
//
// Everything hooked here is CoverSheet UI on SpringBoard's main thread. No
// focus behavior, DND state, safe areas, or other lock-screen buttons are
// changed; tapping the button still uses CoverSheet's own Focus actions.

const FOCUS_ACTION = "CSFocusQuickAction";
const CONTROLLER = "CSQuickActionsViewController";

let created = [];                 // keep injected actions alive for the JS side too

function ensureFocusAction(controller) {
  try {
    let action = controller.valueForKey_("focusAction");       // CSQuickActionsViewController._focusAction
    if (action) return;
    const focusClass = cls(FOCUS_ACTION);
    if (!focusClass) return;
    action = focusClass.alloc().initWithFocusMode_delegate_(null, controller);
    if (!action) return;
    controller.setValue_forKey_(action, "focusAction");
    created.push(action);
    if (created.length > 8) created.shift();
    log("AlwaysFocus: created idle Focus quick action");
  } catch (e) {
    log("AlwaysFocus: unable to create Focus quick action: " + e);
  }
}

if (cls(FOCUS_ACTION) && cls(CONTROLLER)) {
  // Visible whether or not a Focus mode is currently active.
  hook(FOCUS_ACTION, "showsButton", (self, orig) => true);

  // CoverSheet builds its actions here. Make sure the Focus action exists
  // before the original syncs the actions to CSQuickActionsView and lays out
  // the native focus button (background material, slot, frame).
  hook(CONTROLLER, "_validateActions", (self, orig) => {
    ensureFocusAction(self);
    orig();
  });
}

log("AlwaysFocus ready on iOS " + device.system + " (" + device.model + ")");
