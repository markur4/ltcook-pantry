#!/usr/bin/env bash
# The same cards as in image-inventory, for a question about a single one of them.
set -eu
evals="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$evals/fixture.sh"
source "$evals/image-inventory/cards.sh"

commit_fixture
