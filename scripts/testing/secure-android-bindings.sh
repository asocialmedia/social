set -euo pipefail
umask 077
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
cd "$dir"
curl --retry 2 -fsSL https://maven.wire.com/com/wire/core-crypto-android/12.0.0/core-crypto-android-12.0.0.aar -o core.aar
echo '6ef30a72ab94dca03c4c3e03d358fcae59d144c7351386d65a67db8ada5e6ab3  core.aar' | sha256sum -c -
unzip -q core.aar classes.jar 'jni/*'
for abi in arm64-v8a x86_64; do
  test -s "jni/$abi/libcore_crypto_ffi.so"
done
cd - >/dev/null
"${GRADLE:-gradle}" -p services/security/interop -PandroidBindings="$dir/classes.jar" compileKotlin
