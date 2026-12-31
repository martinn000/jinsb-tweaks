// DuoLeft for jinsb - a port of elixss/DuoLeft (GPL-3.0) to a jinsb script.
//
// Original: https://github.com/elixss/DuoLeft
// Based on DuoMirror of jinsb (https://github.com/34306/jinsb).
//
// The closed two-display iPhone (iPhone19,4) for the left hand: dock, status
// cluster, Dynamic Island and the layout of apps on the left side. Only the
// closed phone's cover display is touched; the wide display is left alone.
//
//   dock      SpringBoard asks one method for the dock's edge (UIRectEdge).
//   cluster   its place follows the system reading direction; the bounds
//             origin of the view around it is moved instead (SpringBoard sets
//             frames again and again, never that origin, and touches follow).
//   island    the same, on the view around SBSystemApertureViewController's
//             container; its centre is mirrored, an expanded island stays.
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
//   * "compactCluster" (off by default) scales the status cluster to half and
//     puts it at the very top, to the left of the camera hole, on the cover
//     display. It stays there whichever side the other controls use.

const DL_LEFT = 2;          // UIRectEdgeLeft; also the bar position "leading"
const DL_RIGHT = 8;         // UIRectEdgeRight
const DL_TRAILING = 3;      // bar position
const DL_HIDDEN = 2;        // iconManagerContentVisibility
const DL_CLUSTER = 88.0;    // width of the cluster on the cover display
const DL_AXIS = 7.7;        // the cluster's box is mirrored; visible part stands 3.8 pt beside the middle
const DL_EDGE = 16.0;       // width of the window that takes the taps
const DL_COMPACT_GAP = 4.0; // space between the compact cluster and the camera hole
const STATE_ENDED = 3;      // UIGestureRecognizerStateEnded
const ZERO_RECT = [0, 0, 0, 0];

const DEFAULTS = {
  left: true,
  gesture: true,
  apps: true,
  cameraApps: true,
  camera: true,
  clusterX: 0,
  islandX: 0,
  tapWindow: false,
  compactCluster: false,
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
let dlIslands = [];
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
const knownAppBars = [];
const madeResolvers = {};
const compactStates = [];       // { key: cluster view, stock: CGAffineTransform, compact: bool }
let compactTouched = false;
let dlCompactReapplying = false;
let dlDockGlassLogged = false;
let appClusterKept = 0;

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

// ---------------- compact status cluster ----------------
// Half-size status cluster at the very top, to the left of the camera hole.
// The full-size cluster's frame stays managed by SpringBoard; we only scale
// the foreground view (the cluster itself) and move the otherwise untouched
// bounds origin of the view around it, like the original's mirroring does.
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

function dlScaledTransform(t, s) {
  // CGAffineTransformScale(t, s, s)
  return [t[0] * s, t[1] * s, t[2] * s, t[3] * s, t[4], t[5]];
}

function dlCompactState(cluster, inner) {
  let state = pairFind(compactStates, cluster);
  if (!state && inner) {
    for (let i = 0; i < compactStates.length; i++) {
      if (compactStates[i].inner && same(compactStates[i].inner, inner)) {
        state = compactStates[i];
        state.key = cluster;                 // SpringBoard exchanged the cluster view
        break;
      }
    }
  }
  if (state) return state;
  if (compactStates.length >= 32) {
    const old = compactStates.shift();
    if (old && old.compact) {
      try { old.key.call("setBounds:", old.stockBounds); } catch (e) {}
      try { old.key.call("setTransform:", old.stock); } catch (e) {}
    }
  }
  let stockBounds = [0, 0, 0, 0];
  try {
    const b = cluster.bounds();
    stockBounds = [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3])];
  } catch (e) {}
  state = {
    key: cluster,
    inner: inner || null,
    stock: dlTransformOf(cluster),
    stockBounds: stockBounds,
    around: null,
    scene: null,
    compact: false,
  };
  compactStates.push(state);
  return state;
}

function dlFindCompactState(cluster) {
  if (!cluster) return null;
  for (let i = 0; i < compactStates.length; i++) {
    if (same(compactStates[i].key, cluster)) return compactStates[i];
  }
  return null;
}

function dlFindCompactStateByInner(inner) {
  if (!inner) return null;
  for (let i = 0; i < compactStates.length; i++) {
    if (compactStates[i].inner && same(compactStates[i].inner, inner)) return compactStates[i];
  }
  return null;
}

function dlRestoreStateTransform(state) {
  if (!state || !state.compact) return;
  try { state.key.call("setBounds:", state.stockBounds); } catch (e) {}
  try { state.key.call("setTransform:", state.stock); } catch (e) {}
  state.compact = false;
}

function dlRestoreCompactCluster(cluster) {
  dlRestoreStateTransform(dlFindCompactState(cluster));
}

function dlRestoreAllCompact() {
  for (let i = 0; i < compactStates.length; i++) dlRestoreStateTransform(compactStates[i]);
}

function dlClusterOnCover(bar, size, scene) {
  if (scene) return dlIsCover(scene);
  return dlCoverW > 0 && Math.abs(size[0] - dlCoverW) < 0.5 && Math.abs(size[1] - dlCoverH) < 0.5;
}

// Apply/keep the half-size transform and the top-left-of-camera position.
// SpringBoard re-lays out the status bar and can reset the cluster's frame or
// transform; the status bar hooks call this again right after their original
// method, so the cluster never flashes back to full size for a frame.
function dlPositionCompactState(state, announce) {
  if (!state || !state.compact || !state.around || !state.scene) return;
  if (dlCompactReapplying) return;
  dlCompactReapplying = true;
  try {
    const cluster = state.key;
    const around = state.around;
    const sb = cluster.bounds();
    if (Math.abs(Number(sb[2]) - state.stockBounds[2]) > 0.5 ||
        Math.abs(Number(sb[3]) - state.stockBounds[3]) > 0.5) {
      cluster.call("setBounds:", state.stockBounds);
    }
    const wanted = dlScaledTransform(state.stock, 0.5);
    if (!dlSameTransform(dlTransformOf(cluster), wanted)) cluster.call("setTransform:", wanted);
    const camera = dlCamera(state.scene);
    if (rectEmpty(camera)) return;
    const cb = cluster.bounds();
    let f = cluster.call("convertRect:toView:", cb, around);
    f = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
    const width = f[2], height = f[3];
    if (!(width > 0) || !(height > 0)) return;
    let targetX = Number(camera[0]) - DL_COMPACT_GAP - width + prefNum("clusterX");
    const maxX = Math.max(0, dlCoverW - width);
    if (targetX < 0) targetX = 0;
    if (targetX > maxX) targetX = maxX;
    const targetY = 0;              // very top of the cover display
    const ab = around.bounds();
    const ox = f[0] - targetX;
    const oy = f[1] - targetY;
    if (Math.abs(Number(ab[0]) - ox) > 0.25 || Math.abs(Number(ab[1]) - oy) > 0.25) {
      around.call("setBounds:", [ox, oy, Number(ab[2]), Number(ab[3])]);
    }
    if (announce) note("status cluster compacted at the top left of the camera");
  } catch (e) { fail("compact position", e); }
  finally { dlCompactReapplying = false; }
}

function dlReapplyCompactForStatusBar(sb) {
  if (!dlEnabled || !prefBool("compactCluster") || dlCompactReapplying) return;
  try {
    if (!sb || !sb.respondsToSelector_("foregroundView")) return;
    const cluster = sb.foregroundView();
    if (!cluster) return;
    let state = dlFindCompactState(cluster);
    if (!state) state = dlFindCompactStateByInner(sb);
    if (!state || !state.compact) return;
    if (!same(state.key, cluster)) {
      state.key = cluster;
      const b = cluster.bounds();
      state.stockBounds = [Number(b[0]), Number(b[1]), Number(b[2]), Number(b[3])];
    }
    dlPositionCompactState(state, false);
  } catch (e) { fail("compact reapply", e); }
}

// Returns true when the compact placement handled this cluster (so the normal
// side-mirroring must not run). scene may be null for a not-yet-attached app
// status bar; the cover display is then recognised by its size.
function dlCompactCluster(bar, around, scene, size) {
  if (!dlEnabled || !prefBool("compactCluster")) {
    dlRestoreAllCompact();
    return false;
  }
  if (!dlClusterOnCover(bar, size, scene)) {
    const pair0 = dlClusterViews(bar);
    if (pair0.cluster) dlRestoreCompactCluster(pair0.cluster);
    return false;
  }
  if (!upright(size)) {
    const pair1 = dlClusterViews(bar);
    if (pair1.cluster) dlRestoreCompactCluster(pair1.cluster);
    return false;
  }
  const pair = dlClusterViews(bar);
  const cluster = pair.cluster;
  if (!cluster) return true;        // not laid out yet: leave it stock until it is
  const coverScene = scene || dlCoverScene;
  if (!coverScene) return false;
  if (rectEmpty(dlCamera(coverScene))) return false;

  const state = dlCompactState(cluster, pair.inner);
  const wasCompact = state.compact;
  state.around = around;
  state.scene = coverScene;
  state.inner = pair.inner || state.inner;
  state.compact = true;
  compactTouched = true;
  dlPositionCompactState(state, !wasCompact);
  return true;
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

function dlIsland(island) {
  if (!island) return;
  try {
    const view = island.view();
    if (!view) return;
    const vb = view.bounds();
    const screen = [Number(vb[2]), Number(vb[3])];
    let dx = 0;
    if (upright(screen) && dlLeftNow(island._associatedWindowScene())) {
      const pill = island._primaryContainerView();
      if (pill) {
        const c = pill.center();
        dx = screen[0] - 2 * Number(c[0]) + prefNum("islandX");
      }
    }
    const around = view.superview();
    if (!around) return;
    const ab = around.bounds();
    const was = Math.abs(Number(ab[0])) > 0.001;
    if (!dlShift(around, dx, 0, true)) return;
    if (was !== (dx !== 0)) {
      view.setNeedsLayout();
      whenGone(view, "setNeedsLayout", 0);
    }
    note("island moved by " + fmt(dx) + " pt");
  } catch (e) { fail("island", e); }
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
    if (dlCompactCluster(bar, around, scene, size)) return;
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
function dlOnCover(view, size) {
  try {
    const w = view.window();
    const scene = w ? w.windowScene() : null;
    if (scene) return dlIsCover(scene);
  } catch (e) {}
  return dlCoverW > 0 && Math.abs(size[0] - dlCoverW) < 0.5 && Math.abs(size[1] - dlCoverH) < 0.5;
}

function dlMirrored(f) {
  const w = Number(f[2]);
  if (w <= 0 || dlCoverW <= 0 || Number(f[0]) + w > dlCoverW / 2) return false;
  f[0] = dlCoverW - (Number(f[0]) + w);
  return true;
}

function dlAppCluster(bar) {
  if (!bar) return;
  if (dlEnabled && knownAppBars.length < 24 && !inList(knownAppBars, bar)) {
    knownAppBars.push(bar);                 // to re-apply compact mode / restore on switch-off
  }
  const around = bar.superview();
  if (!around) return;
  const ab = around.bounds();
  const size = [Number(ab[2]), Number(ab[3])];
  let scene = null;
  try {
    const w = bar.window();
    scene = w ? w.windowScene() : null;
  } catch (e) {}
  if (dlCompactCluster(bar, around, scene, size)) return;
  const dx = dlApps() && upright(size) && dlClusterOnCover(bar, size, scene) ? dlClusterShift(bar, around) : 0;
  if (!dlShift(around, dx, 0, appClusterKept < 60)) return;
  if (appClusterKept++ < 60) note("an app's status cluster moved by " + fmt(dx) + " pt");
  if (prefBool("compactCluster")) return;
  let inner = bar;
  if (!bar.respondsToSelector_("avoidanceFrame")) {
    const subs = bar.subviews();
    inner = subs && subs.length ? subs[0] : null;
  }
  if (!dx || !inner || !inner.respondsToSelector_("avoidanceFrame")) return;
  const f = inner.avoidanceFrame();
  if (dlMirrored(f)) inner.call("setAvoidanceFrame:", f);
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
  const found = [];
  const apertureClass = cls("SBSystemApertureViewController");
  const pills = views("SBSystemApertureContainerView");
  for (let i = 0; i < pills.length; i++) {
    try {
      let r = pills[i];
      for (let n = 0; r && n < 12 && !(apertureClass && r.isKindOfClass_(apertureClass)); n++) r = r.nextResponder();
      if (r && apertureClass && r.isKindOfClass_(apertureClass) && !inList(found, r)) found.push(r);
    } catch (e) {}
  }
  dlIslands = found;
  dlSearched = nowSec();
  note("found " + dlLibrary.length + " library page(s), " + dlToday.length +
       " widget page(s), " + dlDocks.length + " dock(s), " + dlRoots.length +
       " home screen(s), " + dlBars.length + " status bar(s), " + dlIslands.length + " island(s)");
}

// ---------------- placing elements ----------------
function dlPlace(animated) {
  // (The original animates these loops over 0.35 s; a script cannot pass
  // a block argument to SpringBoard, so they are applied immediately.)
  for (let i = 0; i < dlBars.length; i++) {
    try { dlCluster(dlBars[i]); } catch (e) { fail("cluster", e); }
  }
  for (let i = 0; i < dlIslands.length; i++) {
    try { dlIsland(dlIslands[i]); } catch (e) { fail("island", e); }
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
  if (prefBool("compactCluster") || compactTouched) {
    for (let i = 0; i < knownAppBars.length; i++) {
      try { dlAppCluster(knownAppBars[i]); } catch (e) {}
    }
    if (!prefBool("compactCluster")) compactTouched = false;
  }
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
  dlRestoreAllCompact();
  compactTouched = false;
  try { dlDockGlass(false); } catch (e) {}
  try { dlPlace(false); } catch (e) {}
  try {
    for (let i = 0; i < knownAppBars.length; i++) {
      try { dlAppCluster(knownAppBars[i]); } catch (e) {}
    }
    const wrappers = views("STUIStatusBar_Wrapper");
    for (let i = 0; i < wrappers.length; i++) {
      try { dlAppCluster(wrappers[i]); } catch (e) {}
    }
  } catch (e) {}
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

// 2. Reposition cluster/island when an app opens or closes and "apps" is off.
hook("SBHomeScreenController", "_updateStatusBarModeAssertionForContentVisibility:", (self, orig, visibility) => {
  orig();
  if (!dlApps()) {
    try { dlPlace(true); } catch (e) { fail("place", e); }
  }
  dlCatchTap();
});

// 3. The island got another shape or place: mirror it anew inside the
//    animation SpringBoard is running.
hook("SBSystemApertureContainerView", "_notifyGeometryObserversCenterDidChange:", (self, orig, center) => {
  orig();
  try {
    for (let i = 0; i < dlIslands.length; i++) {
      try {
        if (dlIsCover(dlIslands[i]._associatedWindowScene())) dlIsland(dlIslands[i]);
      } catch (e) { fail("island", e); }
    }
  } catch (e) { fail("island", e); }
});

// 4. The black disc over the camera waits above the screen when the island is
//    on the left: nothing has to be covered then.
hook("SBSystemApertureViewController", "_magiciansCurtainFrame", (self, orig) => {
  const f = orig();
  try {
    const scene = self._associatedWindowScene();
    if (dlLeftNow(scene)) {
      const out = [Number(f[0]), Number(f[1]), Number(f[2]), Number(f[3])];
      out[1] = -200 - out[3];
      return out;
    }
  } catch (e) { fail("disc", e); }
  return f;
});

// 5. Pulling down from the cluster opens Control Center at the left edge too.
hook("SBControlCenterController", "_trailingStatusBarRegionAnchorsToRightEdge", (self, orig) => {
  const right = !!orig();
  try {
    // With the compact cluster beside the camera it stays on the right side.
    if (right && !prefBool("compactCluster") && dlLeftNow(self._windowScene())) return false;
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
      const maxX = arr[0] + arr[2];
      const sbw = self.statusBarWindow();
      const scene = sbw ? sbw.windowScene() : null;
      if (!prefBool("compactCluster") && arr[2] > 0 && maxX < 300 && dlIsCover(scene)) {
        arr[0] = dlCoverW - maxX;
      }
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
    // The compact cluster is near the camera on the right, not at the left edge.
    if (!prefBool("compactCluster") && dlApps() && dlCoverW > 0 && f[2] > 0 && f[2] < 140 &&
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

// 13b. SpringBoard lays out the status bar and may reset the foreground view's
//      frame/transform; put the compact scale and position back in the same
//      layout pass so the cluster does not flicker between half and full size.
hook("STUIStatusBar", "layoutSubviews", (self, orig) => {
  orig();
  try { dlReapplyCompactForStatusBar(self); } catch (e) { fail("compact reapply", e); }
});

hook("STUIStatusBar", "_updateForegroundViewFrameIfNeeded", (self, orig) => {
  orig();
  try { dlReapplyCompactForStatusBar(self); } catch (e) { fail("compact reapply", e); }
});

// 14. Self-target of the two tap recognizers. The recognizer sends itself
//     -setEnabled: as its action (FreePIP's technique); answer only for our
//     own recognizers and pass every other one through.
hook("UIGestureRecognizer", "setEnabled:", (self, orig, value) => {
  const isEdge = inList(edgeRecognizers, self);
  const isCluster = !isEdge && inList(clusterRecognizers, self);
  if (isEdge || isCluster) {
    try {
      if (Number(self.state()) === STATE_ENDED) {
        if (isEdge) onEdgeTapped();
        else onClusterTapped();
      }
    } catch (e) { fail(isEdge ? "gesture" : "control center", e); }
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
