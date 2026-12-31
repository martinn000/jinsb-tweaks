// DuoPencil for jinsb - lets Apple Pencil (USB-C) pair on the iPhone Duo
// under iOS 27.1.
//
// Apple enabled Apple Pencil (USB-C) (board type B482) on the iPhone Duo with
// iOS 27.2. On 27.1 the hidden PencilPairing app (PencilPairingAngel,
// com.apple.pencil.pairing.app) already contains the new pairing flow and the
// B482 accessory support, but its attach handler has one extra phone check:
//
//   if (!PencilPairingFeatureFlags.newPairingFlowEnabled) ignore;
//   if (accessory.type == B482 && itk_isiPhone()) ignore;   // "Got an attach, but ignoring due to new b482 not supported"
//   ...normal attach handling...
//
// The 27.2 iPhone Duo build (24B91020) replaces that second test with
//
//   if (accessory.type == B482 && itk_isiPhone() &&
//       !PencilPairingFeatureFlags.experimentalUSBPencilSupportEnabled) ignore;
//
// leaving the same attach handling below it. In 27.1, InputToolKitUI's
// _itk_isiPhone() only asks whether -[UIDevice userInterfaceIdiom] is
// UIUserInterfaceIdiomPhone (0). This tweak runs only inside
// PencilPairingAngel ("app" in package.json), so answering
// UIUserInterfaceIdiomPad (1) there makes _itk_isiPhone() false and the
// existing 27.1 new-pairing-flow path proceeds exactly as it does on an iPad.
//
// This tweak runs only inside PencilPairingAngel ("app" in package.json), so
// only that process sees the iPad idiom; other apps are unaffected. The
// getter returns NSInteger, so it needs a regular hook: jinsb's always() only
// accepts a constant 1 for BOOL/char return types ("which 1 does not fit").

if (!cls("UIDevice")) {
  log("DuoPencil: UIDevice is not available");
} else if (hook("UIDevice", "userInterfaceIdiom", (self, orig) => 1)) {
  log("DuoPencil ready on iOS " + device.system + " (" + device.model + "): Apple Pencil (USB-C) pairing enabled");
  try {
    const dev = cls("UIDevice").currentDevice();
    if (dev) log("DuoPencil: UIDevice idiom now " + dev.userInterfaceIdiom() + " (1 = pad)");
  } catch (e) {
    log("DuoPencil: idiom check: " + e);
  }

  // Diagnostic hooks only: they log attach/detach callbacks and pass the call through unchanged.
  // Swift class names in the ObjC runtime carry the module prefix.
  function findClass(shortName, mangledName) {
    if (cls(shortName)) return shortName;
    if (cls(mangledName)) return mangledName;
    return null;
  }
  const coordinator = findClass("PencilPairingCoordinator", "_TtC18PencilPairingAngel24PencilPairingCoordinator");
  if (coordinator) {
    const ok = hook(coordinator, "blePairing:accessoryAttached:blePairingUUID:accInfoDict:supportedPairTypes:",
      (self, orig, ...args) => {
        log("DuoPencil: PencilPairingCoordinator blePairing:accessoryAttached:...");
        return orig(...args);
      });
    log("DuoPencil: coordinator attach hook " + (ok ? "installed" : "failed") + " (" + coordinator + ")");
  } else {
    log("DuoPencil: PencilPairingCoordinator class not found");
  }
  const server = findClass("PencilPairingServer", "_TtC18PencilPairingAngel19PencilPairingServer");
  if (server) {
    const a = hook(server, "accessoryDidAttach", (self, orig) => {
      log("DuoPencil: PencilPairingServer accessoryDidAttach");
      return orig();
    });
    const d = hook(server, "accessoryDidDetach", (self, orig) => {
      log("DuoPencil: PencilPairingServer accessoryDidDetach");
      return orig();
    });
    log("DuoPencil: server attach/detach hooks " + (a ? "installed" : "failed") + "/" + (d ? "installed" : "failed") + " (" + server + ")");
  } else {
    log("DuoPencil: PencilPairingServer class not found");
  }
} else {
  log("DuoPencil: could not hook -[UIDevice userInterfaceIdiom]");
}
