// NoHomeBar for jinsb - hides the visual home indicator on iOS 26/27.
//
// The indicator classes follow the SpringBoard/CoverSheet split also described
// by sahinkaa/NoHomeBar26 (GPL-3.0): SpringBoard's SBHomeGrabberView creates
// app/system indicator visuals with -_newPillView and -_newHomeAffordanceView,
// while CoverSheet's CSHomeAffordanceView creates the Lock Screen ones with
// -_newHomeAffordanceView, -_newStaticColorPillView, -_newLumaDodgePillView and
// -_newAlwaysOnHomeAffordancePillView. The returned views are the concrete
// visual leaves MTLumaDodgePillView, MTStaticColorPillView,
// CSAlwaysOnHomeAffordancePillView and SBFHomeAffordanceView.
//
// 1.0.0 only hid views returned by the factory hooks. On the Lock Screen an
// indicator instance can be created outside those factories (or before they
// are hooked), and then setAlpha: ran through to the original and showed the
// bar again. 1.1.0 therefore forces alpha 0 for every instance of the four
// concrete visual classes (these classes are only the home-indicator visuals;
// their parent gesture containers and every other view class are untouched),
// and keeps the factory hooks to zero the alpha immediately on creation.
//
// Parent gesture containers, frames, safe areas and hit testing are untouched,
// so swipe-up and app switching keep working. All hooked methods are
// main-thread UIKit methods. CoverSheet can load after jinsb starts, so hook
// installation is retried for up to 20 minutes until every class is present.

const FACTORIES = [
  ["SBHomeGrabberView", "_newPillView"],
  ["SBHomeGrabberView", "_newHomeAffordanceView"],
  ["CSHomeAffordanceView", "_newHomeAffordanceView"],
  ["CSHomeAffordanceView", "_newStaticColorPillView"],
  ["CSHomeAffordanceView", "_newLumaDodgePillView"],
  ["CSHomeAffordanceView", "_newAlwaysOnHomeAffordancePillView"],
];

const VISUAL_CLASSES = [
  "MTLumaDodgePillView",
  "MTStaticColorPillView",
  "CSAlwaysOnHomeAffordancePillView",
  "SBFHomeAffordanceView",
];

const factoryDone = {};
const visualDone = {};

function hideExisting(name) {
  try {
    for (const view of views(name)) {
      try { view.setAlpha_(0); } catch (e) {}
    }
  } catch (e) {}
}

function installVisual(name) {
  if (visualDone[name]) return true;
  if (!cls(name)) return false;    // class not loaded yet (or not on this build)
  visualDone[name] = true;
  hook(name, "setAlpha:", (self, orig, alpha) => {
    orig(0);                       // these four classes are only home indicator visuals
  });
  // An indicator created before the hook was installed is already at alpha 1;
  // zero it right away as well (important for the existing Lock Screen view).
  hideExisting(name);
  return true;
}

function installFactory(className, selector) {
  const key = className + " " + selector;
  if (factoryDone[key]) return true;
  if (!cls(className)) return false;
  factoryDone[key] = true;
  hook(className, selector, (self, orig) => {
    const view = orig();
    try {
      if (view) view.setAlpha_(0);
    } catch (e) {
      log("NoHomeBar: " + className + " " + selector + ": " + e);
    }
    // Return nothing on purpose: jinsb then passes the original factory's
    // result registers (and their ownership) straight through to the caller.
  });
  return true;
}

function installMissing() {
  let all = true;
  for (const [className, selector] of FACTORIES) {
    if (!installFactory(className, selector)) all = false;
  }
  for (const name of VISUAL_CLASSES) {
    if (!installVisual(name)) all = false;
  }
  return all;
}

// CoverSheet (and occasionally MaterialKit / SpringBoardFoundation) may load
// after jinsb starts its scripts. Retry for up to 20 minutes, stopping as soon
// as all six factories and all four visual classes are hooked.
if (!installMissing()) {
  let attempts = 0;
  let stop = null;
  stop = every(3, () => {
    attempts++;
    if (installMissing() || attempts >= 400) {
      if (stop) stop();
    }
  });
}

log("NoHomeBar ready on iOS " + device.system + " (" + device.model + ")");
