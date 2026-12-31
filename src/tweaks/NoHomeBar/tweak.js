// NoHomeBar for jinsb - hides the visual home indicator on iOS 26/27.
//
// The indicator scope follows sahinkaa/NoHomeBar26 (GPL-3.0): SpringBoard's
// SBHomeGrabberView creates the app/system indicator visuals with
// -_newPillView and -_newHomeAffordanceView, while CoverSheet's
// CSHomeAffordanceView creates the lock-screen ones with
// -_newHomeAffordanceView, -_newStaticColorPillView,
// -_newLumaDodgePillView and -_newAlwaysOnHomeAffordancePillView. The views
// they return are the concrete visual leaves MTLumaDodgePillView,
// MTStaticColorPillView, CSAlwaysOnHomeAffordancePillView and
// SBFHomeAffordanceView.
//
// This jinsb port remembers the views returned by those factory methods,
// sets their alpha to 0 at creation, and clamps -setAlpha: to 0 only for
// those marked views by hooking the four concrete visual classes (never
// UIView as a whole). Parent gesture containers, frames, safe areas and hit
// testing are untouched, so swipe-up and app switching keep working. All
// hooked methods are main-thread UIKit methods.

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

const MAX_MARKED = 64;

const marked = [];                 // views created by the home-indicator factories
const factoryDone = {};
const visualDone = {};

function remember(view) {
  marked.push(view);
  if (marked.length > MAX_MARKED) marked.shift();
}

// True only for a view one of the home-indicator factories returned.
function isMarked(view) {
  if (!view) return false;
  for (let i = marked.length - 1; i >= 0; i--) {
    try { if (view.isEqual_(marked[i])) return true; } catch (e) { return false; }
  }
  return false;
}

function installVisual(name) {
  if (visualDone[name]) return true;
  if (!cls(name)) return false;    // class not loaded yet (or not on this build)
  visualDone[name] = true;
  hook(name, "setAlpha:", (self, orig, alpha) => {
    orig(isMarked(self) ? 0 : alpha);
  });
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
      if (view) {
        remember(view);
        view.setAlpha_(0);
      }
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

// CoverSheet (and occasionally other frameworks) can load after jinsb starts
// its scripts, so retry a few times until the classes exist.
if (!installMissing()) {
  let attempts = 0;
  let stop = null;
  stop = every(2, () => {
    attempts++;
    if (installMissing() || attempts >= 15) {
      if (stop) stop();
    }
  });
}

log("NoHomeBar ready on iOS " + device.system + " (" + device.model + ")");
