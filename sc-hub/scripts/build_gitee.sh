#!/usr/bin/env bash
# Run in Gitee Go's Linux Rust container. Never pass the release token to Cargo.
set -euo pipefail
set +x
token=${SC_HUB_RELEASE_TOKEN:-}
unset SC_HUB_RELEASE_TOKEN RELEASE_TAG

target=x86_64-pc-windows-gnu
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc
export WINDRES=x86_64-w64-mingw32-windres
export CARGO_NET_GIT_FETCH_WITH_CLI=true
rustc --version

# The image mounts rustc's sysroot read-only. Keep host tools and build
# scripts on that sysroot and override only the Windows target.
sysroot=$(mktemp -d)
trap 'rm -rf "$sysroot"' EXIT
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS="--sysroot=$sysroot"

# Gitee Go's Ubuntu Rust image provides rustc/cargo without rustup.
# Use only the matching target library, pinned by the official manifest:
# https://static.rust-lang.org/dist/channel-rust-1.89.0.toml
install_std() {
    local version package file sha origin url
    version=$(rustc --version | awk '{print $2}')
    [[ "$version" == 1.89.0 ]] || { echo "Unexpected Rust version: $version"; return 1; }
    package="rust-std-$version-$target"
    mkdir -p "$HOME/.cache/sc-hub-rust"
    file="$HOME/.cache/sc-hub-rust/$package.tar.gz"
    sha=a689e90454bffdf017c1a59702afcccd42b228a1aa4ff6cd63497c0f13f13ec3
    for origin in https://rsproxy.cn https://static.rust-lang.org; do
        if [[ -f "$file" ]] && echo "$sha  $file" | sha256sum -c --status; then break; fi
        url="$origin/dist/2025-08-07/$package.tar.gz"
        if command -v curl >/dev/null; then
            curl -fsSL --connect-timeout 15 --max-time 300 "$url" -o "$file" || continue
        else
            wget -q --timeout=60 --tries=2 -O "$file" "$url" || continue
        fi
    done
    echo "$sha  $file" | sha256sum -c -
    tar -xzf "$file" -C "$sysroot" --strip-components=2 \
        "$package/rust-std-$target/lib/rustlib/$target"
}
install_std
# Check the compiler/stdlib pair without requiring a linker.
echo 'pub fn check() {}' | rustc --target "$target" --sysroot "$sysroot" \
    --crate-type lib --emit metadata -o "$sysroot/check.rmeta" -

# Detect blocked SDK access before the slower system package installation.
cargo fetch --locked --target "$target" --manifest-path sc-hub/Cargo.toml

# The Gitee Go 1.89 image is Ubuntu. Cache packages outside Docker's
# auto-cleaned /var/cache/apt, and let apt revalidate the signed indexes.
cache="$HOME/.cache/sc-hub-apt"
mkdir -p "$cache"/{archives,lists}/partial
apt_opts=(-o "Dir::Cache::archives=$cache/archives" -o "Dir::State::lists=$cache/lists"
          -o Acquire::Languages=none -o Acquire::Retries=2)
export DEBIAN_FRONTEND=noninteractive
apt-get "${apt_opts[@]}" update
# The generic metapackage pulls both POSIX and Win32 compilers (~42 MB extra).
apt-get "${apt_opts[@]}" install -y --no-upgrade --no-install-recommends gcc-mingw-w64-x86-64-win32 \
    cmake nasm make protobuf-compiler python3 python3-requests git ca-certificates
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
