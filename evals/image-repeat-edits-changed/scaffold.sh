#!/usr/bin/env bash
# The cards of cards.py, with a paper that changed after the records were written. The .venv also gets
# NumPy and SciPy, which the drawing needs, and which an agent without the pantry can use for its script.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
cp -r "$from"/numpy* "$from"/scipy* .venv/lib/python3.*/site-packages/
.venv/bin/python -c 'import scipy.ndimage'
.venv/bin/python -I "$evals/image-repeat-edits/cards.py" 6 changed

commit_fixture
