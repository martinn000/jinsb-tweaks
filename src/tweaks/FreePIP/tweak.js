// FreePIP for jinsb - a port of sohsatoh/FreePIP (GPL-3.0) to a jinsb script.
//
// Original: https://github.com/sohsatoh/FreePIP
//
// The original Theos tweak hooks SpringBoard's Picture-in-Picture controllers:
//   -[SBPIPContainerViewController loadView]: attach a long-press recognizer
//       to the PiP content view and draw its border.
//   -[SBPIPContainerViewController setContentViewPadding:] and
//       setContentViewPadding:animationDuration:animationOptions:: keep
//       SpringBoard from padding/snapping the view while FreePIP owns it.
//   -[SBPIPInteractionController handlePanGesture:handlePinchGesture:
//       handleRotationGesture:] (iOS 14+): move and scale the window with a
//       CGAffineTransform while unlocked; while locked the stock gestures run.
//   (The iOS 13 handlers on SBPIPContainerViewController no longer exist on
//   iOS 27, so they are not hooked here.)
//
// A jinsb script cannot add the original's %new -handleLongPressGesture:
// method to a SpringBoard class. Instead the recognizer is its own target and
// sends itself the existing UIGestureRecognizer -setEnabled: action on every
// gesture state change. A hook on -[UIGestureRecognizer setEnabled:] answers
// for these recognizers (by identity), reads the recognizer's state exactly
// like the original did, and passes every other recognizer's call to orig.
// If the hook is bypassed (tweak switched off), the setter receives the
// recognizer pointer as a YES BOOL, so it just stays enabled, harmlessly.

const STATE_BEGAN = 1;           // UIGestureRecognizerStateBegan
const STATE_CHANGED = 2;         // UIGestureRecognizerStateChanged

let locked = false;
let container = null;            // last SBPIPContainerViewController whose view loaded
const longPresses = [];          // UILongPressGestureRecognizers this tweak installed

function safely(what, fn) {
  try { return fn(); } catch (e) { log("FreePIP: " + what + ": " + e); return null; }
}

// The view the original tweak moves: pictureInPictureViewController.view on
// iOS <= 14, contentViewController.view on iOS 15+.
function contentView(self) {
  if (!self) return null;
  if (self.respondsToSelector_("pictureInPictureViewController")) {
    const c = self.pictureInPictureViewController();
    if (c) return c.view();
  }
  if (self.respondsToSelector_("contentViewController")) {
    const c = self.contentViewController();
    if (c) return c.view();
  }
  return null;
}

// Red border = locked (original position kept), clear = unlocked (free).
function applyBorder(self) {
  if (!self) return;
  safely("border", () => {
    const view = contentView(self);
    if (!view) return;
    const layer = view.layer();
    if (!layer) return;
    layer.setBorderWidth_(1.5);
    const color = locked ? cls("UIColor").redColor() : cls("UIColor").clearColor();
    const cg = color.CGColor();
    if (cg !== null && cg !== undefined) layer.setBorderColor_(cg);
  });
}

function installLongPress(self) {
  const view = safely("content view", () => contentView(self));
  if (!view) return;
  safely("long press", () => {
    const alloc = cls("UILongPressGestureRecognizer").alloc();
    const g = alloc.initWithTarget_action_(alloc, "setEnabled:");   // alloc is the same object init returns
    if (g) {
      longPresses.push(g);
      view.addGestureRecognizer_(g);
    }
  });
}

function isLongPress(gesture) {
  for (const g of longPresses) if (gesture && gesture.isEqual_(g)) return true;
  return false;
}

// SBPIPInteractionController has -targetView on iOS 15+; on earlier systems
// the original walks up from the gesture recognizer's view to its controller.
const UIViewClass = cls("UIView");

function parentView(view) {
  let responder = view;
  for (let i = 0; i < 64 && responder; i++) {
    if (!responder.isKindOfClass_(UIViewClass)) break;
    responder = responder.nextResponder();
  }
  return responder ? responder.view() : null;
}

function targetView(self, sender) {
  if (self.respondsToSelector_("targetView")) return self.targetView();
  return parentView(sender.view());
}

// CGAffineTransformTranslate(t, tx, ty)
function translated(m, tx, ty) {
  return [m[0], m[1], m[2], m[3],
          m[4] + m[0] * tx + m[2] * ty,
          m[5] + m[1] * tx + m[3] * ty];
}

// CGAffineTransformScale(t, s, s)
function scaled(m, s) {
  return [m[0] * s, m[1] * s, m[2] * s, m[3] * s, m[4], m[5]];
}

function toggleLock() {
  locked = !locked;
  applyBorder(container);
}

// ---------------- hooks ----------------

hook("SBPIPContainerViewController", "loadView", (self, orig) => {
  orig();
  container = self;
  installLongPress(self);
  applyBorder(self);
});

// iOS 14+: SpringBoard would set the padding whenever the PiP window is
// refreshed (for example when switching apps). FreePIP keeps it at zero.
hook("SBPIPContainerViewController", "setContentViewPadding:", (self, orig, padding) => {
  orig(locked ? padding : [0, 0, 0, 0]);
});

// iOS 13+: while unlocked, drop SpringBoard's animated padding updates.
hook("SBPIPContainerViewController", "setContentViewPadding:animationDuration:animationOptions:", (self, orig, padding, duration, options) => {
  if (locked) orig();
  return true;                       // a returned value keeps the engine from calling orig again
});

hook("SBPIPInteractionController", "handlePanGesture:", (self, orig, sender) => {
  if (locked) { orig(); return; }
  safely("pan", () => {
    if (Number(sender.state()) !== STATE_CHANGED) return;
    const view = targetView(self, sender);
    if (!view) return;
    const t = sender.translationInView_(view);
    view.setTransform_(translated(view.transform(), Number(t[0]), Number(t[1])));
    sender.setTranslation_inView_([0, 0], view);
  });
  return true;                       // handled here, do not run SpringBoard's snap code
});

hook("SBPIPInteractionController", "handlePinchGesture:", (self, orig, sender) => {
  if (locked) { orig(); return; }
  safely("pinch", () => {
    if (Number(sender.state()) !== STATE_CHANGED) return;
    const view = targetView(self, sender);
    if (!view) return;
    const s = Number(sender.scale());
    if (s > 0) view.setTransform_(scaled(view.transform(), s));
    sender.setScale_(1.0);
  });
  return true;
});

hook("SBPIPInteractionController", "handleRotationGesture:", (self, orig, sender) => {
  if (locked) { orig(); return; }
  return true;                       // the original ignores rotation while unlocked
});

// The long-press recognizer sends itself -setEnabled: as its target-action.
// Toggle only on Began, as the original's -handleLongPressGesture: did, and
// let every other gesture recognizer's -setEnabled: run normally.
hook("UIGestureRecognizer", "setEnabled:", (self, orig, value) => {
  if (isLongPress(self)) {
    try {
      if (Number(self.state()) === STATE_BEGAN) toggleLock();
    } catch (e) { log("FreePIP: long press: " + e); }
    return true;                     // do not let the recognizer pointer act as the enabled flag
  }
  orig();
});

log("FreePIP ready on iOS " + device.system + " (" + device.model + ")");
