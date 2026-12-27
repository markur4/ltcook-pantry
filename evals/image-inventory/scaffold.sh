#!/usr/bin/env bash
# The cards of cards.sh, whose head lists what is wrong with them.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/pillow.sh"
source "$evals/image-inventory/cards.sh"

commit_fixture
