#!/usr/bin/env bash
set -eu
WITHOUT_SEARCH_INDEX=1
source "$(dirname "${BASH_SOURCE[0]}")/../code-trace/before.sh"
at_commit markur4/LTCook-classic ca9a140ff02f5552fd2570ccb08b204292767826
