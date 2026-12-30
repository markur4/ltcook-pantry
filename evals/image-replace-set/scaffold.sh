#!/usr/bin/env bash
# The two decks of decks.py.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
.venv/bin/python -I "$evals/image-replace-set/decks.py"

commit_fixture
