#!/usr/bin/env bash
# The sign and the pictures of signs.py.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
.venv/bin/python -I "$evals/image-similarity/signs.py"

commit_fixture
