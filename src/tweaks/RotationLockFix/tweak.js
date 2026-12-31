// RotationLockFix for jinsb - keep Rotation Lock enforced on iOS 27.1.
//
// iOS 27.1 introduced resizable / scene-driven orientations and separate
// display orientation locks on the iPhone Duo. In some apps the Control Center
// Rotation Lock is on but the app scene still rotates.
//
// This tweak enforces the user's lock in three places on SpringBoard's main
// thread, leaving everything untouched while Rotation Lock is off:
//
//   1. -[SBOrientationLockManager isEffectivelyLocked] returns YES whenever the
//      user lock is set (isUserLocked), and -effectiveLockedOrientation falls
//      back to userLockOrientation. This makes every SpringBoard subsystem
//      see the lock even when iOS 27.1's effective-lock check says otherwise.
//   2. -[SBDeviceApplicationSceneHandle supportedInterfaceOrientations]:
//      when locked, an app's orientation mask is narrowed to the locked
//      orientation if the app supports it; apps that only support another
//      orientation are left as they are.
//   3. -[SpringBoard interfaceOrientationForRawOrientation:validOrientation:
//      ignoringHomeScreenRotationStyle:onWindowScene:] and its underscore
//      variant return the locked interface orientation instead of the raw
//      device orientation while locked.
//
// Orientation enum values are UIKit's: 1 portrait, 2 portrait upside down,
// 3 landscape left, 4 landscape right. The orientation mask is 1 << value.

const LOCK_MANAGER = "SBOrientationLockManager";
const SCENE_HANDLE = "SBDeviceApplicationSceneHandle";
const SPRINGBOARD = "SpringBoard";

const ORIENTATION_SELECTORS = [
  "interfaceOrientationForRawOrientation:validOrientation:ignoringHomeScreenRotationStyle:onWindowScene:",
  "_interfaceOrientationForRawOrientation:validOrientation:ignoringHomeScreenRotationStyle:onWindowScene:",
];

function validOrientation(value) {
  return value === 1 || value === 2 || value === 3 || value === 4;
}

function lockManager() {
  try {
    const managerClass = cls(LOCK_MANAGER);
    return managerClass ? managerClass.sharedInstance() : null;
  } catch (e) {
    return null;
  }
}

// Returns the locked UIInterfaceOrientation (1-4), or 0 when not locked.
function lockedOrientation() {
  try {
    const manager = lockManager();
    if (!manager) return 0;
    let locked = false;
    try { locked = !!manager.isEffectivelyLocked(); } catch (e) {}
    if (!locked) {
      try { locked = !!manager.isUserLocked(); } catch (e) {}
    }
    if (!locked) return 0;
    let orientation = 0;
    try { orientation = Number(manager.effectiveLockedOrientation()); } catch (e) {}
    if (!validOrientation(orientation)) {
      try { orientation = Number(manager.userLockOrientation()); } catch (e) { orientation = 0; }
    }
    return validOrientation(orientation) ? orientation : 0;
  } catch (e) {
    return 0;
  }
}

if (cls(LOCK_MANAGER)) {
  // A user-enabled lock must count as an effective lock even if the stock
  // effective-lock check misses the current scene/app.
  hook(LOCK_MANAGER, "isEffectivelyLocked", (self, orig) => {
    try { if (orig()) return true; } catch (e) {}
    try { return !!self.isUserLocked(); } catch (e) { return false; }
  });

  // Provide the locked orientation whenever the user lock exists.
  hook(LOCK_MANAGER, "effectiveLockedOrientation", (self, orig) => {
    let orientation = 0;
    try { orientation = Number(orig()); } catch (e) {}
    if (validOrientation(orientation)) return orientation;
    try { orientation = Number(self.userLockOrientation()); } catch (e) { orientation = 0; }
    return validOrientation(orientation) ? orientation : 0;
  });
}

// Narrow the reported app-scene orientation mask to the locked orientation
// when the app supports it. A landscape-only app while locked in portrait keeps
// its own mask rather than being handed an unsupported orientation.
if (cls(SCENE_HANDLE)) {
  hook(SCENE_HANDLE, "supportedInterfaceOrientations", (self, orig) => {
    let mask = 0;
    try { mask = Number(orig()); } catch (e) { return 0; }
    const orientation = lockedOrientation();
    if (!orientation) return mask;
    const lockedMask = 1 << orientation;
    return (mask & lockedMask) ? lockedMask : mask;
  });
}

// SpringBoard's own raw-orientation -> interface-orientation mapping.
if (cls(SPRINGBOARD)) {
  for (const selector of ORIENTATION_SELECTORS) {
    hook(SPRINGBOARD, selector, (self, orig) => {
      const orientation = lockedOrientation();
      if (orientation) return orientation;
      return orig();
    });
  }
}

log("RotationLockFix ready on iOS " + device.system + " (" + device.model + ")");
