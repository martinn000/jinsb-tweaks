# martinn000's jinsb tweaks

A [jinsb](https://github.com/34306/jinsb) source with eight tweaks:

| tweak | id | what it does | original / reference |
| --- | --- | --- | --- |
| **FreePIP** | `com.martinn000.freepip` | Un-snaps and scales the Picture-in-Picture window freely: drag it anywhere, pinch to resize without limit, long-press it to lock/unlock. | [sohsatoh/FreePIP](https://github.com/sohsatoh/FreePIP) (GPL-3.0) |
| **CameraTorch** | `com.martinn000.cameratorch` | Camera Control (the hardware button) toggles the native flashlight immediately, locked or unlocked. No delay, no activation step. | [elixss/CameraTorch](https://github.com/elixss/CameraTorch) (GPL-3.0) |
| **CameraClick** | `com.martinn000.cameraclick` | One, two and three clicks of Camera Control each run their own choice of Action Button, Flashlight, Silent Mode or Camera Control. Clicks also work on the Lock Screen and with the display off. | [elixss/CameraClick](https://github.com/elixss/CameraClick) (GPL-3.0) |
| **NoHomeBar** | `com.martinn000.nohomebar` | Hides the home indicator (home bar) in SpringBoard: Home Screen, Lock Screen, apps and app switcher. Swipe-up gestures and safe areas stay native. | [sahinkaa/NoHomeBar26](https://github.com/sahinkaa/NoHomeBar26) (indicator class/method scope reference) |
| **AlwaysFocus** | `com.martinn000.alwaysfocus` | iPhone Duo only. Keeps the hidden Lock Screen Focus (Do Not Disturb) quick action visible at all times, even when no Focus mode is active. | original by martinn000 (CoverSheet `CSFocusQuickAction`) |
| **RotationLockFix** | `com.martinn000.rotationlockfix` | Fixes the iOS 27.1 Rotation Lock bug where some apps still rotate: when orientation lock is on, the locked orientation is enforced for app scenes and SpringBoard interface orientation. | original by martinn000 |
| **DuoLeft** | `com.martinn000.duoleft` | iPhone Duo only. Moves the closed phone's dock, status cluster, home screen layout/widgets/App Library, Lock Screen quick actions and app controls to the left side. The Dynamic Island stays normal in all cases; the status cluster stays normal on the Home Screen and is hidden inside apps and on the Lock Screen. Double-tap the opposite edge to switch sides. | [elixss/DuoLeft](https://github.com/elixss/DuoLeft) (GPL-3.0) |
| **DuoPencil** | `com.martinn000.duopencil` | iPhone Duo only. Lets Apple Pencil (USB-C) pair on iOS 27.1, where Apple only enabled it in iOS 27.2. Runs inside the hidden PencilPairing app (`com.apple.pencil.pairing.app`). | original by martinn000 |

FreePIP, CameraTorch, CameraClick and DuoLeft are GPL-3.0; see `LICENSE`. NoHomeBar is an original jinsb script by martinn000 written around the SpringBoard/CoverSheet factory and visual classes described in NoHomeBar26's research; no NoHomeBar26 source was copied. The tweak sources are in `src/tweaks/` and the generated source that jinsb reads is at the repository root.

## Use it in jinsb

1. Create a GitHub repository (for example `jinsb-tweaks`), push this folder to it, and turn on **Settings → Pages → Deploy from a branch → `main` / `(root)`**.
2. The source URL is `https://<user>.github.io/<repo>/` — with the example names, `https://martinn000.github.io/jinsb-tweaks/`. (The shorter `raw.githubusercontent.com/.../main/repo.json` also works if you do not want Pages.)
3. In jinsb open **Sources**, add that URL, then install the tweaks you want (for example FreePIP, CameraTorch, CameraClick or DuoLeft). They are SpringBoard tweaks; they can be switched on/off in jinsb's Tweaks tab.

`repo.json` lists the packages; `packages/<id>-<version>.json` holds each script and its SHA-256 in `repo.json`; `icons/` and `icon.png` hold the PNGs.

### Pushing

This folder is already a git repository with one commit on `main`:

```sh
cd jinsb-tweaks
gh repo create martinn000/jinsb-tweaks --public --source . --push
```

or with plain git after creating an empty repository on GitHub:

```sh
git remote add origin https://github.com/martinn000/jinsb-tweaks.git
git push -u origin main
```

## What the ports do

### FreePIP

The original tweak hooks SpringBoard's `SBPIPContainerViewController` and `SBPIPInteractionController`. The script does the same through jinsb's `hook()`:

- `-[SBPIPContainerViewController loadView]` adds a `UILongPressGestureRecognizer` to the PiP content view (and draws the 1.5 pt border).
- `-[SBPIPContainerViewController setContentViewPadding:]` passes zero insets while unlocked; `setContentViewPadding:animationDuration:animationOptions:` drops SpringBoard's padding updates while unlocked.
- `-[SBPIPInteractionController handlePanGesture:]` / `handlePinchGesture:` apply `CGAffineTransform` translation/scaling to `targetView` while unlocked, and call the original while locked. `handleRotationGesture:` passes through while locked and does nothing while unlocked.
- A jinsb script cannot add the original's `%new -handleLongPressGesture:` method to a SpringBoard class, so the recognizer is its own target and sends itself the existing `UIGestureRecognizer -setEnabled:` action on every gesture state change. A hook on `-[UIGestureRecognizer setEnabled:]` recognises the FreePIP recognizers by identity, toggles the lock/border only when the recognizer's state is `Began` (as the original did), and lets every other gesture recognizer's `-setEnabled:` call through. This only touches UIKit's main-thread gesture machinery; no shared Foundation class is hooked.

The iOS 13 `SBPIPContainerViewController` gesture handlers are intentionally not hooked; they are gone on iOS 27, where `SBPIPInteractionController` handles the gestures.

### CameraTorch

The original app uses Terminus (kernel read/write + a SpringBoard RemoteCall) to add an observer for `SBCaptureHardwareButtonPressNotification` and an `NSTimer` chain. SpringBoard posts that notification from `-[SBCaptureHardwareButton _handleButtonDownAtTimestamp:isAccessibilityEvent:]` on every physical Camera Control press. jinsb already injects into SpringBoard on the main thread, so the port uses one direct hook:

- `-[SBCaptureHardwareButton _handleButtonDownAtTimestamp:isAccessibilityEvent:]` runs the original button handling, then toggles the native flashlight synchronously through `-[SBFlashlightActivityManager flashlightActivityElementRequestsTogglingFlashlight:]`.
- The manager is resolved through `UIApplication.appIntentsCoordinator` (`_flashlightActivityManager`), as in the original; if the coordinator is not present yet, unlocking once after a restart and pressing again resolves it.
- There is **no timer and no 0.45 s click wait**: every Camera Control press toggles immediately. No click-counter KVC or `NSProgress`/notification-center trick is involved.

No kernel exploit, RemoteCall, boot marker or activation step is needed in jinsb.

### CameraClick

A port of **elixss/CameraClick** (GPL-3.0), the app that gives Camera Control three separate actions, one for each click count. The original builds a chain of Foundation objects in SpringBoard (a notification observer, timers, `NSExpression`s and `NSInvocation`s) through Terminus. In jinsb the click counter and timers live in the script instead, and the same `-[SBCaptureHardwareButton _handleButtonDownAtTimestamp:isAccessibilityEvent:]` method CameraTorch uses is hooked directly. No kernel exploit, RemoteCall or Activate step is needed.

- **Click counter:** on start (or on the first press if SpringBoard was not ready yet) the script remembers `clickCountToActivateApp` and sets `clickCountToActivateApp`, `remainingClicksDownToActivateApp` and `remainingClicksUpToActivateApp` to 1000 with KVC, as the original's `ios_clicks()` did. Every press first runs native handling and then raises `clickCountToActivateApp` to 1000 again. If `clickCountToActivateApp == remainingClicksDownToActivateApp` after the native press, the original counts the press as taken by iOS (for example by an open camera app) and does not count it here; otherwise the script adds it to its own count.
- **Timing:** the click timer waits 0.35 s while a second click is still possible, and acts at once when the press reaches the longest assigned click (so with only one click assigned it acts immediately). The count is reset before the action runs, as in the original. The three choices are settings in the Tweaks tab (defaults: one click **Action Button**, two and three **Nothing**) and apply at once.
- **Action Button:** `-[SBActionHardwareButton performActionsForButtonDown:]`, `-performActionsForButtonLongPress:` and `-performActionsForButtonUp:` (nil arguments). On iPhone Duo all three are sent at once because the Dynamic Island keeps the preview for two seconds itself; elsewhere down and long press are sent first and up one second later, chosen through `buttonActiveAssertion` (the same press/repress logic as the original). On iPhone Duo this action needs the `RingerButtonCapability` MobileGestalt entry (the original app can set it and restart; this jinsb port does not change system files), otherwise SpringBoard has no `SBActionHardwareButton` and the script logs why it cannot run that click.
- **Flashlight:** `-[SBFlashlightActivityManager flashlightActivityElementRequestsTogglingFlashlight:]`, resolved through `UIApplication.appIntentsCoordinator` (`flashlightActivityManager`).
- **Silent Mode:** resolves `ringerControl` through the app-intents coordinator; if the ringer has no `ringerAlertElement`, it creates an `SBRingerAlertElement` (`initWithSource:ringerSilent:forPreviewing:`, silent = the new state), sets its delegate, stores it in the ringer with KVC and presents it with `presentForMuteChange:YES`; then calls `-setRingerMuted:withFeedback:reason:clientType:` with the inverse of `ringerMuted`, feedback YES, reason `Camera Control` and client type 1, exactly like the original's `ringer_picture()`.
- **Camera Control:** reads `captureHardwareButton.configurationCoordinator.associatedAppBundleIdentifier` (falling back to `com.apple.camera`) and calls `-[SBCaptureHardwareButton simulateClickActivationLaunchForBundleIdentifier:completion:]` with a nil completion. A 50 ms poll waits until `buttonActiveAssertion` is nil (button released). With the display off (`captureButtonWindowScene.backlightController.screenIsOn == NO`) it launches once to wake the display, marks that state and launches again 0.5 s later to open the app.
- **iPhone Duo preview pill:** while active on iPhone Duo (`device.duo`), `-[SBSystemActionPreviewAssertion isProminent]` is replaced with a native constant NO using `always()`, as the original's `attached_pill()` did with `method_setImplementation`; switching the tweak off restores the original implementation. If the class loads late, the script retries every 3 s for up to 20 minutes.

Differences from the original app:

- The MobileGestalt edit for the Action Button entry on iPhone Duo, and its automatic restart, are not part of the port. Turn the entry on once with another tool (for example the original CameraClick app or Samae) if you want the Action Button choice on iPhone Duo; it stays after restarts.
- There is no Activate/Turn off button: jinsb's Tweaks switch starts and stops the script. Switching off restores the saved native click count and stops pending click, Action Button and Camera wake timers. The script also registers dead-man setters where the button class has them, but if jinsb is killed while active, the counter can stay at 1000 until SpringBoard restarts or the Camera Control setting is changed. Keep jinsb running in the background as for the other tweaks.
- Do not enable CameraClick together with CameraTorch: both hook Camera Control.
- The original app's update checker, in-app log/credits and standalone restart button have no script equivalent and are not part of the port.

### NoHomeBar

Hides only the visual home indicator. On iOS 26/27 SpringBoard's `SBHomeGrabberView` creates the app/system indicator leaves with `-_newPillView` and `-_newHomeAffordanceView`, and CoverSheet's `CSHomeAffordanceView` creates the lock-screen ones with `-_newHomeAffordanceView`, `-_newStaticColorPillView`, `-_newLumaDodgePillView` and `-_newAlwaysOnHomeAffordancePillView`. The returned views are the concrete visual classes `MTLumaDodgePillView`, `MTStaticColorPillView`, `CSAlwaysOnHomeAffordancePillView` and `SBFHomeAffordanceView`.

- Each factory method is hooked: its result gets `setAlpha:0` at creation, and the original result registers pass straight back to SpringBoard.
- `-[setAlpha:]` is hooked on those four concrete visual classes only (never on `UIView` globally) and forces `alpha = 0` for every instance of them. In 1.0.0 only factory-marked views were clamped, which missed Lock Screen indicator views created outside the hooked factories or before they were installed; 1.1.0 clamps every instance of these four home-indicator-only visual classes (Lock Screen, AOD, apps, Home Screen, app switcher) and immediately zeroes any existing instances found with `views()` when each hook is installed.
- Parent home-gesture containers, frames, safe areas, hit testing, keyboard spacing and swipe-up/app-switcher gestures are untouched.
- `CSHomeAffordanceView`, `CSAlwaysOnHomeAffordancePillView`, `SBFHomeAffordanceView` and MaterialKit can load after jinsb starts; the script retries hook installation every 3 s for up to 20 minutes and stops once all classes are present.

### AlwaysFocus

iPhone Duo only (`"only": "duo"`; jinsb offers it only on that device). iOS 27.1+ puts a Focus quick action above the Lock Screen's bottom controls, but CoverSheet's `CSFocusQuickAction -showsButton` returns YES only while a Focus mode is active, so it is hidden otherwise.

- `-[CSFocusQuickAction showsButton]` is hooked to return YES, so CoverSheet's own quick-actions button stays visible with its fallback Focus symbol even when no Focus is active.
- `-[CSQuickActionsViewController _validateActions]` is hooked to create a `CSFocusQuickAction` with `initWithFocusMode:nil delegate:controller` and store it in the controller's `_focusAction` ivar through KVC if CoverSheet has not created one yet; the original `_validateActions` then passes it to `CSQuickActionsView -setFocusAction:` and builds the button with its native layout, slot and glass background.
- `-[CSQuickActionsViewController presentFocusPicker]` is hooked. With an active Focus (or one switched off earlier on the Lock Screen), the original method runs and toggles it off/on as before. With no Focus on record, the original method returns silently, so the tweak posts `[CSAction actionWithType:12]` to `-[CSCoverSheetViewController handleAction:fromSender:]` — the same action path CoverSheet uses for the native Focus activity picker — so tapping the idle button lets the user choose and turn on a Focus mode. Focus state and other Lock Screen controls are untouched. On builds without `CSFocusQuickAction` the hooks are skipped cleanly.
- 1.0.0 also forced `retainsFocusButtonInAOD` to YES. That sent `CSQuickActionsView -_applyFocusButtonMaterial` down the AOD-material path, which called `setHidesBackground:YES` on the button; the Lock Screen therefore showed only the bare moon glyph floating over the bottom quick actions. 1.1.0 removed those AOD hooks, leaving the native glass background and slot intact.
- 1.2.0 adds the idle-tap picker path so the always-visible button can turn a Focus mode on again.

### RotationLockFix

Fixes iOS 27.1's Rotation Lock leak in some apps (introduced with resizable/scene-driven orientations and the iPhone Duo's separate display orientation locks). Everything is untouched while orientation lock is off.

- `-[SBOrientationLockManager isEffectivelyLocked]` now returns YES whenever `isUserLocked` is set, and `-effectiveLockedOrientation` falls back to `-userLockOrientation`. This covers the case where iOS 27.1's effective-lock check says no even though the user turned Rotation Lock on.
- `-[SBDeviceApplicationSceneHandle supportedInterfaceOrientations]` narrows the app scene's orientation mask to the locked orientation when the app supports it; landscape-only apps while locked in portrait keep their own supported mask instead of receiving an unsupported orientation.
- `-[SpringBoard interfaceOrientationForRawOrientation:validOrientation:ignoringHomeScreenRotationStyle:onWindowScene:]` and its underscore variant return the locked interface orientation (1 portrait, 2 upside-down, 3 landscape left, 4 landscape right) instead of the raw device orientation while locked.

Orientation values are UIKit's UIInterfaceOrientation values; the mask is `1 << orientation`.

### DuoLeft

A port of **elixss/DuoLeft** (GPL-3.0; the 0.1.0-alpha.3 source plus its unreleased home-screen page-hold change), the iPhone Duo tweak for the closed phone's left hand. It is offered only on iPhone Duo (`"only": "duo"`); the wide display and the open phone are left alone. The original's hooks are ported to jinsb's `hook()` and all defaults are in the package settings.

- **Dock:** `-SBHomeScreenController _verticalDockEdgeForScreenRegion:` answers the left edge for the home region, and `SBFloatingDockController -setDockEdge:animated:` / `SBRootFolderView -setDockEdge:` move the dock and home screen pages to the configured side. The cover display's `SBFloatingDockPlatterView` has its glass removed with `-sbh_removeGlass` and its shadow `UIImageView` hidden (the same SpringBoard methods jinsb's ClearDock uses), so the left sidebar icons stand on the wallpaper without the opaque pill; switching the tweak off applies the glass again and shows the shadow. The wide display's dock is untouched.
- **Status cluster:** the Home Screen keeps the normal full-size status cluster; its bounds origin (around `SBStatusBarWindow`'s status bar) is moved so the cluster is mirrored to the configured side. In app scenes on the cover display `SBDeviceApplicationSceneViewController -_layoutStatusBar` hides the app status cluster (`STUIStatusBar`'s `foregroundView`) completely, and `STUIStatusBar -layoutSubviews` / `-_updateForegroundViewFrameIfNeeded` keep it hidden after SpringBoard's layout; the wide display's apps keep their normal status bar. On the Lock Screen, the real status cluster is hidden while `SBLockScreenManager -isLockScreenVisible` / `-isLockScreenActive` is true (refreshed on lock/unlock), and CoverSheet's fake status bar (`CSCoverSheetView -fakeStatusBar`) is hidden through `setFakeStatusBar:` / `-_layoutFakeStatusBar`.
- **Dynamic Island:** left completely untouched in every case (Home Screen, apps, Lock Screen, either side, compact or expanded). Earlier versions mirrored it to the left and moved its camera curtain; those hooks are removed, and `dlNormalizeIsland()` restores any leftover shifted bounds origin on `SBSystemApertureViewController`'s view when upgrading without a respring.
- **Lock Screen quick actions & notifications:** on the cover display, `CSQuickActionsView -layoutSubviews` (and `CSCoverSheetView -_layoutQuickActionsView`) mirror the quick-action button frames from the right-hand rail to the left side; the Focus quick action is moved too when it sits on the right. `CSQuickActionsButton -setFrame:` / `-setCenter:` mirror SpringBoard's own animation targets before the original setters run, so the wake animation never flashes back to the right; the post-layout hooks remain as a fallback. `CSCombinedListViewController -_suggestedListViewFrame` mirrors the notification column to the right side so notifications do not overlap the left quick actions. The wide display's Lock Screen is untouched.
- **Home screen / App Library / widget page:** `SBIconListGridLayoutConfiguration -portraitLayoutInsets` is swapped from `{top, 27, bottom, 115}` to a tighter left sidebar column (`{top, 88, bottom, 27}`, down from 100 pt), and the search bar content bounds are mirrored from `SBHSearchBar -_contentBoundsForBounds:`.
- **App layout:** `SBDeviceApplicationSceneHandle -_barPositionResolverForVerticallyCompact:isContinuityDisplay:` returns a `_UISceneBarPositionResolver` with leading/left bars; the `_UISceneSafeAreaCornerInsetConcreteResolver` and `_UISceneSafeAreaEdgeInsetConcreteResolver` init hooks swap the cluster's corner and the 84 pt right edge inset to the left with a 12 pt tighter margin (72 pt); `SBStatusBarReusePool -coordinateSpaceForHostedStatusBar:` and `SBWindowSceneStatusBarManager -setAvoidanceFrame:reason:statusBar:animationSettings:options:` handle hosted status bars; `SBControlCenterController -_trailingStatusBarRegionAnchorsToRightEdge` allows pulling Control Center from the left cluster on the Home Screen.
- **Switching sides:** a transparent `UIWindow` strip at the opposite edge takes a double-tap (the same idea as DuoMirror's Reachability trigger), and an optional invisible `tapWindow` window opens Control Center when tapped inside apps, as the original's hidden `tapWindow` option did.
- **Hold to toggle:** holding the Home Screen status cluster for 8 seconds turns DuoLeft off for the current run (restoring the stock layout, dock glass, grids and stock status cluster) and another 8-second hold turns it back on. The gesture uses the same self-target `UILongPressGestureRecognizer` / `-setEnabled:` technique, does not cancel normal touches, and its recognizer is kept/re-attached while the tweak is toggled off.
- **Settings:** `Controls on the left`, `Double-tap an edge to switch sides`, `Inside apps`, `Keep the camera corner free in apps`, `Start icons below the camera`, `Clock and status` (-12 to 12 pt), and `Extra tap window...`.

Differences from the original app tweak, because of the jinsb script API:

- A script cannot add `%new` methods to `UIWindow`, so both tap windows use a `UITapGestureRecognizer` as its own target (the FreePIP technique: a `-setEnabled:` hook matches our recognizers by identity) instead of adding `dl_edgeTapped:` / `dl_clusterTapped:` to `UIWindow`.
- A script cannot write the jinsb settings store, so the side changed by a double-tap lasts until the script restarts. Use the **Controls on the left** switch for a persistent side; changing any setting re-applies the current side.
- `whenGone()` in jinsb only takes a scalar argument, not a `CGRect`. Window hiding still uses `whenGone()`, but stock bounds/insets are restored by the cleanup when the tweak is switched off (and by a respring), not by a rect dead-man message if the jinsb app is killed while the tweak is active.
- The original's 0.35 s placement animation is applied immediately (the script bridge does not accept block arguments for SpringBoard's `UIView` animation methods).
- App-only pieces of DuoLeft (the Shortcuts “Switch Sides” action, update checker, in-app log/credits and restart-SpringBoard button) have no script equivalent and are not part of the port; switching sides from the script is the edge double-tap or the `Controls on the left` switch.
- Hook names from the original's 27.2.1 source that were not present in the iOS 27.1 SpringBoard binary checked here (`_statusBarSingleTapped:` and `_trailingStatusBarRegionAnchorsToRightEdge` were not found) are skipped cleanly by jinsb's `hook()`, which logs the missing selector; the rest of the layout still applies. The port was written against the original 0.1.0-alpha.3 source and checked against iOS 27.1 symbols where available; it has **not** been run on a device here.

### DuoPencil

iPhone Duo only (`"only": "duo"`), and an app-scoped tweak for the hidden PencilPairing app `com.apple.pencil.pairing.app` (`"app": "com.apple.pencil.pairing.app"`). iOS 27.2 is the first release that lets the iPhone Duo use Apple Pencil (USB-C) (board type B482). In the iOS 27.1 `PencilPairingAngel` binary (build 24A94232) the attach handler already contains the new pairing flow and B482 support, but rejects the attach when `accessory.type == B482` and `itk_isiPhone()` is true:

- `/System/Library/FeatureFlags/Domain/PencilPairing.plist` already has `NewPairingFlow` enabled on 27.1. The attach gate in `PencilPairingAngel` (`0x100027a84` in the 27.1 binary) first checks `PencilPairingFeatureFlags.newPairingFlowEnabled` and then, for `accessory.type == 3` (`B482`) on an iPhone, logs `Got an attach, but ignoring due to new b482 not supported.` and returns before the normal attach handler.
- The 27.2 iPhone Duo build `PencilPairingAngel` (24B91020, decrypted from the 27.2 OS image) has the same attach handler with that second test changed: on an iPhone, B482 is accepted when `PencilPairingFeatureFlags.experimentalUSBPencilSupportEnabled` is true (the new 27.2 `PencilPairingUI` feature flag), and then the same attach handling continues. So 27.1 already has the pairing path; only the phone check stops it.
- `itk_isiPhone()` in InputToolKitUI only asks `[UIDevice currentDevice].userInterfaceIdiom == UIUserInterfaceIdiomPhone` (0). It is the only `_itk_isiPhone` call in the 27.1 `PencilPairingAngel`.

The tweak runs inside `PencilPairingAngel` and hooks `-[UIDevice userInterfaceIdiom]` to return `UIUserInterfaceIdiomPad` (1) in that process only. `itk_isiPhone()` then returns false and the existing 27.1 new-pairing-flow path runs as it does on an iPad. A regular `hook()` is used rather than `always()`: `userInterfaceIdiom` returns `NSInteger`, and jinsb's constant-1 `always()` only accepts `BOOL`/char methods (`always: userInterfaceIdiom returns "q16@0:8", which 1 does not fit`). When the tweak is switched off, jinsb passes calls to the original getter again. For diagnosis it also logs (and passes through unchanged) `PencilPairingCoordinator -blePairing:accessoryAttached:...` and `PencilPairingServer -accessoryDidAttach` / `-accessoryDidDetach`, so jinsb's Log tab shows whether an attach event reaches `PencilPairingAngel` at all.

Using it:

1. Install DuoPencil from the source, then open jinsb's **Apps** tab. App-scoped packages for hidden system apps appear there by bundle id: open `com.apple.pencil.pairing.app`.
2. Tap **Inject** and keep jinsb open in the background. If `PencilPairingAngel` is not running, jinsb's app injection starts it; if that fails, attach the Pencil once to wake Angel and tap **Inject** again.
3. Attach or re-attach the Apple Pencil (USB-C). The normal pairing prompt/flow should appear, followed by the Pencil pairing and working as on an iPad. The tweak stays until `PencilPairingAngel` is closed or restarted; inject again after a restart.

**jinsb requirement:** jinsb 2.0's app injection cannot enter this hidden system app as shipped. In `AppInject.m`:

- `is_arm64e()` recognizes only CPU subtype 2 (`CPU_SUBTYPE_ARM64E`), but iOS 27 system binaries including `PencilPairingAngel` are arm64e.x1 with CPU subtype 12. It therefore injects with `nopac` and fails (`[INJ] FAILED: unexpected exception, or the target is an arm64e process - run without nopac`). Subtype 12 must be treated as arm64e for both thin and fat binaries.
- `locations()` blindly prepends `/private` to the bundle path, turning `/Applications/PencilPairingAngel.app` into the nonexistent `/private/Applications/...`, so the header cannot be read. System paths such as `/Applications/...` must be left as they are.

The local jinsb working copy (`ports/jinsb/jinsb/AppInject.m`, outside this repo) has both fixes. With an unpatched jinsb 2.0 build the tweak cannot be injected into `PencilPairingAngel`.

### Fixes in 1.1.0

- Removed the `NSProgress` hooks used in 1.0.0 by both tweaks. Hooking Foundation methods that SpringBoard can call from background threads could crash SpringBoard (reported as a respring when taking a screenshot). CameraTorch now hooks only the Camera Control button method and FreePIP only SpringBoard's PiP controllers and `UIGestureRecognizer`.
- CameraTorch now toggles the flashlight with no delay instead of waiting 0.45 s for a possible second click.
- NoHomeBar 1.1.0: Lock Screen indicator views that were not returned through the hooked factories stayed visible (factory-marker check missed them). `setAlpha:` on the four home-indicator visual classes now clamps every instance to 0, and the delayed CoverSheet/MaterialKit hook retry window is extended from 30 s to 20 minutes.
- AlwaysFocus 1.1.0: removed the forced `retainsFocusButtonInAOD` hooks that stripped the Focus button's glass background and left only the moon icon; the button now uses CoverSheet's native quick-action appearance.
- AlwaysFocus 1.2.0: tapping the idle Focus button now posts CoverSheet's picker `CSAction` so the native Focus activity picker opens when no Focus mode is active (previously the button did nothing).

## Rebuilding the JSON

Edit `src/tweaks/<Tweak>/package.json`, `tweak.js` or `icon.png`, then regenerate the root files from the editable source:

```sh
python3 tools/make_source.py src -o .
```

`tools/make_source.py` is copied from [34306/jinsb](https://github.com/34306/jinsb) (`tools/make_source.py`) and does not need to be modified. Commit the regenerated `repo.json`, `packages/` and `icons/` after changing a script or version.

## Testing notes

The scripts' logic was exercised with a local mock of jinsb's script prelude (hooks, timers, SpringBoard objects) covering FreePIP's lock/unlock, pan, pinch, rotation and padding hooks, CameraTorch's immediate-toggle press case, CameraClick's click counting and 0.35 s wait, one/two/three/four click dispatch, Action Button down/long press/up timing (including the Duo immediate path and repress), flashlight, Silent Mode ringer/picture state, Camera Control release polling and display-off wake/second launch, the native counter handshake (open camera app, iOS setting changed, native 400 ms reset), switching off/on restore and Duo `isProminent` override, and NoHomeBar's factory result marking, alpha clamping, unmarked-view pass-through and delayed CoverSheet hook installation, AlwaysFocus's forced `showsButton`, idle action creation and picker action, RotationLockFix's lock-manager fallbacks, scene orientation mask narrowing and SpringBoard orientation mapping, DuoPencil's app-scoped hook of `-[UIDevice userInterfaceIdiom]` returning 1, and DuoLeft's cover-display detection, dock/cluster/grid shifts, Dynamic Island left untouched (including restoring an old shifted bounds origin), side switching by gesture, page hold, safe-area/bar/occlusion hooks, switch-off cleanup, optional app-cluster tap window, app status cluster hiding (and keeping it hidden after status bar layout), normal Home Screen cluster behavior, Lock Screen status-cluster hiding (real and fake status bars), Lock Screen quick-action mirroring to the left (including frame/centre hook targets and notification column mirroring), the 8-second status-cluster hold toggle, dock glass/shadow removal and the tighter left sidebar margins. They have **not** been run on a device here. If a private SpringBoard selector has a different name on your iOS build, jinsb's Log tab shows the hook-installation message (`hook: ... does not exist`) or the tweak's own `FreePIP:` / `CameraTorch:` / `CameraClick:` / `NoHomeBar:` / `AlwaysFocus:` / `RotationLockFix:` / `DuoLeft:` log line.

## Credits and licenses

- FreePIP by Soh Satoh — <https://github.com/sohsatoh/FreePIP>, GPL-3.0.
- CameraTorch by elixss — <https://github.com/elixss/CameraTorch>, GPL-3.0.
- CameraClick by elixss — <https://github.com/elixss/CameraClick>, GPL-3.0.
- NoHomeBar indicator class/method research: sahinkaa/NoHomeBar26 — <https://github.com/sahinkaa/NoHomeBar26>.
- DuoLeft by elixss — <https://github.com/elixss/DuoLeft>, GPL-3.0; based on DuoMirror of jinsb.
- jinsb by 34306 — <https://github.com/34306/jinsb> (`tools/make_source.py` and the script API).
- AlwaysFocus by martinn000 (CoverSheet `CSFocusQuickAction` / `CSQuickActionsViewController` hooks).
- RotationLockFix by martinn000 (SpringBoard orientation lock / traits hooks).
- DuoPencil by martinn000 (PencilPairingAngel B482 iPhone attach-gate bypass).
- Ports (FreePIP, CameraTorch, CameraClick, DuoLeft), NoHomeBar script, AlwaysFocus script, RotationLockFix script, DuoPencil script and icons by martinn000.
