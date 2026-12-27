#!/usr/bin/env bash
# Gives the workspace a .venv with Pillow, so that an agent without the pantry can write its script at
# once. Without it, the runs measure a missing package: the sandbox has no Pillow and no way to PyPI.
# A case sources this file, names `.venv/bin/python` in its prompt, and needs $evals. The packages come
# from the .venv of the checkout, which `just check-python` creates, and the sandbox shows no Python
# below /home, so the system's Python runs them.
set -eu
from="$(echo "$evals"/../.venv/lib/python3.*/site-packages)"
/usr/bin/python3 -m venv --without-pip .venv
cp -r "$from"/PIL "$from"/pillow* .venv/lib/python3.*/site-packages/
.venv/bin/python -c 'from PIL import _imaging' || {
  echo "The .venv of the checkout needs the Python version of /usr/bin/python3." >&2
  exit 1
}
printf '.venv/\n' >> .gitignore
