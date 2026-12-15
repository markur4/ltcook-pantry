#!/usr/bin/env bash
# The scratch repository of the repo-trace cases: the pantry's own src/ and tests/ at a fixed
# commit, so that every run answers the same questions about the same code. A case's
# scaffold.sh sources this file in the empty workspace.
set -eu
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
git -C "$root" archive 663637691d5bc8d98c462b00c7e0efe2d8826c6e -- src tests | tar -x
git init -q -b main
git config user.name "Cook"
git config user.email "cook@example.invalid"
git config commit.gpgsign false
git add -A
git commit -q -m "The code"
