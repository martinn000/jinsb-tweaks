// DuoLeft for jinsb - a port of elixss/DuoLeft (GPL-3.0) to a jinsb script.
//
// Original: https://github.com/elixss/DuoLeft
// Based on DuoMirror of jinsb (https://github.com/34306/jinsb).
//
// The closed two-display iPhone (iPhone19,4) for the left hand: dock, status
// cluster and the layout of apps on the left side. Only the closed phone's
// cover display is touched; the wide display is left alone. The Dynamic
// Island is always left in its normal position.
//
//   dock      SpringBoard asks one method for the dock's edge (UIRectEdge).
//   cluster   its place follows the system reading direction; the bounds
//             origin of the view around it is moved instead (SpringBoard sets
//             frames again and again, never that origin, and touches follow).
//   icons     take the column that gets free on the right, below the camera;
//             the App Library and the widget page too.
//   apps      bar position, edge/corner insets and status-bar occlusion are
//             answered for the left side.
//   gesture   two taps on the side edge where the controls are NOT move the
//             controls to that side. A narrow transparent window takes them.
//
// Differences from the original app tweak:
//   * A jinsb script cannot add %new methods to UIWindow or write its own
//     prefs. The two tap gestures therefore use a recognizer as its own
//     target (the FreePIP technique: hook -setEnabled: by identity), and the
//     side changed by a double-tap lasts until the script restarts; use the
//     "Controls on the left" switch in jinsb's Tweaks tab to make it persist.
//   * The script API's whenGone() only takes a scalar argument, so stock
//     bounds / insets are restored when the tweak is switched off or the
//     timer re-runs, not by a rect dead-man message. Window hiding still uses
//     whenGone(). A respring always restores the stock layout.
//   * UIView animations are applied immediately (ideas block arguments are
//     not accepted by the script bridge).
//   * "tapWindow" is exposed as a switch (off by default).
//   * The status cluster is hidden in app scenes and on the Lock Screen of the
//     cover display; the Home Screen keeps the normal full-size DuoLeft
//     cluster. Lock Screen quick actions move from the right rail to the left.
//   * Holding the Home Screen status cluster for 8 seconds toggles DuoLeft
//     between on and off for this run (stock layout while off).

const DL_LEFT = 2;          // UIRectEdgeLeft; also the bar position "leading"
const DL_RIGHT = 8;         // UIRectEdgeRight
const DL_TRAILING = 3;      // bar position
const DL_HIDDEN = 2;        // iconManagerContentVisibility
const DL_CLUSTER = 88.0;    // width of the cluster on the cover display
const DL_AXIS = 7.7;        // the cluster's box is mirrored; visible part stands 3.8 pt beside the middle
const DL_EDGE = 16.0;       // width of the window that takes the taps
const STATE_ENDED = 3;      // UIGestureRecognizerStateEnded
const ZERO_RECT = [0, 0, 0, 0];

const DEFAULTS = {
  left: true,
  gesture: true,
  apps: true,
  cameraApps: true,
  camera: true,
  clusterX: 0,
  tapWindow: false,
};

// ---------------- small helpers ----------------
let logCount = 0;
function note(msg) {
  try { log("DuoLeft: " + msg); } catch (e) {}
}

function fail(what, e) {
  if (logCount < 80 || logCount % 20 === 0) note(what + ": " + e);
  logCount++;
}

function nowSec() { return Date.now() / 1000; }

function fmt(v) {
  const n = Number(v);
  if (!isFinite(n)) return "0";
  return String(Math.round(n * 10) / 10);
}

function same(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  try { return !!a.call("isEqual:", b); } catch (e) { return false; }
}

function inList(list, item) {
  for (let i = 0; i < list.length; i++) if (same(list[i], item)) return true;
  return false;
}

function pairFind(pairs, key) {
  for (let i = 0; i < pairs.length; i++) if (same(pairs[i].key, key)) return pairs[i];
  return null;
}

function rectEmpty(r) { return !r || r[2] <= 0 || r[3] <= 0; }
function upright(size) { return size && size[0] > 0 && size[0] < size[1]; }
function rectEqual(a, b) {
  return Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01 &&
         Math.abs(a[2] - b[2]) < 0.01 && Math.abs(a[3] - b[3]) < 0.01;
}
function sameInsets(a, b) {
  return Math.abs(a[0] - b[0]) < 0.5 && Math.abs(a[1] - b[1]) < 0.5 &&
         Math.abs(a[2] - b[2]) < 0.5 && Math.abs(a[3] - b[3]) < 0.5;
}

function rawPref(key) {
  try {
    const v = pref(key);
    if (v === undefined || v === null) return DEFAULTS[key];
    return v;
  } catch (e) { return DEFAULTS[key]; }
}
function prefBool(key) { return !!rawPref(key); }
function prefNum(key) {
  const n = Number(rawPref(key));
  return isFinite(n) ? n : 0;
}

// ---------------- state ----------------
let dlEnabled = true;
let dlSideOverride = null;
let dlLastPrefLeft = prefBool("left");

const dlCameraPairs = [];       // { key: scene, camera: CGRect }
let dlCoverW = 0;
let dlCoverH = 0;
let dlCoverScene = null;

let dlStockInsets = [];         // { key: config, insets: UIEdgeInsets }
let dlDocks = [];
let dlRoots = [];
let dlBars = [];
let dlLibrary = [];
let dlToday = [];
let dlSearched = 0;

let dlStrip = null;
let dlButton = null;
const edgeRecognizers = [];
const clusterRecognizers = [];

let dlHeld = null;
let dlHeldPage = 0;
let dlHeldUntil = 0;

let dlWasClosed = false;
let dlFirst = true;
let dlLastSide = -1;
const knownAppHandles = [];
const hiddenAppClusters = [];   // { bar, inner, cluster } app status clusters hidden on the cover display
const lockHiddenClusters = [];  // Home/status-bar clusters hidden while the Lock Screen is visible
const lockFakeBars = [];        // CoverSheet fake status bars hidden on the Lock Screen
const holdRecognizers = [];     // 8-second hold recognizers on the status cluster
const holdEntries = [];         // { cluster, recognizer }
let dlLastHoldToggle = 0;
const madeResolvers = {};
let dlHidingAppCluster = false;
let dlDockGlassLogged = false;

function dlLeft() {
  if (!dlEnabled) return false;
  if (dlSideOverride !== null) return dlSideOverride;
  return prefBool("left");
}
function dlApps() { return dlLeft() && prefBool("apps"); }

function syncSideFromPref() {
  const p = prefBool("left");
  if (p !== dlLastPrefLeft) {
    dlLastPrefLeft = p;
    dlSideOverride = p;
  }
}

// ---------------- display / scene discovery ----------------
function dlCamera(scene) {
  if (!scene) return ZERO_RECT;
  const kept = pairFind(dlCameraPairs, scene);
  if (kept) return kept.camera;
  let camera = ZERO_RECT;
  try {
    const screen = scene.screen();
    if (screen) {
      const b = screen.bounds();
      let w = Number(b[2]), h = Number(b[3]);
      if (w > h) { const t = w; w = h; h = t; }
      if (w > 300 && w < 500) {
        const metricsClass = cls("SBSystemApertureLayoutMetrics");
        const metrics = metricsClass ? metricsClass.metricsForWindowScene_(scene) : null;
        if (metrics) {
          const f = metrics.call("frameForSensorRegionInBounds:orientation:prefersHorizontalStatusBar:",
                                 [0, 0, w, h], 1, false);
          if (f && Number(f[2]) > 0 && (Number(f[0]) + Number(f[2]) / 2) > w * 0.6) {
            camera = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
            dlCoverW = w;
            dlCoverH = h;
            dlCoverScene = scene;
          }
        }
      }
      dlCameraPairs.push({ key: scene, camera: camera });
      note("display " + Math.round(w) + " x " + Math.round(h) + ": " +
           (rectEmpty(camera) ? "left alone"
                              : ("{" + camera.map(v => fmt(v)).join(", ") + "}")));
    }
  } catch (e) { fail("camera", e); }
  return camera;
}

function dlIsCover(scene) { return !rectEmpty(dlCamera(scene)); }

let dlClosedLooked = 0;
let dlClosedValue = false;
function dlClosed() {
  if (!dlCoverScene) return false;
  const now = nowSec();
  if (now - dlClosedLooked < 0.5) return dlClosedValue;
  dlClosedLooked = now;
  try {
    const state = Number(dlCoverScene.activationState());
    dlClosedValue = state <= 1 && state >= 0;
  } catch (e) { fail("closed", e); }
  return dlClosedValue;
}

function dlLeftNow(scene) {
  if (!dlLeft() || !dlIsCover(scene)) return false;
  if (dlApps()) return true;
  try {
    const home = scene.homeScreenController();
    return !!(home && Number(home.iconManagerContentVisibility()) !== DL_HIDDEN);
  } catch (e) { fail("left now", e); return false; }
}

// ---------------- status cluster in apps ----------------
// The Home Screen keeps the normal full-size cluster; in app scenes on the
// cover display the status cluster is hidden completely.
function dlClusterViews(bar) {
  let inner = bar;
  if (!bar.respondsToSelector_("foregroundView")) {
    const subs = bar.subviews();
    inner = subs && subs.length ? subs[0] : null;
  }
  let cluster = null;
  if (inner && inner.respondsToSelector_("foregroundView")) cluster = inner.foregroundView();
  return { inner: inner, cluster: cluster };
}

// ---------------- hold the status cluster for 8 s ----------------
// A UILongPressGestureRecognizer is its own target-action (action: -setEnabled:)
// and the -setEnabled: hook recognises it by identity. It stays installed when
// the tweak is toggled off, so the same gesture turns it back on.
function dlHoldRecognizerFor(cluster) {
  if (!cluster) return;
  for (let i = 0; i < holdEntries.length; i++) {
    if (same(holdEntries[i].cluster, cluster)) return;
  }
  try {
    const clsLong = cls("UILongPressGestureRecognizer");
    if (!clsLong) return;
    const alloc = clsLong.alloc();
    const rec = alloc.initWithTarget_action_(alloc, "setEnabled:");
    if (!rec) return;
    rec.setMinimumPressDuration_(8.0);
    try { rec.setCancelsTouchesInView_(false); } catch (e) {}
    try { rec.setDelaysTouchesBegan_(false); } catch (e) {}
    try { rec.setDelaysTouchesEnded_(false); } catch (e) {}
    cluster.addGestureRecognizer_(rec);
    if (holdRecognizers.length >= 32) holdRecognizers.shift();
    if (holdEntries.length >= 32) holdEntries.shift();
    holdRecognizers.push(rec);
    holdEntries.push({ cluster: cluster, recognizer: rec });
  } catch (e) { fail("hold gesture", e); }
}

function dlEnsureHoldRecognizers() {
  try {
    const bars = views("SBStatusBarWindow");
    for (let i = 0; i < bars.length; i++) {
      try {
        const bar = bars[i].statusBar();
        if (!bar) continue;
        const scene = bars[i].windowScene();
        if (!dlIsCover(scene)) continue;
        const pair = dlClusterViews(bar);
        if (pair.cluster) dlHoldRecognizerFor(pair.cluster);
      } catch (e) {}
    }
  } catch (e) {}
}

function dlToggleByHold() {
  const now = nowSec();
  if (now - dlLastHoldToggle < 1.5) return;
  dlLastHoldToggle = now;
  if (dlEnabled) {
    note("turned off by holding the status cluster");
    dlCleanup();
  } else {
    note("turned on by holding the status cluster");
    dlEnabled = true;
    dlHeld = null;
    dlHeldUntil = 0;
    dlSideOverride = null;
    dlLastPrefLeft = prefBool("left");
    dlLastSide = -1;
    try { dlApply(true); } catch (e) { fail("hold toggle", e); }
  }
}

function dlTransformOf(view) {
  try {
    const t = view.transform();
    if (t && t.length >= 6) {
      return [Number(t[0]), Number(t[1]), Number(t[2]), Number(t[3]), Number(t[4]), Number(t[5])];
    }
  } catch (e) {}
  return [1, 0, 0, 1, 0, 0];
}

function dlSameTransform(a, b) {
  for (let i = 0; i < 6; i++) if (Math.abs(a[i] - b[i]) > 0.0001) return false;
  return true;
}

// Earlier versions of this port scaled the foreground view; put any leftover
// transform back to normal (the cluster itself is transformed by UIKit only
// for this tweak).
function dlNormalizeCluster(cluster) {
  if (!cluster) return;
  try {
    if (!dlSameTransform(dlTransformOf(cluster), [1, 0, 0, 1, 0, 0])) {
      cluster.call("setTransform:", [1, 0, 0, 1, 0, 0]);
    }
  } catch (e) {}
}

function dlClusterOnCover(bar, size, scene) {
  if (scene) return dlIsCover(scene);
  return dlCoverW > 0 && Math.abs(size[0] - dlCoverW) < 0.5 && Math.abs(size[1] - dlCoverH) < 0.5;
}

function dlSetClusterHidden(cluster, hidden) {
  if (!cluster) return;
  if (dlHidingAppCluster) return;
  dlHidingAppCluster = true;
  try {
    if (!!cluster.isHidden() !== hidden) cluster.setHidden_(hidden);
  } catch (e) { fail("hide status cluster", e); }
  finally { dlHidingAppCluster = false; }
}

// ---------------- Lock Screen ----------------
function dlLockScreenShowing(scene) {
  if (!scene) return false;
  try {
    const mgr = scene.lockScreenManager();
    if (mgr) {
      if (mgr.respondsToSelector_("isLockScreenVisible") && mgr.isLockScreenVisible()) return true;
      if (mgr.respondsToSelector_("isLockScreenActive") && mgr.isLockScreenActive()) return true;
    }
  } catch (e) {}
  try {
    const csp = scene.coverSheetPresentationManager();
    if (csp && csp.respondsToSelector_("isPresented") && csp.isPresented()) return true;
  } catch (e) {}
  return false;
}

function dlHideLockCluster(bar) {
  if (!dlEnabled || !bar) return;
  try {
    const pair = dlClusterViews(bar);
    const cluster = pair.cluster;
    if (!cluster) return;
    dlNormalizeCluster(cluster);
    let entry = null;
    for (let i = 0; i < lockHiddenClusters.length; i++) {
      if (same(lockHiddenClusters[i].cluster, cluster)) { entry = lockHiddenClusters[i]; break; }
    }
    if (!entry) {
      if (lockHiddenClusters.length >= 8) lockHiddenClusters.shift();
      entry = { cluster: cluster };
      lockHiddenClusters.push(entry);
    }
    dlSetClusterHidden(cluster, true);
  } catch (e) { fail("lock screen cluster", e); }
}

function dlShowLockClusters() {
  for (let i = 0; i < lockHiddenClusters.length; i++) {
    const c = lockHiddenClusters[i].cluster;
    if (!c) continue;
    dlNormalizeCluster(c);
    dlSetClusterHidden(c, false);
  }
  lockHiddenClusters.length = 0;
}

function dlHideFakeStatusBar(view) {
  if (!dlEnabled || !view) return;
  try {
    const win = view.window();
    const scene = win ? win.windowScene() : null;
    if (!dlIsCover(scene)) return;
    if (!view.respondsToSelector_("fakeStatusBar")) return;
    const fake = view.fakeStatusBar();
    if (!fake) return;
    let known = false;
    for (let i = 0; i < lockFakeBars.length; i++) if (same(lockFakeBars[i], fake)) { known = true; break; }
    if (!known) {
      if (lockFakeBars.length >= 8) lockFakeBars.shift();
      lockFakeBars.push(fake);
    }
    dlSetClusterHidden(fake, true);
  } catch (e) { fail("fake status bar", e); }
}

function dlRefreshFakeStatusBars() {
  if (!dlEnabled) return;
  const covers = views("CSCoverSheetView");
  for (let i = 0; i < covers.length; i++) dlHideFakeStatusBar(covers[i]);
}

// Move the Lock Screen quick-action buttons from the right-hand rail to the
// left side on the cover display. Mirrors their window frames symmetrically.
function dlApplyWindowRect(view, rect) {
  try {
    const sup = view.superview();
    if (!sup) return;
    const local = sup.call("convertRect:fromView:", rect, null);
    const arr = [Number(local[0]), Number(local[1]), Number(local[2]), Number(local[3])];
    if (rectEqual(view.frame(), arr)) return;
    const tx = cls("CATransaction");
    if (tx) {
      tx.begin();
      tx.setDisableActions_(true);
      view.setFrame_(arr);
      tx.commit();
    } else {
      view.setFrame_(arr);
    }
  } catch (e) {}
}

function dlWindowRect(view) {
  try {
    const b = view.bounds();
    const r = view.call("convertRect:toView:", b, null);
    return [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3])];
  } catch (e) { return null; }
}

function dlMoveQuickActionView(view, W) {
  if (!view) return;
  try {
    if (view.isHidden()) return;
    const r = dlWindowRect(view);
    if (!r) return;
    if (r[0] + r[2] / 2 <= W / 2) return;
    const mirrored = [W - (r[0] + r[2]), r[1], r[2], r[3]];
    dlApplyWindowRect(view, mirrored);
  } catch (e) {}
}

// SpringBoard sets the quick-action button frames/centres while animating
// the Lock Screen in. Mirror the value before the original setter runs, so
// wake animations target the left side directly instead of flashing right.
function dlMirrorQuickActionFrame(view, frame) {
  try {
    if (!dlEnabled) return null;
    const sup = view.superview();
    const win = view.window();
    if (!sup || !win) return null;
    const scene = win.windowScene();
    if (!dlIsCover(scene)) return null;
    const W = Number(win.bounds()[2]);
    if (!(W > 0)) return null;
    const r = sup.call("convertRect:toView:", frame, null);
    const wx = Number(r[0]), wy = Number(r[1]), ww = Number(r[2]), wh = Number(r[3]);
    if (!(ww > 0) || wx + ww / 2 <= W / 2) return null;
    const mirrored = [W - (wx + ww), wy, ww, wh];
    const local = sup.call("convertRect:fromView:", mirrored, null);
    return [Number(local[0]), Number(local[1]), Number(local[2]), Number(local[3])];
  } catch (e) { return null; }
}

function dlMirrorQuickActionCenter(view, center) {
  try {
    if (!dlEnabled) return null;
    const sup = view.superview();
    const win = view.window();
    if (!sup || !win) return null;
    const scene = win.windowScene();
    if (!dlIsCover(scene)) return null;
    const W = Number(win.bounds()[2]);
    if (!(W > 0)) return null;
    const c = sup.call("convertPoint:toView:", center, null);
    const wx = Number(c[0]), wy = Number(c[1]);
    if (wx <= W / 2) return null;
    const local = sup.call("convertPoint:fromView:", [W - wx, wy], null);
    return [Number(local[0]), Number(local[1])];
  } catch (e) { return null; }
}

function dlMoveQuickActions(qv) {
  if (!dlEnabled || !qv) return;
  try {
    const win = qv.window();
    const scene = win ? win.windowScene() : null;
    if (!dlIsCover(scene)) return;
    const W = Number(win.bounds()[2]);
    if (!(W > 0)) return;
    const bs = qv.buttons();
    let count = 0, allRight = true;
    if (bs) {
      for (let i = 0; i < bs.length; i++) {
        try {
          const b = bs[i];
          if (!b || b.isHidden()) continue;
          count++;
          const r = dlWindowRect(b);
          if (!r || r[0] + r[2] / 2 <= W / 2) allRight = false;
        } catch (e) {}
      }
    }
    if (count > 0 && allRight && bs) {
      for (let i = 0; i < bs.length; i++) dlMoveQuickActionView(bs[i], W);
    }
    try {
      if (qv.respondsToSelector_("focusButton")) dlMoveQuickActionView(qv.focusButton(), W);
    } catch (e) {}
  } catch (e) { fail("quick actions", e); }
}

function dlRefreshQuickActions() {
  if (!dlEnabled) return;
  const viewsList = views("CSQuickActionsView");
  for (let i = 0; i < viewsList.length; i++) dlMoveQuickActions(viewsList[i]);
}

function dlHideAppCluster(bar) {
  if (!dlEnabled || !bar) return;
  try {
    const around = bar.superview();
    if (!around) return;
    const ab = around.bounds();
    const size = [Number(ab[2]), Number(ab[3])];
    let scene = null;
    try {
      const w = bar.window();
      scene = w ? w.windowScene() : null;
    } catch (e) {}
    if (!dlClusterOnCover(bar, size, scene)) return;      // wide display: left alone
    const pair = dlClusterViews(bar);
    const cluster = pair.cluster;
    const inner = pair.inner;
    if (!cluster) return;
    dlNormalizeCluster(cluster);
    let entry = null;
    for (let i = 0; i < hiddenAppClusters.length; i++) {
      const e = hiddenAppClusters[i];
      if ((e.cluster && same(e.cluster, cluster)) || (inner && e.inner && same(e.inner, inner))) {
        entry = e;
        break;
      }
    }
    if (!entry) {
      if (hiddenAppClusters.length >= 32) hiddenAppClusters.shift();
      entry = { bar: bar, inner: inner || null, cluster: cluster };
      hiddenAppClusters.push(entry);
    } else {
      entry.bar = bar;
      entry.inner = inner || entry.inner;
      entry.cluster = cluster;
    }
    dlSetClusterHidden(cluster, true);
  } catch (e) { fail("app cluster", e); }
}

// Re-hide after SpringBoard lays out an app status bar, in case it set the
// cluster visible again in the same pass.
function dlRehideAppStatusBar(sb) {
  if (!dlEnabled || dlHidingAppCluster || !sb) return;
  try {
    let entry = null;
    for (let i = 0; i < hiddenAppClusters.length; i++) {
      const e = hiddenAppClusters[i];
      if (e.inner && same(e.inner, sb)) { entry = e; break; }
    }
    if (!entry) return;
    if (!sb.respondsToSelector_("foregroundView")) return;
    const cluster = sb.foregroundView();
    if (!cluster) return;
    entry.cluster = cluster;
    dlNormalizeCluster(cluster);
    dlSetClusterHidden(cluster, true);
  } catch (e) { fail("app cluster", e); }
}

// ---------------- shifting views ----------------
// Everything inside the view is drawn dx right and dy down (0 = as
// SpringBoard has it). keep is kept for parity with the original signature.
function dlShift(view, dx, dy, keep) {
  if (!view) return false;
  try {
    const b = view.bounds();
    const ox = -dx, oy = -dy;
    if (Math.abs(Number(b[0]) - ox) < 0.5 && Math.abs(Number(b[1]) - oy) < 0.5) return false;
    view.call("setBounds:", [ox, oy, Number(b[2]), Number(b[3])]);
    return true;
  } catch (e) { fail("shift", e); return false; }
}

function dlClusterShift(bar, around) {
  const W = Number(around.bounds()[2]);
  let inner = bar;
  if (!bar.respondsToSelector_("foregroundView")) {
    const subs = bar.subviews();
    inner = subs && subs.length ? subs[0] : null;
  }
  let cluster = null;
  if (inner && inner.respondsToSelector_("foregroundView")) cluster = inner.foregroundView();
  let f = ZERO_RECT;
  if (cluster) {
    const cb = cluster.bounds();
    f = cluster.call("convertRect:toView:", cb, around);
    f = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
  }
  const axis = DL_AXIS + prefNum("clusterX");
  const w = Number(f[2]);
  if (w <= 0) return DL_CLUSTER - W + axis;
  const mid = Number(f[0]) + w / 2;
  if (w < 140 && mid > W / 2) return W - 2 * mid + axis;
  return 0;
}

function dlCluster(win) {
  if (!win) return;
  try {
    const bar = win.statusBar();
    if (!bar) return;
    const around = bar.superview();
    if (!around) return;
    const ab = around.bounds();
    const size = [Number(ab[2]), Number(ab[3])];
    const scene = win.windowScene();
    if (dlLockScreenShowing(scene)) {
      dlHideLockCluster(bar);
      return;
    }
    if (lockHiddenClusters.length) dlShowLockClusters();
    try {
      const pair = dlClusterViews(bar);
      if (pair.cluster) {
        dlNormalizeCluster(pair.cluster);
        dlHoldRecognizerFor(pair.cluster);
      }
    } catch (e) {}
    const dx = upright(size) && dlLeftNow(scene) ? dlClusterShift(bar, around) : 0;
    if (dlShift(around, dx, 0, true)) note("status cluster moved by " + fmt(dx) + " pt");
  } catch (e) { fail("cluster", e); }
}

// ---------------- home screen grid ----------------
function dlSwap(config, top, under) {
  let now = config.portraitLayoutInsets();
  now = [Number(now[0]), Number(now[1]), Number(now[2]), Number(now[3])];
  const kept = pairFind(dlStockInsets, config);
  let stock;
  if (kept) {
    stock = kept.insets;
  } else {
    stock = now.slice();
    if (now[1] > now[3] && now[3] < 60 && now[1] > 60) {
      // set by an earlier run (no respring since): the numbers this phone ships with
      stock = [top, 27, now[2], 115];
    }
    if (stock[3] - stock[1] < 40) return false;     // no column kept free on the right: not this kind of page
    dlStockInsets.push({ key: config, insets: stock });
  }
  const want = stock.slice();
  const side = want[1];
  if (dlLeft()) {
    // The left sidebar (dock / cluster column) was 100 pt wide; keep its
    // margin tighter in every grid kind (pages, App Library, widgets).
    want[1] = Math.max(0, want[3] - 27);
    want[3] = side;
    want[0] = Math.max(want[0], under);
  }
  if (sameInsets(now, want)) return false;
  config.call("setPortraitLayoutInsets:", want);
  note("insets {" + now.map(fmt).join(", ") + "} -> {" + want.map(fmt).join(", ") + "}");
  return true;
}

function dlGrid(lists, top, under) {
  const seen = [];
  let changed = false;
  for (let i = 0; i < lists.length; i++) {
    try {
      const list = lists[i];
      const layout = list.layout();
      const config = layout ? layout.layoutConfiguration() : null;
      if (!config) continue;
      if (inList(seen, config)) continue;       // the pages share one configuration
      seen.push(config);
      if (dlSwap(config, top, under)) changed = true;
    } catch (e) { fail("grid", e); }
  }
  if (changed) {
    for (let i = 0; i < lists.length; i++) {
      try {
        const list = lists[i];
        list.setIconsNeedLayout();
        list.layoutIconsNow();
      } catch (e) {}
    }
  }
}

// ---------------- clusters of apps ----------------
// The status cluster is not shown at all inside app scenes on the cover
// display; it is only left visible on the Home Screen.
function dlAppCluster(bar) { dlHideAppCluster(bar); }

// The Dynamic Island is never moved by this version. Earlier versions shifted
// the view around SBSystemApertureViewController's container to the left; put
// its stock bounds origin back when upgrading without a respring.
function dlNormalizeIsland() {
  try {
    const apertureClass = cls("SBSystemApertureViewController");
    if (!apertureClass) return;
    const pills = views("SBSystemApertureContainerView");
    const seen = [];
    for (let i = 0; i < pills.length; i++) {
      try {
        let r = pills[i];
        for (let n = 0; r && n < 12 && !r.isKindOfClass_(apertureClass); n++) r = r.nextResponder();
        if (!r || !r.isKindOfClass_(apertureClass) || inList(seen, r)) continue;
        seen.push(r);
        const view = r.view();
        const around = view ? view.superview() : null;
        if (!around) continue;
        const b = around.bounds();
        if (Math.abs(Number(b[0])) > 0.01) {
          around.call("setBounds:", [0, Number(b[1]), Number(b[2]), Number(b[3])]);
          try { view.setNeedsLayout(); } catch (e) {}
          note("Dynamic Island restored to its normal position");
        }
      } catch (e) {}
    }
  } catch (e) {}
}

// ---------------- search for SpringBoard's views ----------------
function dlSearch() {
  dlDocks = views("SBFloatingDockView");
  dlRoots = views("SBRootFolderView");
  dlBars = views("SBStatusBarWindow");
  dlLibrary = views("_SBHLibraryPodIconListView");
  const today = [];
  const listClass = cls("SBIconListView");
  const contents = views("_SBHTodayContentView");
  for (let i = 0; i < contents.length; i++) {
    try {
      const subs = contents[i].subviews();
      for (let j = 0; j < subs.length; j++) {
        if (listClass && subs[j].isKindOfClass_(listClass)) today.push(subs[j]);
      }
    } catch (e) {}
  }
  dlToday = today;
  dlNormalizeIsland();
  dlSearched = nowSec();
  note("found " + dlLibrary.length + " library page(s), " + dlToday.length +
       " widget page(s), " + dlDocks.length + " dock(s), " + dlRoots.length +
       " home screen(s), " + dlBars.length + " status bar(s)");
}

// ---------------- placing elements ----------------
function dlPlace(animated) {
  // The Dynamic Island is left in its normal position in every case.
  for (let i = 0; i < dlBars.length; i++) {
    try { dlCluster(dlBars[i]); } catch (e) { fail("cluster", e); }
  }
}

// ---------------- apps ----------------
function dlTellApps() {
  let n = 0;
  const viewsList = views("SBDeviceApplicationSceneView");
  for (let i = 0; i < viewsList.length; i++) {
    try {
      const view = viewsList[i];
      const w = view.window();
      const scene = w ? w.windowScene() : null;
      if (!dlIsCover(scene)) continue;
      const handle = view.sceneHandle();
      if (!handle) continue;
      if (knownAppHandles.length < 40 && !inList(knownAppHandles, handle)) {
        knownAppHandles.push(handle);
        whenGone(handle, "reevaluateSafeAreaSettingsUsingAnimationSettings:", 0);
      }
      handle.call("reevaluateSafeAreaSettingsUsingAnimationSettings:", null);
      n++;
    } catch (e) { fail("app", e); }
  }
  const switcherClass = cls("SBMainSwitcherWindow");
  const wrappers = views("STUIStatusBar_Wrapper");
  for (let i = 0; i < wrappers.length; i++) {
    try {
      const w = wrappers[i].window();
      if (w && switcherClass && w.isKindOfClass_(switcherClass)) dlAppCluster(wrappers[i]);
    } catch (e) { fail("app cluster", e); }
  }
  note(n + " app page(s) laid out again");
}

// ---------------- page hold after switching sides ----------------
function dlHoldPage() {
  for (let i = 0; i < dlRoots.length; i++) {
    try {
      const root = dlRoots[i];
      const w = root.window();
      if (!w || !dlIsCover(w.windowScene())) continue;
      dlHeldPage = Number(root.currentPageIndex());
      dlHeld = root;
      dlHeldUntil = nowSec() + 3;
      return;
    } catch (e) { fail("page", e); }
  }
}

// ---------------- the gesture windows ----------------
function makeTapRecognizer(doubleTap) {
  const alloc = cls("UITapGestureRecognizer").alloc();
  const rec = alloc.initWithTarget_action_(alloc, "setEnabled:");
  if (doubleTap) rec.setNumberOfTapsRequired_(2);
  return rec;
}

function onEdgeTapped() {
  const next = !dlLeft();
  note("two taps on the " + (next ? "left" : "right") + " edge");
  try {
    const alloc = cls("UIImpactFeedbackGenerator").alloc();
    if (alloc) {
      const tick = alloc.initWithStyle_(1);       // UIImpactFeedbackStyleMedium
      if (tick) tick.impactOccurred();
    }
  } catch (e) {}
  dlSideOverride = next;
  after(0.02, () => {
    try { dlApply(true); } catch (e) { fail("apply", e); }
  });
}

function onClusterTapped() {
  note("a tap on the cluster's window");
  try {
    const win = dlButton;
    const scene = win ? win.windowScene() : null;
    const cc = scene ? scene.controlCenterController() : null;
    if (cc) cc.handleIndirectStatusBarAction();
  } catch (e) { fail("control center", e); }
}

function dlCatchTap() {
  try {
    const cover = dlCoverScene;
    let on = prefBool("tapWindow") && dlApps() && !!cover && dlClosed();
    if (on) {
      const home = cover.homeScreenController();
      on = !!home && Number(home.iconManagerContentVisibility()) === DL_HIDDEN;
    }
    if (!dlButton) {
      if (!on) return;
      const alloc = cls("UIWindow").alloc();
      const win = alloc.initWithWindowScene_(cover);
      if (!win) return;
      win.setWindowLevel_(1000);
      win.setBackgroundColor_(cls("UIColor").clearColor());
      win.setFrame_([0, 70, DL_CLUSTER, 130]);
      const rec = makeTapRecognizer(false);
      clusterRecognizers.push(rec);
      win.addGestureRecognizer_(rec);
      whenGone(win, "setHidden:", 1);
      dlButton = win;
      note("a window takes the taps on the cluster of apps");
    }
    if (!!dlButton.isHidden() === on) dlButton.setHidden_(!on);
  } catch (e) { fail("tap window", e); }
}

// ---------------- remove the floating dock's opaque background ----------------
// Same SpringBoard methods as jinsb's ClearDock: the platter carries the
// glass, its image view is the shadow. Only the cover display's dock (the
// DuoLeft sidebar) is touched; the wide display keeps its stock dock.
function dlDockGlass(clear) {
  const platters = views("SBFloatingDockPlatterView");
  for (let i = 0; i < platters.length; i++) {
    try {
      const platter = platters[i];
      const w = platter.window();
      const scene = w ? w.windowScene() : null;
      if (!dlIsCover(scene)) continue;
      whenGone(platter, "sbh_applyDockGlass", 0);
      const hasGlass = platter.respondsToSelector_("sbh_hasGlass") ? !!platter.sbh_hasGlass() : false;
      if (clear) {
        if (platter.respondsToSelector_("sbh_removeGlass") && hasGlass) {
          platter.sbh_removeGlass();
          if (!dlDockGlassLogged) {
            dlDockGlassLogged = true;
            note("dock background removed");
          }
        }
      } else {
        if (platter.respondsToSelector_("sbh_applyDockGlass") && !hasGlass) platter.sbh_applyDockGlass();
      }
      const subs = platter.subviews();
      for (let j = 0; j < subs.length; j++) {
        try {
          const part = subs[j];
          if (String(part.class()) !== "UIImageView") continue;
          whenGone(part, "setHidden:", 0);
          if (!!part.isHidden() !== clear) part.setHidden_(clear);
        } catch (e) {}
      }
    } catch (e) { fail("dock glass", e); }
  }
}

function dlGesture() {
  try {
    const on = prefBool("gesture") && dlCoverW > 0;
    if (!dlStrip) {
      let home = null;
      for (let i = 0; i < dlRoots.length; i++) {
        const w = dlRoots[i].window();
        if (w && dlIsCover(w.windowScene())) { home = w; break; }
      }
      if (!on || !home) return;
      const alloc = cls("UIWindow").alloc();
      const strip = alloc.initWithWindowScene_(home.windowScene());
      if (!strip) return;
      strip.setWindowLevel_(1099);
      strip.setBackgroundColor_(cls("UIColor").clearColor());
      const rec = makeTapRecognizer(true);
      edgeRecognizers.push(rec);
      strip.addGestureRecognizer_(rec);
      whenGone(strip, "setHidden:", 1);
      dlStrip = strip;
      note("two taps on a side edge change the side");
    }
    // below island and cluster, above the keys of a keyboard (its top is at about 415 of 678 pt)
    const place = [dlLeft() ? dlCoverW - DL_EDGE : 0, 120, DL_EDGE, 280];
    if (!rectEqual(dlStrip.frame(), place)) dlStrip.setFrame_(place);
    if (!!dlStrip.isHidden() === on) dlStrip.setHidden_(!on);
  } catch (e) { fail("gesture", e); }
}

// ---------------- the main pass ----------------
function dlApply(tell) {
  if (!dlEnabled) return;
  let search = !dlDocks.length || !dlRoots.length || (nowSec() - dlSearched > 300);
  if (!search) {
    try {
      for (let i = 0; i < dlDocks.length; i++) if (!dlDocks[i].window()) { search = true; break; }
    } catch (e) { search = true; }
  }
  if (search) dlSearch();

  let turned = false;
  const side = dlLeft();
  if (dlLastSide >= 0 && dlLastSide !== side) turned = true;
  dlLastSide = side;
  const want = side ? DL_LEFT : DL_RIGHT;

  if (turned) {
    dlHoldPage();
    note("everything to the " + (side ? "left" : "right"));
    dlPlace(true);
  }

  for (let i = 0; i < dlDocks.length; i++) {
    try {
      const dock = dlDocks[i];
      const w = dock.window();
      const scene = w ? w.windowScene() : null;
      if (!dlIsCover(scene)) continue;
      const ctl = scene.floatingDockController();
      const edge = ctl ? Number(ctl.dockEdge()) : 0;
      if (edge === want || (edge !== DL_LEFT && edge !== DL_RIGHT)) continue;
      ctl.call("setDockEdge:animated:", want, true);
      note("dock to the " + (want === DL_LEFT ? "left" : "right"));
    } catch (e) { fail("dock", e); }
  }

  for (let i = 0; i < dlRoots.length; i++) {
    try {
      const root = dlRoots[i];
      const win = root.window();
      if (!win) continue;
      const camera = dlCamera(win.windowScene());
      const wb = win.bounds();
      if (rectEmpty(camera) || !upright([Number(wb[2]), Number(wb[3])])) continue;
      const edge = Number(root.dockEdge());
      if (edge !== want && (edge === DL_LEFT || edge === DL_RIGHT)) {
        root.setDockEdge_(want);
        root.setNeedsLayout();
      }
      const under = prefBool("camera") ? (Number(camera[1]) + Number(camera[3]) + 6) : 0;
      dlGrid(root.iconListViews(), 54, under);
    } catch (e) { fail("home screen", e); }
  }

  for (let i = 0; i < dlLibrary.length; i++) {
    try {
      const list = dlLibrary[i];
      const w = list.window();
      if (w && dlIsCover(w.windowScene())) dlGrid([list], 20, 0);
    } catch (e) { fail("library", e); }
  }

  for (let i = 0; i < dlToday.length; i++) {
    try {
      const list = dlToday[i];
      const w = list.window();
      const camera = w ? dlCamera(w.windowScene()) : ZERO_RECT;
      if (!rectEmpty(camera)) {
        const under = prefBool("camera") ? (Number(camera[1]) + Number(camera[3]) + 6) : 0;
        dlGrid([list], 54, under);
      }
    } catch (e) { fail("widgets", e); }
  }

  if (!turned) dlPlace(false);
  dlDockGlass(true);
  for (let i = 0; i < hiddenAppClusters.length; i++) {
    const entry = hiddenAppClusters[i];
    if (!entry.cluster) continue;
    dlNormalizeCluster(entry.cluster);
    dlSetClusterHidden(entry.cluster, true);
  }
  dlRefreshFakeStatusBars();
  dlRefreshQuickActions();
  dlGesture();
  dlCatchTap();

  if (turned) {
    const bars = views("SBHSearchBar");
    for (let i = 0; i < bars.length; i++) { try { bars[i].setNeedsLayout(); } catch (e) {} }
  }
  if (tell) dlTellApps();
}

// Restore what this tweak shifted / changed when the switch in jinsb is
// turned off. (Hooks stop running; stale views are put back once here.)
function dlCleanup() {
  dlEnabled = false;
  dlHeld = null;
  dlHeldUntil = 0;
  try { dlDockGlass(false); } catch (e) {}
  try { dlPlace(false); } catch (e) {}
  for (let i = 0; i < hiddenAppClusters.length; i++) {
    const entry = hiddenAppClusters[i];
    if (entry.cluster) {
      dlNormalizeCluster(entry.cluster);
      dlSetClusterHidden(entry.cluster, false);
    }
  }
  for (let i = 0; i < lockHiddenClusters.length; i++) {
    const c = lockHiddenClusters[i].cluster;
    if (c) dlSetClusterHidden(c, false);
  }
  lockHiddenClusters.length = 0;
  for (let i = 0; i < lockFakeBars.length; i++) {
    if (lockFakeBars[i]) dlSetClusterHidden(lockFakeBars[i], false);
  }
  lockFakeBars.length = 0;
  // The phone ships with the dock on the right edge (8); put it back.
  try {
    for (let i = 0; i < dlDocks.length; i++) {
      const w = dlDocks[i].window();
      const scene = w ? w.windowScene() : null;
      if (!dlIsCover(scene)) continue;
      const ctl = scene.floatingDockController();
      if (!ctl) continue;
      const edge = Number(ctl.dockEdge());
      if (edge === DL_LEFT || edge === DL_RIGHT) ctl.call("setDockEdge:animated:", DL_RIGHT, true);
    }
  } catch (e) {}
  try {
    for (let i = 0; i < dlRoots.length; i++) {
      const root = dlRoots[i];
      const w = root.window();
      if (!w || !dlIsCover(w.windowScene())) continue;
      const edge = Number(root.dockEdge());
      if (edge === DL_LEFT || edge === DL_RIGHT) {
        root.setDockEdge_(DL_RIGHT);
        root.setNeedsLayout();
      }
    }
  } catch (e) {}
  try {
    for (let i = 0; i < dlRoots.length; i++) {
      const root = dlRoots[i];
      try {
        const w = root.window();
        if (w) dlGrid(root.iconListViews(), 54, 0);
      } catch (e) {}
    }
    for (let i = 0; i < dlLibrary.length; i++) {
      const list = dlLibrary[i];
      try { const w = list.window(); if (w) dlGrid([list], 20, 0); } catch (e) {}
    }
    for (let i = 0; i < dlToday.length; i++) {
      const list = dlToday[i];
      try { const w = list.window(); if (w) dlGrid([list], 54, 0); } catch (e) {}
    }
  } catch (e) {}
  try { if (dlStrip) dlStrip.setHidden_(true); } catch (e) {}
  try { if (dlButton) dlButton.setHidden_(true); } catch (e) {}
}

// ---------------- hooks ----------------
// 1. Dock edge on the home screen.
hook("SBHomeScreenController", "_verticalDockEdgeForScreenRegion:", (self, orig, region) => {
  const edge = Number(orig());
  try {
    if (edge === DL_RIGHT && Number(region) < 2 && dlLeft()) {
      const root = self._rootFolderController();
      const view = root ? root.viewIfLoaded() : null;
      const win = view ? view.window() : null;
      const scene = win ? win.windowScene() : null;
      if (dlIsCover(scene)) return DL_LEFT;
    }
  } catch (e) { fail("dock edge", e); }
  return edge;
});

// 2. Reposition the cluster when an app opens or closes and "apps" is off.
hook("SBHomeScreenController", "_updateStatusBarModeAssertionForContentVisibility:", (self, orig, visibility) => {
  orig();
  if (!dlEnabled) return;
  if (!dlApps()) {
    try { dlPlace(true); } catch (e) { fail("place", e); }
  }
  dlCatchTap();
});

// 5. Pulling down from the cluster opens Control Center at the left edge too.
hook("SBControlCenterController", "_trailingStatusBarRegionAnchorsToRightEdge", (self, orig) => {
  const right = !!orig();
  try {
    if (right && dlLeftNow(self._windowScene())) return false;
  } catch (e) { fail("control center", e); }
  return right;
});

// 6. App's page cluster.
hook("SBDeviceApplicationSceneViewController", "_layoutStatusBar", (self, orig) => {
  orig();
  try {
    const bar = self.valueForKey_("_statusBar");
    if (bar) dlAppCluster(bar);
  } catch (e) { fail("app cluster", e); }
});

hook("SBWindowSceneStatusBarManager", "setAvoidanceFrame:reason:statusBar:animationSettings:options:",
  (self, orig, f, reason, bar, settings, options) => {
    const arr = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
    try {
      if (!dlEnabled) { orig(arr, reason, bar, settings, options); return; }
      const maxX = arr[0] + arr[2];
      const sbw = self.statusBarWindow();
      const scene = sbw ? sbw.windowScene() : null;
      if (arr[2] > 0 && maxX < 300 && dlIsCover(scene)) arr[0] = dlCoverW - maxX;
    } catch (e) { fail("avoidance", e); }
    orig(arr, reason, bar, settings, options);
  });

hook("SBStatusBarReusePool", "coordinateSpaceForHostedStatusBar:", (self, orig, bar) => {
  const space = orig();
  try {
    if (space || !dlLeft()) return space;
    const win = bar.window();
    if (win) {
      const sup = bar.superview();
      const sb = sup ? sup.bounds() : ZERO_RECT;
      if (Number(sb[0]) > 0 && dlIsCover(win.windowScene())) {
        const screen = win.screen();
        if (screen) return screen.coordinateSpace();
      }
    }
  } catch (e) { fail("avoidance", e); }
  return space;
});

// 7. Where an upright app's bars belong.
hook("SBDeviceApplicationSceneHandle", "_barPositionResolverForVerticallyCompact:isContinuityDisplay:",
  (self, orig, compact, continuity) => {
    const resolver = orig();
    try {
      const turned = Number(self.currentInterfaceOrientation());       // sideways: keep what SpringBoard says
      const scene = self._windowScene();
      if (!resolver || !dlApps() || turned === 3 || turned === 4 ||
          !dlIsCover(scene) || Number(resolver.preferredBarPositionForOrientation_(1)) !== DL_TRAILING) {
        return resolver;
      }
      const a = Number(resolver.preferredBarPositionForOrientation_(3));
      const b = Number(resolver.preferredBarPositionForOrientation_(4));
      const landscape = a === b ? a : 1;
      let left = madeResolvers[landscape];
      if (!left) {
        const clsResolver = cls("_UISceneBarPositionResolver");
        if (!clsResolver) return resolver;
        const alloc = clsResolver.alloc();
        left = alloc.call("initWithPreferredBarPositionForPortrait:landscape:", DL_LEFT, landscape);
        if (!left) return resolver;
        madeResolvers[landscape] = left;
        note("bars of upright apps on the left (landscape " + a + " / " + b + ")");
      }
      return left;
    } catch (e) { fail("bar position", e); }
    return resolver;
  });

// 8. Which corners are taken (SpringBoard makes these for the cover display only).
hook("_UISceneSafeAreaCornerInsetConcreteResolver",
  "initWithSafeAreaCornerInsetsForPortrait:landscapeLeft:portaitUpsideDown:landscapeRight:",
  (self, orig, p, l, u, r) => {
    try {
      // p/l/u/r: four CGSize values {width, height} = [w, h] per corner
      // {topLeft, bottomLeft, bottomRight, topRight}
      const only = p[6] > 20 && p[6] < 140 && !p[0] && !p[1] && !p[2] && !p[4];
      if (only && dlApps() && dlClosed()) {
        const cluster = !l[4] && !r[0];
        let camera = [p[6], p[7]];
        if (cluster) camera = [84, 82];                 // what SpringBoard gives for the camera alone
        p[0] = p[6];
        p[1] = p[7];
        p[6] = prefBool("cameraApps") ? camera[0] : 0;
        p[7] = prefBool("cameraApps") ? camera[1] : 0;
      }
    } catch (e) { fail("corner insets", e); }
    return orig(p, l, u, r);
  });

// 9. The cluster's column (the value for upside down follows the one for upright).
hook("_UISceneSafeAreaEdgeInsetConcreteResolver",
  "initWithRotatingSafeAreaEdgeInsetsForPortrait:landscapeLeft:",
  (self, orig, p, l) => {
    try {
      // UIEdgeInsets = [top, left, bottom, right]
      if (p[3] > 60 && p[3] < 120 && !p[1] && !p[0] && !p[2] && dlApps() && dlClosed()) {
        const right = p[3];
        // Slightly tighter left sidebar margin for apps too (84 -> 72 pt).
        p[1] = Math.max(0, right - 12);
        p[3] = 0;
      }
    } catch (e) { fail("edge insets", e); }
    return orig(p, l);
  });

// 10. The cluster's rectangle among the scene regions.
hook("SBSceneRegionsUpdater", "_statusBarOcclusionFrame", (self, orig) => {
  const f = orig();
  try {
    const scene = self.windowScene();
    if (dlApps() && dlCoverW > 0 && f[2] > 0 && f[2] < 140 &&
        f[0] > dlCoverW / 2 && Math.abs((f[0] + f[2]) - dlCoverW) < 1 && dlIsCover(scene)) {
      const out = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
      out[0] = dlCoverW - (out[0] + out[2]);
      return out;
    }
  } catch (e) { fail("occlusion", e); }
  return f;
});

// 11. App Library search field: centre it between the mirrored margins.
hook("SBHSearchBar", "_contentBoundsForBounds:", (self, orig, bounds) => {
  const r = orig();
  try {
    const W = Number(bounds[2]);
    const win = self.window();
    const scene = win ? win.windowScene() : null;
    if (dlLeft() && dlCoverW > 0 && Math.abs(W - dlCoverW) < 1 && r[2] > 0 &&
        (W - (Number(r[0]) + Number(r[2])) - Number(r[0])) > 40 && dlIsCover(scene)) {
      const out = [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3])];
      out[0] = W - (out[0] + out[2]);
      return out;
    }
  } catch (e) { fail("search field", e); }
  return r;
});

// 12. The home screen stays on its page for a moment after the side changed,
//     unless a finger moves it.
hook("SBFolderView", "_setCurrentPageIndex:deferringPageControlUpdate:", (self, orig, page, deferring) => {
  try {
    if (dlHeld && same(self, dlHeld) && Number(page) !== dlHeldPage && nowSec() < dlHeldUntil) {
      const scroll = self.scrollView();
      const dragged = scroll && (scroll.isTracking() || scroll.isDragging() || scroll.isDecelerating());
      if (dragged) dlHeldUntil = 0;
      else {
        note("home screen stays on page " + dlHeldPage + " (not " + page + ")");
        page = dlHeldPage;
      }
    }
  } catch (e) { fail("page", e); }
  orig(page, deferring);
});

// 13. A tap on an app's cluster opens Control Center (SpringBoard's own way).
hook("SBDeviceApplicationSceneViewController", "_statusBarSingleTapped:", (self, orig, gesture) => {
  note("a tap on an app's cluster");
  orig();
});

// 13b. SpringBoard lays out app status bars too: keep the app's status cluster
//      hidden after its own layout in the same pass, so it cannot flash back.
hook("STUIStatusBar", "layoutSubviews", (self, orig) => {
  orig();
  try { dlRehideAppStatusBar(self); } catch (e) { fail("app cluster", e); }
});

hook("STUIStatusBar", "_updateForegroundViewFrameIfNeeded", (self, orig) => {
  orig();
  try { dlRehideAppStatusBar(self); } catch (e) { fail("app cluster", e); }
});

// 13c. Lock Screen: hide the fake status bar and the real status cluster on the
//      cover display, and mirror the quick-action buttons to the left side.
hook("CSCoverSheetView", "setFakeStatusBar:", (self, orig, bar) => {
  orig(bar);
  try { dlHideFakeStatusBar(self); } catch (e) { fail("fake status bar", e); }
});

hook("CSCoverSheetView", "_layoutFakeStatusBar", (self, orig) => {
  orig();
  try { dlHideFakeStatusBar(self); } catch (e) { fail("fake status bar", e); }
});

hook("CSCoverSheetView", "_layoutQuickActionsView", (self, orig) => {
  orig();
  try {
    if (dlEnabled && self.respondsToSelector_("quickActionsView")) {
      dlMoveQuickActions(self.quickActionsView());
    }
  } catch (e) { fail("quick actions", e); }
});

hook("CSQuickActionsView", "layoutSubviews", (self, orig) => {
  orig();
  try { dlMoveQuickActions(self); } catch (e) { fail("quick actions", e); }
});

hook("CSQuickActionsButton", "setFrame:", (self, orig, frame) => {
  let f = frame;
  try {
    const mirrored = dlMirrorQuickActionFrame(self, frame);
    if (mirrored) f = mirrored;
  } catch (e) {}
  orig(f);
});

hook("CSQuickActionsButton", "setCenter:", (self, orig, center) => {
  let c = center;
  try {
    const mirrored = dlMirrorQuickActionCenter(self, center);
    if (mirrored) c = mirrored;
  } catch (e) {}
  orig(c);
});

// Keep the Lock Screen notification column on the side opposite the moved
// quick actions: mirror CSCombinedListViewController's suggested list frame
// so notifications stack on the right and do not overlap the left buttons.
hook("CSCombinedListViewController", "_suggestedListViewFrame", (self, orig) => {
  const f = orig();
  try {
    if (dlEnabled && f && Number(f[2]) > 0 && self.respondsToSelector_("view")) {
      const view = self.view();
      const win = view ? view.window() : null;
      if (win && dlIsCover(win.windowScene())) {
        const W = Number(view.bounds()[2]);
        const x = Number(f[0]), w = Number(f[2]);
        if (W > 0 && x + w / 2 <= W / 2) {
          return [W - (x + w), Number(f[1]), w, Number(f[3])];
        }
      }
    }
  } catch (e) { fail("notifications", e); }
  return f;
});

function dlAfterLockChange() {
  after(0.02, () => { try { dlApply(false); } catch (e) { fail("lock screen", e); } });
  after(0.5, () => { try { dlApply(false); } catch (e) { fail("lock screen", e); } });
}

for (const lockSel of [
  "lockScreenViewControllerWillPresent",
  "lockScreenViewControllerDidPresent",
  "lockScreenViewControllerWillDismissWithVelocity:",
  "lockScreenViewControllerDidDismiss",
]) {
  hook("SBLockScreenManager", lockSel, (self, orig, ...args) => {
    orig(...args);
    try { dlAfterLockChange(); } catch (e) { fail("lock screen", e); }
  });
}

// 14. Self-target of the two tap recognizers. The recognizer sends itself
//     -setEnabled: as its action (FreePIP's technique); answer only for our
//     own recognizers and pass every other one through.
hook("UIGestureRecognizer", "setEnabled:", (self, orig, value) => {
  const isEdge = inList(edgeRecognizers, self);
  const isCluster = !isEdge && inList(clusterRecognizers, self);
  const isHold = !isEdge && !isCluster && inList(holdRecognizers, self);
  if (isEdge || isCluster || isHold) {
    try {
      const state = Number(self.state());
      if (isHold) {
        if (state === 1) dlToggleByHold();       // UIGestureRecognizerStateBegan
      } else if (state === STATE_ENDED) {
        if (isEdge) onEdgeTapped();
        else onClusterTapped();
      }
    } catch (e) { fail(isHold ? "hold gesture" : (isEdge ? "gesture" : "control center"), e); }
    return true;                  // do not let the recognizer pointer act as the enabled flag
  }
  orig();
});

// ---------------- start / prefs / timer ----------------
onPrefs(() => {
  syncSideFromPref();
  try { dlApply(true); } catch (e) { fail("prefs", e); }
});

onSwitch(active => {
  if (active) {
    dlEnabled = true;
    dlSideOverride = null;
    dlLastPrefLeft = prefBool("left");
    dlLastSide = -1;
    try { dlApply(true); } catch (e) { fail("switch", e); }
  } else {
    dlCleanup();
  }
});

function tick() {
  try {
    if (!dlEnabled) {
      dlEnsureHoldRecognizers();
      dlWasClosed = dlClosed();
      return;
    }
    dlApply(dlFirst && dlApps());
    const closed = dlClosed();
    if (!dlFirst && closed !== dlWasClosed) {
      note("the phone is " + (closed ? "closed" : "open: nothing is changed"));
      if (closed && dlApps()) dlTellApps();
    }
    dlWasClosed = closed;
    dlFirst = false;
  } catch (e) { fail("apply", e); }
}

after(0.5, tick);
every(4, tick);

log("DuoLeft ready on iOS " + device.system + " (" + device.model + ")");
