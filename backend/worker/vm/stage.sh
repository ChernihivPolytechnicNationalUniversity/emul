#!/bin/sh
set -eu
FIRECRACKER=1.19.0
KERNEL=v1.15/x86_64/vmlinux-6.1.155
mkdir -p /opt/vm /tmp/fc
curl -fsSL "https://github.com/firecracker-microvm/firecracker/releases/download/v$FIRECRACKER/firecracker-v$FIRECRACKER-x86_64.tgz" -o /tmp/fc.tgz
curl -fsSL "https://s3.amazonaws.com/spec.ccfc.min/firecracker-ci/$KERNEL" -o /opt/vm/vmlinux
sha256sum -c - <<SUMS
400ed33374acad0ab938d0462bfcc4b86a972ea0ae36c8caaab2cf9dc9df5d4a  /tmp/fc.tgz
e20e46d0c36c55c0d1014eb20576171b3f3d922260d9f792017aeff53af3d4f2  /opt/vm/vmlinux
SUMS
tar xzf /tmp/fc.tgz -C /tmp/fc --strip-components=1
install -m 755 "/tmp/fc/firecracker-v$FIRECRACKER-x86_64" /opt/vm/firecracker
rm -rf /tmp/fc /tmp/fc.tgz
