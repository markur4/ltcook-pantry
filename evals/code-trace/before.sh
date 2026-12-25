#!/usr/bin/env bash
# Puts a real repository into the empty workspace, in the state before one of its commits.
before_commit() {
  state_of "$1" "$2" "$2~1"
}

# The same in the state of the commit itself.
at_commit() {
  state_of "$1" "$2" "$2"
}

# The history goes, because it holds the answer. The remote stays, because code_trace finds
# its index by it.
state_of() {
  local address="https://github.com/$1"
  git init -q -b main
  git fetch -q --depth 2 "$address" "$2"
  git checkout -q --detach "$3"
  rm -rf .git
  git init -q -b main
  git remote add origin "$address"
  git config user.name "Clerk"
  git config user.email "clerk@example.invalid"
  git config commit.gpgsign false
  git add -A
  git commit -q -m "Start"
  # > A case that asks no question by meaning sets this, and then needs no ColGREP.
  [ -n "${WITHOUT_SEARCH_INDEX:-}" ] || ready_index
}

# Every run has an empty home folder, so ColGREP would download its model and index the
# repository each time. In daily use both are there after the first question. So all runs
# share them, and they are complete before the agent starts.
ready_index() {
  local home shared name
  home="$(dirname "$PWD")"
  shared="$(dirname "$(dirname "$home")")/search-cache"
  mkdir -p "$home/.cache"
  for name in colgrep huggingface ltcook-pantry; do
    mkdir -p "$shared/$name"
    ln -s "$shared/$name" "$home/.cache/$name"
  done
  # > ColGREP refuses a second update of one index, and two runs start at once.
  env -u HF_HOME -u XDG_CACHE_HOME HOME="$home" flock "$shared/lock" \
    bun "$(dirname "${BASH_SOURCE[0]}")/index.ts" "$PWD"
}
