#!/bin/sh
set -eu
PART=$1
CRATES=${2:-/rust}
ROOT=${3:-/opt/rust}
CHANNEL=nightly-2026-10-31
HOST=$(uname -m)-unknown-linux-gnu
LIB="$ROOT/toolchain/lib/rustlib"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
export CARGO_HOME="$WORK/cargo" PATH="$ROOT/toolchain/bin:$PATH"

libraries() {
  grep -oE '"/[^"]+(/'"$2"'/release/[^"]+\.(rlib|rmeta)|\.so)"' "$1" | tr -d '"' | grep -v "$3" | sort -u | xargs -I{} cp {} "$4/"
}

crates_for() {
  board=$1 target=$2
  out="$ROOT/crates/$board"
  mkdir -p "$ROOT/crates/$PART" "$out/link"
  cargo build -v --release --locked --message-format json --manifest-path "$CRATES/$PART/Cargo.toml" \
    --features "$board" --target "$target" --target-dir "$WORK/build" > "$WORK/$board.json" 2> "$WORK/$board.log" || { grep -v Running "$WORK/$board.log"; exit 1; }
  libraries "$WORK/$board.json" "$target" emul_crates "$ROOT/crates/$PART"
  grep -E 'Running .*--crate-name emul_crates ' "$WORK/$board.log" | grep -oE "[-][-]extern '?[a-z0-9_]+=[^ ']+" | sed -E "s/.* '?([a-z0-9_]+)=.*\/lib(.*)\.r(lib|meta)/\1 lib\2/" > "$out/externs"
  test -s "$out/externs"
  grep -oE '"out_dir":"[^"]+"' "$WORK/$board.json" | cut -d'"' -f4 | while read -r dir; do
    find "$dir" -name '*.x' -exec cp {} "$out/link/" \;
  done
}

case $PART in
  toolchain)
    export RUSTUP_HOME="$WORK/rustup"
    curl -fsSL "https://static.rust-lang.org/rustup/dist/$HOST/rustup-init" -o "$WORK/rustup-init"
    curl -fsSL "https://static.rust-lang.org/rustup/dist/$HOST/rustup-init.sha256" | sed "s| .*|  $WORK/rustup-init|" | sha256sum -c - >/dev/null
    chmod +x "$WORK/rustup-init"
    "$WORK/rustup-init" -y -q --no-modify-path --profile minimal --default-toolchain "$CHANNEL" -t thumbv7em-none-eabihf -c rust-src
    mkdir -p "$ROOT"
    mv "$RUSTUP_HOME/toolchains/$CHANNEL-$HOST" "$ROOT/toolchain"
    ;;
  arm)
    for memory in "$CRATES"/arm/memory/*.x; do
      board=$(basename "$memory" .x)
      crates_for "$board" thumbv7em-none-eabihf
      cp "$memory" "$ROOT/crates/$board/link/memory.x"
    done
    ;;
  avr)
    export RUSTFLAGS="-C target-cpu=atmega328p"
    mkdir -p "$WORK/core/src" "$LIB/avr-none/lib"
    printf '[package]\nname = "nothing"\nversion = "0.0.0"\nedition = "2021"\n[profile.release]\npanic = "abort"\nopt-level = "s"\ncodegen-units = 1\n' > "$WORK/core/Cargo.toml"
    printf '#![no_std]\n' > "$WORK/core/src/lib.rs"
    cargo build -q --release -Z build-std=core --message-format json --manifest-path "$WORK/core/Cargo.toml" --target avr-none --target-dir "$WORK/core/build" > "$WORK/core.json"
    libraries "$WORK/core.json" avr-none libnothing "$LIB/avr-none/lib"
    for board in nano uno; do crates_for "$board" avr-none; done
    ;;
  slim)
    rm -rf "$LIB/src" "$ROOT/toolchain/share"
    ;;
esac
