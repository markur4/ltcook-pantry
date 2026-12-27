#!/usr/bin/env bash
# The two versions of the cards of cards.py.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
.venv/bin/python -I "$evals/image-compare-set/cards.py"

commit_fixture
