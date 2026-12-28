#!/usr/bin/env bash
# The sheets and the cut-outs of sheets.py. The .venv also gets NumPy and SciPy, because a script that
# looks for a cut-out would use them.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
cp -r "$from"/numpy* "$from"/scipy* .venv/lib/python3.*/site-packages/
.venv/bin/python -c 'import scipy.signal'
.venv/bin/python -I "$evals/image-locate-crop/sheets.py"

commit_fixture
