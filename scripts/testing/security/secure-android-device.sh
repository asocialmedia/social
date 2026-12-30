set -euo pipefail
serial=${1:?Pass the serial of a test emulator}
[[ "$serial" =~ ^emulator-[0-9]+$ ]]
device=(adb -s "$serial")
package=org.asocialmedia.interop
project=services/security/android-test
bash scripts/testing/security/build-android-files.sh
"${device[@]}" get-state | grep -qx device
test -z "$("${device[@]}" shell pm list packages "$package")"
"${GRADLE:-gradle}" -p "$project" --max-workers=2 assembleDebug
"${device[@]}" install -R "$project/build/outputs/apk/debug/asm-android-test-debug.apk"
trap '"${device[@]}" uninstall "$package"' EXIT
output=$(timeout 90 "${device[@]}" shell am instrument -w "$package/.DeviceCheck")
printf '%s\n' "$output"
grep -q 'INSTRUMENTATION_RESULT: check=passed' <<<"$output"
grep -q 'INSTRUMENTATION_CODE: -1' <<<"$output"
