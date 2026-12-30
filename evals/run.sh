#!/usr/bin/env bash
# Run the eval cases with and without the pantry. `just eval` and `just eval-case` call this script.
# Usage: evals/run.sh <case glob> <model> <runs> <ceiling in USD>
# EVAL_KEEP=1 keeps every run's workspace and transcript below ~/.cache/pantry-evals.
# EVAL_WITHOUT_BASH=1 grants no shell, for a computer on which the sandbox refuses one.
# EVAL_ONLY_WITH=1 leaves out the runs without the pantry, to measure a change of the pantry alone.
set -eu
cd "$(dirname "$0")/.."

stop() {
  echo "Not started: $1" >&2
  exit 1
}
command -v claude > /dev/null || stop "Claude Code (claude) was not found."
# > With a key set, the runs would be billed to the key and not to the plan.
for name in ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN; do
  [ -z "${!name:-}" ] || stop "$name is set. Unset it, so that the runs use your plan."
done
# > The sandbox hides /home on Linux, and with it everything that Homebrew installed.
if [ "$(uname)" = Linux ] && ! type -aP just | grep -qv '^/home/'; then
  stop "the sandbox needs a just outside /home. Install it with your system's package manager."
fi

bash=1
[ -z "${EVAL_WITHOUT_BASH:-}" ] || bash=

# > Below /tmp the sandbox makes a case's workspace read-only.
export TMPDIR="${XDG_CACHE_HOME:-$HOME/.cache}/pantry-evals"
mkdir -p "$TMPDIR"
root="$PWD"
out="evals/results/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$out"

# > The sandbox leaves empty files such as .npmrc in the folder it starts from.
cd "$TMPDIR"
claude plugin eval "$root" --case "$1" --model "$2" --runs "$3" --max-cost-usd "$4" -j 2 \
  --scaffold --mocks off --trust-plugin --no-publish --threshold 0 \
  --allow-tools ${bash:+Bash} Write Edit WebSearch WebFetch mcp__plugin_pantry_pantry__repo_env_overview \
  mcp__plugin_pantry_pantry__code_trace mcp__plugin_pantry_pantry__file_inspect \
  mcp__plugin_pantry_pantry-web__web_search mcp__plugin_pantry_pantry-web__web_fetch \
  mcp__plugin_pantry_pantry-web__web_content mcp__plugin_pantry_pantry-web__web_verify \
  mcp__plugin_pantry_pantry-images__image_diff mcp__plugin_pantry_pantry-images__image_diff_set \
  mcp__plugin_pantry_pantry-images__image_montage \
  mcp__plugin_pantry_pantry-images__image_composite mcp__plugin_pantry_pantry-images__image_warp \
  mcp__plugin_pantry_pantry-images__image_transfer_detail \
  mcp__plugin_pantry_pantry-images__image_inventory mcp__plugin_pantry_pantry-images__image_crop_set \
  mcp__plugin_pantry_pantry-images__image_compare_set \
  mcp__plugin_pantry_pantry-images__image_similarity \
  mcp__plugin_pantry_pantry-images__image_locate_crop \
  mcp__plugin_pantry_pantry-images__image_mask \
  mcp__plugin_pantry_pantry-images__image_replace_set \
  ${EVAL_KEEP:+--keep-temp} ${EVAL_ONLY_WITH:+--ablation none} --output-dir "$root/$out" < /dev/null
echo "Results: $out"
