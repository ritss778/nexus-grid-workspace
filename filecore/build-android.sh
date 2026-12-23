#!/bin/bash
# Builds the file engine for Android (arm64, arm, x86_64) into $OUT/<abi>/libnexus_files.so.
# Needs Rust with the three Android targets and the NDK (r28 or newer):  NDK=/opt/ndk/android-ndk-r28c OUT=… ./build-android.sh
set -euo pipefail; cd "$(dirname "$0")"; N=${NDK:-/opt/ndk/android-ndk-r28c}/toolchains/llvm/prebuilt/linux-x86_64/bin; OUT=${OUT:-../android-launcher/app/src/main/jniLibs}
while read -r t clang abi; do
  U=$(echo "$t" | tr a-z- A-Z_); u=${t//-/_}
  export "CARGO_TARGET_${U}_LINKER=$N/$clang-clang" "CC_$u=$N/$clang-clang" "CXX_$u=$N/$clang-clang++" "AR_$u=$N/llvm-ar" "CARGO_TARGET_${U}_RUSTFLAGS=-C link-arg=-Wl,-z,max-page-size=16384"
  cargo build --release -p nexus-files --target "$t"; mkdir -p "$OUT/$abi"; "$N/llvm-strip" -o "$OUT/$abi/libnexus_files.so" "target/$t/release/libnexus_files.so"
done <<T
aarch64-linux-android aarch64-linux-android26 arm64-v8a
armv7-linux-androideabi armv7a-linux-androideabi26 armeabi-v7a
x86_64-linux-android x86_64-linux-android26 x86_64
T
