set -euo pipefail
ndk=${ANDROID_NDK_HOME:-${ANDROID_HOME:?Set ANDROID_HOME}/ndk/27.1.12297006}
host=linux-x86_64
if [[ "$(uname)" == Darwin ]]; then host=darwin-x86_64; fi
bin=$ndk/toolchains/llvm/prebuilt/$host/bin
target=${CARGO_TARGET_DIR:-.cache/cargo}
export CARGO_TARGET_DIR="$target"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$bin/aarch64-linux-android26-clang"
export CARGO_TARGET_X86_64_LINUX_ANDROID_LINKER="$bin/x86_64-linux-android26-clang"
export CARGO_TARGET_AARCH64_LINUX_ANDROID_RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384"
export CARGO_TARGET_X86_64_LINUX_ANDROID_RUSTFLAGS="-C link-arg=-Wl,-z,max-page-size=16384"
cargo build --locked --release -p asm-mobile-files --target aarch64-linux-android --target x86_64-linux-android
output=apps/mobile/modules/secure-messaging/android/build/native
for arch in aarch64 x86_64; do
  abi=$arch
  if [[ $arch == aarch64 ]]; then abi=arm64-v8a; fi
  mkdir -p "$output/$abi"
  cp "$target/$arch-linux-android/release/libasm_mobile_files.so" "$output/$abi/"
done
