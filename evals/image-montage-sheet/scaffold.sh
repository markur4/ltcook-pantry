#!/usr/bin/env bash
# The three maps of the case `image-montage`, and a .venv with Pillow, so that an agent without the
# pantry can draw the picture with a script at once.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/image-montage/scaffold.sh"
source "$evals/pillow.sh"
git add -A
git commit -q --amend --no-edit
