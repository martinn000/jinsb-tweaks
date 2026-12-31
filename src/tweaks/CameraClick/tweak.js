// CameraClick for jinsb - a port of elixss/CameraClick (GPL-3.0) to a jinsb script.
//
// Original: https://github.com/elixss/CameraClick
//
// The original app uses Terminus (kernel access) to build a chain of ordinary
// Foundation objects in SpringBoard: an observer for
// SBCaptureHardwareButtonPressNotification, timers, NSExpressions and
// NSInvocations. SpringBoard posts that notification from
// -[SBCaptureHardwareButton _handleButtonDownAtTimestamp:isAccessibilityEvent:]
// once per physical Camera Control press. The chain counts clicks, waits
// 0.35 s while another click may follow, then runs the chosen action. It also
// holds iOS's own click counter at 1000 so iOS does not open its camera app.
//
// jinsb already hooks SpringBoard's main-thread methods and keeps this app
// alive, so this port needs no kernel exploit and no RemoteCall. The click
// counter and timers live in the script and hook the same button-down method
// the CameraTorch port hooks. The switch of jinsb's Tweaks tab starts and stops
// it; turning it off restores the native click count.
//
// Actions implemented here, as in Engine/Link.m of the original:
//   Action Button   SBActionHardwareButton down/long press/up; on iPhone Duo
//                   all three at once, elsewhere up comes one second later.
//   Flashlight      -[SBFlashlightActivityManager
//                   flashlightActivityElementRequestsTogglingFlashlight:]
//   Silent Mode     -[SBRingerControl setRingerMuted:withFeedback:reason:
//                   clientType:] with SBRingerAlertElement in the Dynamic
//                   Island, like iOS's own Silent Mode action.
//   Camera Control  -[SBCaptureHardwareButton
//                   simulateClickActivationLaunchForBundleIdentifier:
//                   completion:] once the button is released; with the display
//                   off it is sent once to wake the display and again 0.5 s later
//                   to open the app.
//
// iPhone Duo: while active, SBSystemActionPreviewAssertion -isProminent is
// answered with NO, as in the original's attached_pill(), so the preview pill
// is drawn around the camera instead of 23 pt wide beside it.

const NEVER = 1000;
const CLICK_DELAY = 0.35;
const IMMEDIATE_DELAY = 0.02;       // jinsb timers cannot be shorter than 20 ms
const CLICK_KEYS = [
  "clickCountToActivateApp",
  "remainingClicksDownToActivateApp",
  "remainingClicksUpToActivateApp",
];
const DEFAULT_OPTION = { one: "Action Button", two: "Nothing", three: "Nothing" };
const ACTION_FOR_OPTION = {
  "Nothing": "none",
  "Action Button": "button",
  "Flashlight": "flashlight",
  "Silent Mode": "silent",
  "Camera Control": "camera",
};

let active = true;

// ---------------- small helpers ----------------
function safely(what, fn) {
  try { return fn(); } catch (e) { log("CameraClick: " + what + ": " + e); return null; }
}

function sameObject(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  try { return !!a.isEqual_(b); } catch (e) { return false; }
}

function uiApplication() {
  return safely("UIApplication", () => cls("UIApplication").sharedApplication());
}

function buttonValue(button, key) {
  if (!button) return null;
  try { return button.valueForKey_(key); } catch (e) { return null; }
}

function numberValue(button, key) {
  const v = buttonValue(button, key);
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return isFinite(n) ? n : null;
}

function setButtonValue(button, key, value) {
  if (!button) return false;
  try { button.call("setValue:forKey:", value, key); return true; }
  catch (e) { log("CameraClick: set " + key + ": " + e); return false; }
}

function captureButton() {
  const app = uiApplication();
  if (!app) return null;
  return safely("captureHardwareButton", () => app.valueForKey_("captureHardwareButton"));
}

let coordinatorCache = null;
function coordinator() {
  if (coordinatorCache) return coordinatorCache;
  const app = uiApplication();
  if (!app) return null;
  try {
    if (!app.respondsToSelector_("appIntentsCoordinator")) return null;
    const c = app.appIntentsCoordinator();
    if (c) coordinatorCache = c;
  } catch (e) { log("CameraClick: coordinator: " + e); }
  return coordinatorCache;
}

// ---------------- settings ----------------
function selectedOption(key) {
  let value = null;
  try { value = pref(key); } catch (e) {}
  if (value === null || value === undefined || value === "") value = DEFAULT_OPTION[key];
  return ACTION_FOR_OPTION[String(value)] || "none";
}

// index 0 is unused, like CCActionNone / the a0..a3 slots of the original.
function currentActions() {
  return ["none", selectedOption("one"), selectedOption("two"), selectedOption("three")];
}

function lastAssigned(actions) {
  return actions[3] !== "none" ? 3 : actions[2] !== "none" ? 2 : 1;
}

// ---------------- holding iOS's own click counter ----------------
// Original ios_clicks(): remember the click count iOS had, then set all three
// counters to NEVER. On every press only clickCountToActivateApp is raised
// again; the native press lowers "remaining" by one, so equality of the two
// numbers afterwards means the press was taken by iOS (for example by an open
// camera app) and is not counted here either. Restore puts the saved number
// back into all three fields.
let heldButton = null;
let nativeHeld = false;
let savedClickCount = null;

function registerDeadman(button) {
  if (savedClickCount === null) return;
  const setters = [
    "setClickCountToActivateApp:",
    "setRemainingClicksDownToActivateApp:",
    "setRemainingClicksUpToActivateApp:",
  ];
  for (const sel of setters) {
    try {
      if (button.respondsToSelector_(sel)) whenGone(button, sel, savedClickCount);
    } catch (e) {}
  }
}

function attachButton(button) {
  if (!button) return false;
  if (nativeHeld && heldButton && sameObject(button, heldButton)) return true;
  if (nativeHeld) restoreNative();
  heldButton = button;
  try {
    const now = numberValue(button, CLICK_KEYS[0]);
    if (savedClickCount === null && now !== null && now < NEVER) savedClickCount = now;
  } catch (e) {}
  for (const key of CLICK_KEYS) setButtonValue(button, key, NEVER);
  nativeHeld = true;
  registerDeadman(button);
  return true;
}

function restoreNative() {
  const button = heldButton;
  if (button && savedClickCount !== null) {
    for (const key of CLICK_KEYS) setButtonValue(button, key, savedClickCount);
  }
  nativeHeld = false;
  heldButton = null;
  savedClickCount = null;
}

// ---------------- click counter ----------------
let clickCount = 0;
let clickTimerGen = 0;

function scheduleClick(delay) {
  const gen = ++clickTimerGen;
  after(delay, () => {
    if (!active || gen !== clickTimerGen) return;
    clickTimerGen++;
    const n = clickCount;
    clickCount = 0;                 // reset before the action runs, as in the original timer tick
    const action = currentActions()[n] || "none";
    try { runAction(action); } catch (e) { log("CameraClick: action: " + e); }
  });
}

function handlePress(button) {
  if (!active || !button) return;
  const clicks = numberValue(button, "clickCountToActivateApp");
  const remaining = numberValue(button, "remainingClicksDownToActivateApp");
  const takenByIOS = clicks !== null && remaining !== null && clicks === remaining;
  const next = takenByIOS ? clickCount : clickCount + 1;
  clickCount = next;
  setButtonValue(button, "clickCountToActivateApp", NEVER);
  if (next <= 0) { clickTimerGen++; return; }       // leave the click timer far in the future
  const actions = currentActions();
  scheduleClick(next >= lastAssigned(actions) ? IMMEDIATE_DELAY : CLICK_DELAY);
}

// ---------------- actions ----------------
function runAction(action) {
  if (action === "button") runActionButton();
  else if (action === "flashlight") runFlashlight();
  else if (action === "silent") runSilentMode();
  else if (action === "camera") runCameraAction();
  // "none": does nothing
}

// ---- Action Button ----
// Original: down takes an assertion, long press performs the selection, up
// gives the assertion back. The argument is nil. On iPhone Duo all three run
// at once because the Dynamic Island keeps the preview for two seconds by
// itself; elsewhere the up is scheduled one second after down/long press.
let actionButtonTimerGen = 0;

function actionButtonObject() {
  const app = uiApplication();
  if (!app) return null;
  return safely("actionHardwareButton", () => app.valueForKey_("actionHardwareButton"));
}

function scheduleActionButtonUp() {
  const gen = ++actionButtonTimerGen;
  after(1.0, () => {
    if (!active || gen !== actionButtonTimerGen) return;
    actionButtonTimerGen++;
    const button = actionButtonObject();
    if (!button) return;
    try { button.call("performActionsForButtonUp:", null); }
    catch (e) { log("CameraClick: Action Button up: " + e); }
  });
}

function releaseActionButton() {
  actionButtonTimerGen++;
  if (device.duo) return;           // the Duo already sent up with down and long press
  const button = actionButtonObject();
  if (!button) return;
  try {
    if (buttonValue(button, "buttonActiveAssertion"))
      button.call("performActionsForButtonUp:", null);
  } catch (e) {}
}

function runActionButton() {
  const button = actionButtonObject();
  if (!button) {
    log("CameraClick: SpringBoard has no Action Button at the moment. On iPhone Duo turn on the Action Button entry in MobileGestalt first.");
    return;
  }
  try {
    if (device.duo) {
      button.call("performActionsForButtonDown:", null);
      button.call("performActionsForButtonLongPress:", null);
      button.call("performActionsForButtonUp:", null);
      return;
    }
    if (!buttonValue(button, "buttonActiveAssertion")) {
      button.call("performActionsForButtonDown:", null);
      button.call("performActionsForButtonLongPress:", null);
    } else {
      // the button is still held by the click before: release it first
      button.call("performActionsForButtonUp:", null);
      button.call("performActionsForButtonDown:", null);
      button.call("performActionsForButtonLongPress:", null);
    }
    scheduleActionButtonUp();
  } catch (e) { log("CameraClick: Action Button: " + e); }
}

// ---- Flashlight ----
function runFlashlight() {
  const c = coordinator();
  if (!c) { log("CameraClick: SpringBoard is not ready yet (no app intents coordinator). Unlock the iPhone once, then try again."); return; }
  const manager = safely("flashlightActivityManager", () => c.valueForKey_("flashlightActivityManager"));
  if (!manager) { log("CameraClick: no flashlight manager yet. Unlock once after a restart and press again."); return; }
  try {
    if (!manager.respondsToSelector_("flashlightActivityElementRequestsTogglingFlashlight:")) {
      log("CameraClick: SpringBoard flashlight manager has an unexpected layout");
      return;
    }
    manager.call("flashlightActivityElementRequestsTogglingFlashlight:", null);
  } catch (e) { log("CameraClick: flashlight: " + e); }
}

// ---- Silent Mode ----
// Original ringer_picture(): if the ringer has no alert element at the moment,
// make one with ringerSilent = the new state, hand it to the ringer and present
// it; then set the ringer muted state with feedback and the same reason iOS's
// Action Button block uses.
function runSilentMode() {
  const c = coordinator();
  if (!c) { log("CameraClick: SpringBoard is not ready yet (no app intents coordinator). Unlock the iPhone once, then try again."); return; }
  const ringer = safely("ringerControl", () => c.valueForKey_("ringerControl"));
  if (!ringer) { log("CameraClick: no ringer control yet. Unlock once after a restart and press again."); return; }
  try {
    const muted = !!buttonValue(ringer, "ringerMuted");
    const newMuted = !muted;        // original predicate: ringerMuted == NO
    if (!buttonValue(ringer, "ringerAlertElement")) {
      const pictureClass = cls("SBRingerAlertElement");
      if (pictureClass) {
        try {
          const picture = pictureClass.alloc().call("initWithSource:ringerSilent:forPreviewing:", 0, newMuted, false);
          if (picture) {
            picture.call("setDelegate:", ringer);
            ringer.call("setValue:forKey:", picture, "ringerAlertElement");
            picture.call("presentForMuteChange:", true);
          }
        } catch (e) { log("CameraClick: Silent Mode picture: " + e); }
      }
    }
    ringer.call("setRingerMuted:withFeedback:reason:clientType:", newMuted, true, "Camera Control", 1);
  } catch (e) { log("CameraClick: Silent Mode: " + e); }
}

// ---- Camera Control ----
// Original: simulateClickActivationLaunch... is sent once the button is
// released (polled every 50 ms while buttonActiveAssertion is still set). With
// the display off the first call only turns the display on, so it is sent
// again half a second later to open the app.
let cameraEpoch = 0;

function runCameraAction() {
  const button = captureButton();
  if (!button) { log("CameraClick: no Camera Control button yet"); return; }
  const epoch = cameraEpoch;
  let w = 0;                        // the original state's "w": display was turned on, launch still to come

  function launch() {
    let bundle = "com.apple.camera";
    try {
      const config = buttonValue(button, "configurationCoordinator");
      if (config) {
        const chosen = buttonValue(config, "associatedAppBundleIdentifier");
        if (chosen !== null && chosen !== undefined && String(chosen).length) bundle = String(chosen);
      }
    } catch (e) {}
    try { button.call("simulateClickActivationLaunchForBundleIdentifier:completion:", bundle, null); }
    catch (e) { log("CameraClick: Camera Control launch: " + e); }
  }

  function screenIsOn() {
    let on = true;
    try {
      const scene = buttonValue(button, "captureButtonWindowScene");
      if (scene) {
        const light = buttonValue(scene, "backlightController");
        if (light) {
          const value = buttonValue(light, "screenIsOn");
          if (value !== null && value !== undefined) on = !!value;
        }
      }
    } catch (e) { log("CameraClick: screen state: " + e); }
    return on;
  }

  function poll() {
    if (!active || epoch !== cameraEpoch) return;
    try {
      if (buttonValue(button, "buttonActiveAssertion")) { after(0.05, poll); return; }
      if (w === 0 && !screenIsOn()) {
        launch();
        w = 1;
        after(0.5, poll);
        return;
      }
      w = 0;
      launch();
    } catch (e) { log("CameraClick: Camera Control: " + e); }
  }

  after(0.05, poll);
}

// ---------------- iPhone Duo pill geometry ----------------
// attached_pill(): SBSystemActionPreviewAssertion -isProminent says NO while
// linked, so the preview is drawn around the camera like other elements.
// always() writes a native "return NO" into SpringBoard, as the original did
// with method_setImplementation; no call back into this app is needed and it
// works on every thread. It is put back when the tweak is switched off.
let prominentInstalled = false;

function installDuoPillHook() {
  if (!device.duo || prominentInstalled) return true;
  if (!cls("SBSystemActionPreviewAssertion")) return false;
  always("SBSystemActionPreviewAssertion", "isProminent", false);
  prominentInstalled = true;
  log("CameraClick: Duo preview pill answered NO");
  return true;
}

if (device.duo && !installDuoPillHook()) {
  let attempts = 0;
  let stop = null;
  stop = every(3, () => {
    attempts++;
    if (installDuoPillHook() || attempts >= 400) {
      if (stop) stop();
    }
  });
}

// ---------------- main hook + life cycle ----------------
const hooked = hook("SBCaptureHardwareButton", "_handleButtonDownAtTimestamp:isAccessibilityEvent:", (self, orig) => {
  if (!active) return orig();
  try {
    if (!nativeHeld || !sameObject(self, heldButton)) attachButton(self);
  } catch (e) { log("CameraClick: hold click counter: " + e); }
  const result = orig();
  try { handlePress(self); } catch (e) { log("CameraClick: press: " + e); }
  return result;
});
if (!hooked) log("CameraClick: could not hook SBCaptureHardwareButton (this build may not have Camera Control)");

if (hooked) {
  const initialButton = captureButton();
  if (initialButton) attachButton(initialButton);
  else log("CameraClick: waiting for the Camera Control button; the first press connects it");
}

onPrefs(() => {
  const a = currentActions();
  log("CameraClick: one=" + a[1] + ", two=" + a[2] + ", three=" + a[3]);
});

onSwitch((on) => {
  if (on) {
    active = true;
    clickTimerGen++;
    cameraEpoch++;
    actionButtonTimerGen++;
    clickCount = 0;
    nativeHeld = false;
    heldButton = null;
    savedClickCount = null;
    if (hooked) {
      const b = captureButton();
      if (b) attachButton(b);
    }
    log("CameraClick: on");
  } else {
    active = false;
    clickTimerGen++;
    cameraEpoch++;
    clickCount = 0;
    try { releaseActionButton(); } catch (e) {}
    restoreNative();
    log("CameraClick: off (Camera Control back to iOS)");
  }
});

const a0 = currentActions();
log("CameraClick ready on iOS " + device.system + " (" + device.model + "): one=" + a0[1] +
    ", two=" + a0[2] + ", three=" + a0[3]);
