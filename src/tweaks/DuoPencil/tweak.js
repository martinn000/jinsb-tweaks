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
// The getter is replaced with a constant through jinsb's always(): no script
// callback runs on the attach handler's (non-main) thread, no shared
// Foundation class is hooked, and other apps are unaffected.

let installed = false;

if (!cls("UIDevice")) {
  log("DuoPencil: UIDevice is not available");
} else {
  if (typeof always === "function") {
    // -[UIDevice userInterfaceIdiom] -> 1 (UIUserInterfaceIdiomPad)
    installed = !!always("UIDevice", "userInterfaceIdiom", 1);
  }
  if (!installed && typeof hook === "function") {
    // Older jinsb without always(): same result through a regular hook.
    installed = !!hook("UIDevice", "userInterfaceIdiom", (self, orig) => 1);
  }
  if (installed) {
    log("DuoPencil ready on iOS " + device.system + " (" + device.model + "): Apple Pencil (USB-C) pairing enabled");
  } else {
    log("DuoPencil: could not replace -[UIDevice userInterfaceIdiom]");
  }
}
