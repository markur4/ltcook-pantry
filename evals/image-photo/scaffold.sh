#!/usr/bin/env bash
# A phone photo of a market stall, the stall's new sign, and a soft mask that says how much of
# the new sign shows at each pixel. The photo is a JPEG that is stored turned and says so in its
# EXIF orientation. The scaffolds have only a PNG writer, so the pictures are committed files.
set -eu
case_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$case_dir/../fixture.sh"

cp "$case_dir"/assets/{stall.jpg,sign-new.png,sign-mask.png} assets/

commit_fixture
