#!/usr/bin/env bash
set -eu
source "$(dirname "${BASH_SOURCE[0]}")/../fixture.sh"
source "$(dirname "${BASH_SOURCE[0]}")/../documents.sh"
printf 'method,path,owner\nGET,/,desk\n' > src/endpoints.csv
commit_fixture
