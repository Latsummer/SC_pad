#!/usr/bin/env bash
# Run in Gitee Go's Linux Rust container. Never pass the release token to Cargo.
set -euo pipefail
set +x
token=${SC_HUB_RELEASE_TOKEN:-}
unset SC_HUB_RELEASE_TOKEN RELEASE_TAG

if command -v apt-get >/dev/null; then
    export DEBIAN_FRONTEND=noninteractive
    apt-get update
    apt-get install -y --no-install-recommends gcc-mingw-w64-x86-64 binutils-mingw-w64-x86-64 \
        cmake nasm make protobuf-compiler python3 python3-requests git ca-certificates
elif command -v dnf >/dev/null; then
    dnf install -y mingw64-gcc mingw64-binutils cmake nasm make protobuf-compiler python3 python3-requests git
else
    echo "Expected a Debian or RPM Rust build image with MinGW support." >&2
    exit 1
fi

target=x86_64-pc-windows-gnu
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc
export WINDRES=x86_64-w64-mingw32-windres
export CARGO_NET_GIT_FETCH_WITH_CLI=true
rustup target add "$target"
rustc --version
protoc --version

# Shallow checkouts may not have the triggering tag. Fetch history for release notes.
remote=https://gitee.com/latsummer/sc_pad.git
args=()
if [[ $(git rev-parse --is-shallow-repository) == true ]]; then args+=(--unshallow); fi
git fetch "${args[@]}" "$remote" HEAD 'refs/tags/sc-hub-v*:refs/tags/sc-hub-v*'
tag=$(python3 sc-hub/scripts/publish_gitee.py --resolve-tag)
if [[ -n "$tag" ]]; then
    : "${token:?Configure SC_HUB_RELEASE_TOKEN in Gitee Go}"
    export RELEASE_TAG="$tag"
fi

cargo build --locked --release --target "$target" --manifest-path sc-hub/Cargo.toml
SC_HUB_RELEASE_TOKEN="$token" python3 sc-hub/scripts/publish_gitee.py
