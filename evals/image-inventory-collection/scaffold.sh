#!/usr/bin/env bash
# The cards of cards.py, whose head lists what is wrong with them.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
.venv/bin/python -I "$evals/image-inventory-collection/cards.py"

commit_fixture
