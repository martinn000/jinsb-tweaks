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
//     its symbolName/selectedSymbolName have nil fallbacks);
//   * hooks -[CSQuickActionsViewController presentFocusPicker]: when there is
//     no active (or just toggled-off) Focus mode, CoverSheet's own
//     presentFocusPicker does nothing. In that case the tweak posts
//     [CSAction actionWithType:12] to the cover sheet controller through
//     -[CSCoverSheetViewController handleAction:fromSender:], which is the
//     path CoverSheet itself uses to present the native Focus activity picker.
//     With an active Focus (or one switched off on the Lock Screen), the
//     original method still runs and toggles it off/on.
//
// 1.0.0 also forced retainsFocusButtonInAOD to YES. That made
// CSQuickActionsView -_applyFocusButtonMaterial call setHidesBackground:YES on
// the button (the AOD material setting), so on the Lock Screen the glass
// background disappeared and only the moon glyph floated over the bottom
// controls. 1.1.0 removed those hooks and restored the native material.
//
// Everything hooked here is CoverSheet UI on SpringBoard's main thread. Focus
// state and other lock-screen buttons are untouched; the picker and Focus
// toggling remain CoverSheet's own implementation.

const FOCUS_ACTION = "CSFocusQuickAction";
const CONTROLLER = "CSQuickActionsViewController";
const PICKER_ACTION_TYPE = 12;    // CSAction type used by presentFocusPicker's picker path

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

function presentFocusPicker(controller) {
  try {
    const actionClass = cls("CSAction");
    const coverSheet = controller.valueForKey_("coverSheetViewController");
    if (!actionClass || !coverSheet) return false;
    const action = actionClass.actionWithType_(PICKER_ACTION_TYPE);
    if (!action) return false;
    coverSheet.handleAction_fromSender_(action, controller);
    return true;
  } catch (e) {
    log("AlwaysFocus: Focus picker: " + e);
    return false;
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

  // Tapping the visible button with no Focus on record must still let the user
  // turn a Focus mode on. CoverSheet's original toggles an existing (or
  // locked-screen-toggled-off) Focus; with none it returns silently. Present
  // the native Focus activity picker through CoverSheet's action handler.
  hook(CONTROLLER, "presentFocusPicker", (self, orig) => {
    let hasFocus = false;
    try {
      const action = self.valueForKey_("focusAction");
      if (action) hasFocus = !!action.effectiveFocusMode();
    } catch (e) {
      log("AlwaysFocus: focus mode: " + e);
    }
    if (hasFocus) { orig(); return; }
    presentFocusPicker(self);
    return true;                   // do not let the engine call orig after the picker action
  });
}

log("AlwaysFocus ready on iOS " + device.system + " (" + device.model + ")");
