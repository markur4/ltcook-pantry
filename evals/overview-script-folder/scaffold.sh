#!/usr/bin/env bash
set -eu
source "$(dirname "${BASH_SOURCE[0]}")/../fixture.sh"
mkdir scripts
mv agents/dev/boot-median.sh scripts/
rm -r agents
sed -i.bak 's|/\.\./\.\."|/.."|' scripts/boot-median.sh
rm scripts/boot-median.sh.bak
commit_fixture
