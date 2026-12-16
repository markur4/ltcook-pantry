#!/usr/bin/env bash
# Builds the index that all runs of a case share. Claude Code stops the setup of a run after five
# minutes, and the first index of a large repository takes longer. Call this before its first run.
# Usage: evals/code-trace/ready.sh <case> ...
set -eu
evals="$(cd "$(dirname "$0")/.." && pwd)"
for name in "$@"; do
  made="$(mktemp -d "${XDG_CACHE_HOME:-$HOME/.cache}/pantry-evals/ready-XXXXXX")"
  mkdir -p "$made/home/workspace"
  (cd "$made/home/workspace" && bash "$evals/$name/scaffold.sh")
  rm -rf "$made"
  echo "$name is ready"
done
