# Android development on Windows + WSL

Run the emulator and Android Studio on **Windows**. Keep the repository, Bun, Metro, Java, Gradle, and a separate **Linux Android SDK** inside WSL.

## Setup

- Install Android SDK tools on both systems; keep platform-tools versions aligned.
- Point WSL's `ANDROID_HOME` at its Linux SDK, never the Windows SDK directory.
- Enable `networkingMode=mirrored` under `[wsl2]` in Windows `%USERPROFILE%\.wslconfig`. Restart WSL after changing it.
- Start an AVD, such as `Pixel_9`, in Windows Android Studio's Device Manager.
- Start Windows ADB from PowerShell:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" start-server
```

Configure WSL fish, adjusting the Linux SDK location if needed:

```fish
set -gx ANDROID_HOME $HOME/Android/Sdk
set -gx ADB_SERVER_SOCKET tcp:127.0.0.1:5037
fish_add_path $ANDROID_HOME/platform-tools $ANDROID_HOME/cmdline-tools/latest/bin
```

Persist these settings in `~/.config/fish/config.fish`. `adb devices` in WSL should list the Windows emulator; `adb server-status` should report Windows `adb.exe`. Use one Windows ADB server for this setup.

## Run

From `apps/mobile`, in WSL:

```sh
env REACT_NATIVE_PACKAGER_HOSTNAME=127.0.0.1 bun run dev:android --device emulator-5554
```

This builds/installs the development client, reverses ports **3000, 3001, 8082**, and starts Metro. Device selection uses the ADB serial, so an unavailable emulator console name does not prevent startup.

Replace `emulator-5554` with the serial from `adb devices`.

For an already installed development build:

```sh
bun run reverse --device emulator-5554
bun run start --localhost
```

Open the development app on that same device and connect to `http://127.0.0.1:8082`. Reapply reverses after restarting the emulator. Start the web/API and auth services separately on ports 3000 and 3001; Metro alone cannot load the feed.

Shell settings and SDK installations are machine-local and are not committed.

## Check a release on the emulator

The GitHub release download `asocialmedia-latest.apk` targets ARM64. An x86_64 emulator can run it if Android lists `arm64-v8a` in `adb shell getprop ro.product.cpu.abilist`. For native x86_64 execution, use the `mobile-apk-x86_64` artifact from the CI workflow's `emulator_apk` dispatch.

After installing the APK, run `ANDROID_SERIAL=emulator-5554 bun scripts/smoke/native-startup-smoke.ts` from `apps/mobile`. The check cold-starts the app and waits for interactive controls without clearing stored data.

### Recommendation delivery

Run `bun test src/features/gusts/lib/{recommendation-tracker,gusts-api}.test.ts src/features/feed/lib/{view-batcher,feed-api}.test.ts` here. In a disposable session verify a failed send followed by success, a pending request during navigation and a reader change. Home and Gusts send the original reader with ASM feedback. A 409 ends the attempt. Keep the [compatible Web handler](../../docs/architecture/recommendation-replay.md#web-feedback-delivery) installed. Public view snapshots survive ordinary restarts separately. Home and Gusts share a session queue. Leaving either screen requests a flush and allows transient failures to retry.

### Verify a local APK

Use `ASM_ANDROID_ABI=x86_64` for the release script on an x86_64 emulator. For a direct Gradle build pass `-PreactNativeArchitectures=x86_64` to `assembleRelease`. Run Expo prebuild after updating the split plugin. The APK splits now follow the native libraries selected for that invocation. The release packager checks the actual module paths before copying a signed artifact. Discard stale outputs from earlier invocations. An APK name and successful installation alone do not establish that its native modules can load. App bundles retain the existing Play-managed split behavior.

### Signed network acknowledgements

Run `bun test src/features/network/lib/observation-queue.test.ts`. The queue sends the observing reader and requests ordered receipts from Web. Test a failed send without further scrolling, a partial result, an account switch and a delayed reply. Keep the feedback endpoint compatible with aggregate responses for older apps. Run `bun test src/features/network/lib/feedback-recovery.test.ts` for an interrupted write, encrypted recovery and logout. Use only synthetic records. Confirm an ordinary process restart with the same session keeps pending rows while a new sign-in cannot replay them. Cache eviction or unavailable secure storage can lose pending work.
