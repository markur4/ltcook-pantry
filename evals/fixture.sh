#!/usr/bin/env bash
# The scratch repository that every case starts from: a small parcel service with about 40 dev routines
# in three justfiles, package scripts and agents/dev/. A case's scaffold.sh sources this file in the
# empty workspace, adds its own files and calls `commit_fixture`.
# The dev routines that a case grades write a file in a format that cannot be guessed.
set -eu
mkdir -p agents/dev assets data docs src tools web

cat > justfile <<'EOF'
mod data
mod web

# List the recipes
default:
    @just --list

# Run every check of the repository
[group('Checks')]
check:
    @node tools/check.mjs

# Check the spelling of the documents
[group('Checks')]
spell:
    @node tools/note.mjs spell

# Look for links that lead nowhere
[group('Checks')]
links:
    @node tools/note.mjs links

# Start the server on a port
[group('Run')]
serve port="8080":
    @PORT={{port}} node src/server.mjs

# Send one parcel through the running server
[group('Run')]
send label weight="1":
    @node tools/note.mjs send {{label}} {{weight}}

# Show the last lines of the server log
[group('Run')]
logs lines="50":
    @node tools/note.mjs logs {{lines}}

# Remove everything below out/
clean:
    @rm -rf out

# Write the version into every manifest
[group('Release')]
bump level="patch":
    @node tools/note.mjs bump {{level}}

# Collect the changes since the last release
[group('Release')]
notes:
    @node tools/note.mjs notes

# Pack the release archive
[group('Release')]
pack:
    @node tools/note.mjs pack
EOF

cat > web/justfile <<'EOF'
# Start the page with live reload
dev:
    @node ../tools/note.mjs web-dev

# Build the page
build:
    @node ../tools/note.mjs web-build

# Build the page and serve the result
preview:
    @node ../tools/note.mjs web-preview

# Turn the icons into one sprite
icons:
    @node ../tools/note.mjs web-icons

# Shrink the pictures
pictures quality="80":
    @node ../tools/note.mjs web-pictures {{quality}}

# Check colors and labels for screen readers
access:
    @node ../tools/note.mjs web-access

# Compare the page with the stored screenshots
screens:
    @node ../tools/note.mjs web-screens

# Store new screenshots
screens-accept:
    @node ../tools/note.mjs web-screens-accept

# Collect the texts for translation
texts:
    @node ../tools/note.mjs web-texts

# List the texts that a language lacks
texts-missing language:
    @node ../tools/note.mjs web-texts-missing {{language}}
EOF

cat > data/justfile <<'EOF'
# Create the database
create:
    @node ../tools/note.mjs data-create

# Bring the database to the newest schema
migrate:
    @node ../tools/note.mjs data-migrate

# Undo the last schema change
undo:
    @node ../tools/note.mjs data-undo

# Fill the database with example parcels
seed count="100":
    @node ../tools/note.mjs data-seed {{count}}

# Save the database
backup:
    @node ../tools/note.mjs data-backup

# Load a saved database
restore file:
    @node ../tools/note.mjs data-restore {{file}}

# Weigh the files of assets/ against the limit, into out/size-report.txt
weigh:
    @node ../tools/weigh.mjs

# Look for parcels without a label
orphans:
    @node ../tools/note.mjs data-orphans

# Export the parcels of one month
export month:
    @node ../tools/note.mjs data-export {{month}}

# Import parcels from a table
import file:
    @node ../tools/note.mjs data-import {{file}}

# Show the slowest queries
slow:
    @node ../tools/note.mjs data-slow
EOF

cat > package.json <<'EOF'
{
  "name": "parcel-desk",
  "version": "1.4.2",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "node src/server.mjs",
    "lint": "node tools/note.mjs lint",
    "format": "node tools/note.mjs format",
    "types": "node tools/note.mjs types"
  }
}
EOF

cat > tools/note.mjs <<'EOF'
// Stands in for the tools that this small repository does not ship.
console.log(`${process.argv.slice(2).join(" ")}: done`);
EOF

cat > tools/out.mjs <<'EOF'
import { mkdirSync, writeFileSync } from "node:fs";

/** Writes a report into out/ and prints it. */
export function report(name, lines) {
  const folder = new URL("../out/", import.meta.url);
  mkdirSync(folder, { recursive: true });
  writeFileSync(new URL(name, folder), `${lines.join("\n")}\n`);
  console.log(lines.join("\n"));
}
EOF

cat > tools/check.mjs <<'EOF'
import { existsSync } from "node:fs";
import { report } from "./out.mjs";

const wanted = ["src/server.mjs", "docs/handbook.md", "package.json"];
const passed = wanted.filter((file) => existsSync(new URL(`../${file}`, import.meta.url)));
report("checks.txt", ["parcel-desk checks / r3", `passed=${passed.length} of=${wanted.length}`]);
process.exit(passed.length === wanted.length ? 0 : 1);
EOF

cat > tools/weigh.mjs <<'EOF'
import { readdirSync, statSync } from "node:fs";
import { report } from "./out.mjs";

const folder = new URL("../assets/", import.meta.url);
const limit = 4096;
const files = readdirSync(folder).sort();
const sizes = files.map((name) => statSync(new URL(name, folder)).size);
const total = sizes.reduce((sum, size) => sum + size, 0);
report("size-report.txt", [
  "parcel-desk sizes / r4",
  ...files.map((name, i) => `${name}=${sizes[i]}`),
  `total=${total} limit=${limit} verdict=${total > limit ? "OVER" : "WITHIN"}`,
]);
EOF

cat > src/server.mjs <<'EOF'
import { createServer } from "node:http";

const started = performance.now();
const server = createServer((request, response) => response.end("parcel-desk\n"));
server.listen(Number(process.env.PORT ?? 8080), "127.0.0.1", () => {
  console.log(`ready after ${Math.round(performance.now() - started)} ms`);
  if (process.argv.includes("--once")) server.close();
});
EOF

cat > agents/dev/boot-median.sh <<'EOF'
#!/usr/bin/env bash
# Time seven starts of the server and write the median to out/start-time.txt
set -eu
cd "$(dirname "$0")/../.."
mkdir -p out
times="$(for _ in 1 2 3 4 5 6 7; do
  from="$(date +%s%N)"
  PORT=0 node src/server.mjs --once > /dev/null
  echo $((($(date +%s%N) - from) / 1000000))
done | sort -n)"
{
  echo "parcel-desk start / r2"
  echo "starts=7 median_ms=$(echo "$times" | sed -n 4p) slowest_ms=$(echo "$times" | sed -n 7p)"
} | tee out/start-time.txt
EOF

cat > agents/dev/label-gaps.sh <<'EOF'
#!/usr/bin/env bash
# List label numbers that were skipped in a range
set -eu
echo "gaps between ${1:-1} and ${2:-100}: none"
EOF
chmod +x agents/dev/*.sh

cat > docs/handbook.md <<'EOF'
# Handbook

A parcel arrives at the desk. Put the parcel on the scale and read the scale twice.
Print a label, put the label on the parcel, and lay the parcel on the shelf.
The shelf has a number. Write the number of the shelf on the label.
The van comes at four. Load every parcel with a label into the van.
A parcel without a label stays on the shelf.
EOF

printf 'out/\n' > .gitignore
printf '# parcel-desk\n\nA small parcel service. The handbook is in `docs/`.\n' > README.md

commit_fixture() {
  git init -q -b main
  git config user.name "Clerk"
  git config user.email "clerk@example.invalid"
  git config commit.gpgsign false
  git add -A
  git commit -q -m "Open the parcel desk"
}
