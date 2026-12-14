#!/usr/bin/env bash
set -eu
source "$(dirname "${BASH_SOURCE[0]}")/../fixture.sh"
head -c 1310 /dev/zero | tr '\0' 'l' > assets/label.svg
head -c 742 /dev/zero | tr '\0' 'm' > assets/mark.svg
head -c 2604 /dev/zero | tr '\0' 'v' > assets/van.svg
commit_fixture
