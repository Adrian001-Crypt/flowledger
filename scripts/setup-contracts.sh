#!/usr/bin/env bash
# Fetches the pinned forge-std test library (contracts/lib is not committed).
set -euo pipefail
cd "$(dirname "$0")/../contracts"
mkdir -p lib
if [ ! -d lib/forge-std ]; then
  git clone --quiet https://github.com/foundry-rs/forge-std.git lib/forge-std
fi
git -C lib/forge-std checkout --quiet bd8c87087369377df8b451de74fb3a4fa9a7f577
echo "forge-std ready at $(git -C lib/forge-std rev-parse --short HEAD)"
