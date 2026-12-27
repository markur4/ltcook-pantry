#!/usr/bin/env bash
# The two versions of a single card of ../image-compare-set/cards.py.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
.venv/bin/python -I "$evals/image-compare-set/cards.py" pair

commit_fixture
