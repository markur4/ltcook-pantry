#!/usr/bin/env bash
# The three pictures of plates.py.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
.venv/bin/python -I "$evals/image-crop-set/plates.py"

commit_fixture
