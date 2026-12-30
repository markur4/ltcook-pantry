#!/usr/bin/env bash
# The poster of poster.py. The .venv also gets NumPy and SciPy, because a script that grows an area
# and softens its edge would use them.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
cp -r "$from"/numpy* "$from"/scipy* .venv/lib/python3.*/site-packages/
.venv/bin/python -c 'import scipy.ndimage'
.venv/bin/python -I "$evals/image-mask/poster.py"

commit_fixture
