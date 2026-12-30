# Development

[Documentation](README.md) · [Explanations](Explanations.md) · [How-to user guides](How-To-User-Guides.md) · [References](References.md) · [Examples](EXAMPLES.md) · [Design](Design.md)

- [Work in the repository](#work-in-the-repository)
  - [Set up development](#set-up-development)
  - [Run checks](#run-checks)
  - [Work with decoded images](#work-with-decoded-images)
  - [Test the image tools](#test-the-image-tools)
  - [Check the packaging](#check-the-packaging)
  - [Check the plugin in Codex](#check-the-plugin-in-codex)
  - [Try a checkout](#try-a-checkout)
  - [Repository layout](#repository-layout)
- [Change a part](#change-a-part)
  - [Add or change a tool](#add-or-change-a-tool)
  - [Report errors and problems](#report-errors-and-problems)
  - [Add a component](#add-a-component)
  - [Change a work term](#change-a-work-term)
  - [Built files](#built-files)
  - [Add a Python dependency](#add-a-python-dependency)
- [Document the project](#document-the-project)
  - [Documentation authoring](#documentation-authoring)
- [Verify and release](#verify-and-release)
  - [Verification](#verification)
  - [Publish a version](#publish-a-version)

Read [Contributing](../CONTRIBUTING.md) for the contribution workflow and the shared
rules. This page covers setup, checks and detailed procedures.

<br>

# Work in the repository

## Set up development

Install [Bun](https://bun.sh) at the version named in `package.json`, then install the
locked packages from the repository root:

```shell
bun install --frozen-lockfile
```

The tests also start Node.js and Git, so install both as the
[requirements](References.md#requirements) say. [`just`](https://just.systems) is needed
for the tests that read a real justfile and for the recipes below.

The Python side needs [uv](https://docs.astral.sh/uv/). The first `just check` (or
`just check-python`) creates `.venv` with Ruff, Pyright and pytest from `uv.lock`.

## Run checks

```shell
bun run build
bun run check
bun test
```

`bun run build` writes the [built files](#built-files). `bun run check` checks the
formatting and the types. `just check` runs `just check-python` and the last two commands together, and `just` lists the
other recipes, such as `just test` for single test files. Markdown is
not formatted automatically.

The tests also read the documentation: links and anchors, the outline of the pages in
`docs/`, the JSON examples, and that no file names the home folder of a real person.

## Work with decoded images

The two functions in `src/pantry_images/` are internal. They take decoded Pillow images.
A caller owns file access, byte and decode limits, orientation, color conversion, output
encoding and the worker process. Resolve those choices before comparing samples. Neither
function reads a path or changes its inputs. The image functions refuse with `ImageRefusal`, whose message the worker passes on, and the worker answers any other exception with its type only.

Run `just check-python` from the repository root. It runs `ruff check`, `ruff format --check`,
`pyright` and `pytest` through `uv run --frozen --extra dev`, with the packages of `uv.lock`.
`pytest -n auto` spreads the tests over all processor cores with pytest-xdist, so no test may rely
on another one or on a shared file. The [justfile](../justfile) names the version of pytest-xdist, because the plugin
ships `uv.lock` and a changed lock makes every installation build its environment again. The plugin needs Python only when it runs an image call, and uv installs the packages for that call, as
[Python environment](Explanations.md#python-environment) describes.

The worker's modules in `src/pantry_images/` are `__main__.py`, which starts it as
`python -m pantry_images`, `_worker.py`, which reads one request and writes one answer, and
`_codec.py`, which decodes the bytes of an image into the 8-bit modes that the functions accept.
The protocol is documented in the docstring of `_worker.py`.

With `src` on the Python import path, this example expects two same-size decoded images
called `before` and `after`, both at least 64 × 32 pixels.

```python
from dataclasses import asdict

from pantry_images.diff import diff
from pantry_images.montage import Panel, montage

box = (0, 0, 64, 32)
sheet = montage([Panel(before, "A"), Panel(after, "B")], box=box)
panels = [asdict(panel) for panel in sheet.panels]
result = diff(before, after, allowed_box=box, threshold=1, heatmap=True)
report = asdict(result.summary)
```

- **Inputs** — Use 8-bit `L`, `RGB` or `RGBA`. A box is an integer tuple of left, top, right
  and bottom edges in pixels. Right and bottom are exclusive. Invalid arguments raise
  `ValueError`. Convert JSON arrays to tuples before calling the functions.
- **Montage** — `sheet.image` is an RGBA image. Each record in `panels` describes the source
  box and the output box of its pixels, excluding the label. Use a shared box or an individual
  `box` on each panel. Choose `row`, `column` or `grid` with `layout`. Set `scale` explicitly
  to resize. By default, the sheet allows 256 panels, 200 characters per single-line
  caption and 32 million output pixels including labels and empty cells. The output box
  and source box give the actual scale on each axis after rounding.
- **Comparison** — Supply the same mode and dimensions. `report` counts exact changes on
  the full grid, including alpha and hidden RGB. A threshold affects only
  `above_threshold_pixels`. For inside and outside counts, pass either an allowed box or
  a same-size `L` mask with 255 for allowed and 0 elsewhere. Both counts are `None` if
  neither is supplied. `result.heatmap` holds each pixel's largest absolute channel
  difference as an `L` image when requested. Otherwise it is `None`. The default limit is
  64 million pixels per input. Mean absolute error, root mean squared error and peak
  signal-to-noise ratio include every channel. Identical images have no changed bounds,
  worst position or finite signal-to-noise ratio. Those fields are `None`.
- **Limits** — Pass `max_pixels` to either function to set a different pixel budget. The
  caller still needs to limit decoded inputs and total memory across a request.

## Test the image tools

`tests/image-environment.test.ts` checks the Python environment. It installs the real environment
only when `PANTRY_TEST_INSTALL=1` is set, and CI sets it. `tests/image-diff.test.ts` runs the real
worker from `.venv`, so `just check-python` must have run once in the checkout before it can pass.

## Check the packaging

Check the packaging after changing anything under `plugin/` or `.claude-plugin/`. After a change
in `plugin/`, `.codex-plugin/` or `.agents/`, also [check the plugin in Codex](#check-the-plugin-in-codex).
Start in the repository root. The two `claude` checks run from an empty folder:

```shell
checkout=$PWD
cd "$(mktemp -d)"
claude plugin validate --strict "$checkout/plugin"
claude plugin validate --strict "$checkout"
cd "$checkout"
uvx check-jsonschema --schemafile https://agent-plugins.org/schemas/1.0.0/plugin.schema.json plugin/plugin.json
uvx check-jsonschema --schemafile https://agent-plugins.org/schemas/1.0.0/mcp.schema.json plugin/mcp.json
```

> [!NOTE]
> Run the two `claude` checks from the system that holds the checkout. Reading a
> WSL checkout from Windows makes the validator report ordinary directories as
> symlinks, which fails `--strict`.

> [!WARNING]
> On Linux, `claude plugin validate` leaves empty files in the folder it was started from,
> such as `.gitmodules`, `.npmrc`, `bunfig.toml`, `package-lock.json`, `yarn.lock` and
> several `.env` files. That is why the checks above start from an empty folder. If you find
> such files in the checkout, do not commit them, and delete the ones that are empty.

## Check the plugin in Codex

```shell
just check-codex
```

This installs the plugin of your checkout in an empty, temporary Codex home, so your own Codex
stays as it is. It needs no login and no internet, calls no model and takes a few seconds. It
checks three things:

- **Codex knows every skill and every tool** of the plugin, and its model sees every skill.
- **Codex gives the model every tool.** The output names those that it hides
  ([why](Design.md#name-the-tools-that-codex-hides-from-a-model)). For this, Codex sends one request to an
  endpoint inside the check.
- **A tool works in the project that Codex has open**, although the call names no `checkout`.

Inside WSL, the command runs twice: with the `codex` on your `PATH`, and with the Codex app on
Windows. The second run also opens a project on a Windows drive that is named through WSL, and
one inside WSL. It needs the Codex app, Node.js and `just` on Windows. Without them, run only
the first part with `node tests/codex-check.ts`.

The check does not show whether a model chooses the right tool, and it calls no tool that
changes something.

> [!NOTE]
> A failure can also come from an update of Codex, because its app server is experimental. The
> output names the version of Codex. [Design](Design.md#check-the-plugin-in-a-real-codex-without-a-model)
> says why the check is not part of `bun test`.

## Try a checkout

Load the plugin of your checkout into one Claude Code session without installing it:

```shell
claude --plugin-dir ./plugin
```

Without Claude Code, `node plugin/server/pantry.mjs session-start` prints the overview and the
repository state, as in [this example](EXAMPLES.md#the-overview-without-claude-code).

## Repository layout

```text
plugin/                      What a harness installs
├── plugin.json              Agent Plugins 1.0 manifest, which Codex does not read
├── .claude-plugin/          Claude Code manifest
├── mcp.json, .mcp.json      Start the server, once per format
├── hooks/hooks.json         Claude Code hooks: the overview and the state, and the hint after a search or a read
├── agents/web-researcher.md Claude Code subagent that answers with checked quotes
├── assets/                  Icons that the manifests name
├── server/pantry.mjs        MCP server `pantry` and hook command, built from src/
├── server/pantry-git.mjs    MCP server `pantry-git` for the Deliver and worktree tools, built too
├── server/pantry-images.mjs MCP server `pantry-images` for the image tools, built too
├── server/pantry-web.mjs    MCP server `pantry-web` for the web tools, built too
├── server/search-hint.mjs   Answers the hook after a search or a read, built too
├── server/inspect-worker.mjs  Parser that `file_inspect` starts for each file, built too
├── server/binary-worker.mjs  Reader that `file_inspect` starts for each binary file, built too
├── server/web.mjs           LTCook's web program, built from src/web/ltcook/
├── THIRD_PARTY_NOTICES.md   Licenses of the packages inside the server, built too
├── LICENSE                  Copy of the repository's license, built too
├── python/                  Image worker and its uv project, built from src/pantry_images/
└── skills/                  Agent Skills, shared by all harnesses
    ├── design/, plan/, goal/  The three methods with their templates
    ├── web-lookup/, web-explore/  Check one source, or compare several
    ├── html-report/         Shows an HTML report in the conversation, for Codex only
    └── glossary/            The work terms, built from docs/Explanations.md
src/
├── images/                  The image tools, their Python environment and the worker start
│   ├── batches.ts           Reads and hashes many images and sends them to the worker in batches
│   ├── compare.ts           The `image_compare_set` tool and its pages
│   ├── compare-report.ts    The text of `image_compare_set`
│   ├── compare-rows.ts      Pairs the images of two folders by their names
│   ├── composite.ts         The `image_composite` tool and its text
│   ├── crops.ts             The `image_crop_set` tool, its manifest and its text
│   ├── detail.ts            The `image_transfer_detail` tool and its text
│   ├── diff.ts              The `image_diff` tool and its text report
│   ├── diff-set.ts          The `image_diff_set` tool: its pairs, its batches and its text
│   ├── edits.ts             What the tools that write images share: output, overwrite, protect, record and the answer
│   ├── environment.ts       Installs the Python packages with uv, once for each lock file
│   ├── files.ts             File checks, limits and notes shared by the image tools
│   ├── folder.ts            Finds the images and companion files of a folder by their names
│   ├── inventory.ts         The `image_inventory` tool
│   ├── inventory-examine.ts  What the worker finds out about each image of `image_inventory`
│   ├── inventory-overview.ts  What the images have in common: counts by folder, formats, sizes, modes
│   ├── inventory-pairs.ts   Pairs images with their companion files by name
│   ├── inventory-report.ts  The text and the CSV rows of `image_inventory`
│   ├── locate.ts            The `image_locate_crop` tool: shares the images out to two workers
│   ├── locate-verdict.ts    Decides whether a place is the origin of a crop, and words it
│   ├── mask.ts              The `image_mask` tool, its write of one or two masks and its text
│   ├── montage.ts           The `image_montage` tool and its text
│   ├── names.ts             Which names a new folder takes, and how a manifest names a file
│   ├── new-folder.ts        Writes a new folder of files completely or not at all
│   ├── page.ts              The page of a montage, one HTML file that flips between its panels
│   ├── replace-set.ts       The `image_replace_set` tool, its manifest and its text
│   ├── selection.ts         The fields that choose many images, and what a call did not look at
│   ├── similarity.ts        The `image_similarity` tool, its ranking and its text
│   ├── warp.ts              The `image_warp` tool and its text
│   └── worker.ts            Starts the Python worker for one call and reads its answer
├── pantry_images/           Internal Python code for decoded images, and the worker
│   ├── __init__.py          Package marker
│   ├── __main__.py          Starts the worker as `python -m pantry_images`
│   ├── _align.py            Fits a crop to a place to a part of a pixel, and measures the match
│   ├── _coarse.py           Finds the likely places of a crop in a reduced image
│   ├── _codec.py            Decodes image bytes into the modes that the functions accept
│   ├── _compare_request.py  Draws the pairs of `compare` as one sheet
│   ├── _composite_request.py  Reads the options of `composite` and answers with its picture
│   ├── _crops_request.py    Cuts the boxes of `crops` out of their images as PNG files
│   ├── _detail_request.py   Reads the options of `transfer_detail` and answers with its picture
│   ├── _diff_set_request.py  Compares each pair of `diff_set`, with the same preparation as `diff`
│   ├── _fit.py              Finds the scale or box that fits the answer limit
│   ├── _identical.py        Finds every place with exactly the pixels of a crop
│   ├── _inventory_request.py  Decodes each image of `inventory` and answers with its facts
│   ├── _locate_request.py   Looks for the crop of `locate` in each image, and draws the found places
│   ├── _mask_request.py     Reads the options of `mask` and draws the gray and the black-and-white mask
│   ├── _pixels.py           Validates image modes and pixel boxes
│   ├── _placement.py        A crop, a place for it in an image, and a match, with their geometry
│   ├── _protocol.py         Parses the options that the operations share, and builds their answers
│   ├── _regions.py          Builds the weights of boxes, polygons, masks and protected pixels, and blends
│   ├── _similarity_request.py  Measures how far the images of `similarity` are from a reference
│   ├── _warp_request.py     Reads the options of `warp` and answers with its picture
│   ├── _worker.py           Reads one request and writes one answer, the protocol
│   ├── composite.py         Places a patch into a box of a base image
│   ├── locate.py            Searches one image for a crop, from likely places to exact ones
│   ├── detail.py            Moves fine detail from a source image into a region of a base image
│   ├── montage.py           Arranges labeled crops and returns their coordinates
│   ├── warp.py              Bends an image around moved points
│   └── diff.py              Measures changes and optionally renders a heatmap
├── tools/
│   ├── tool.ts              Harness-neutral shape of a tool
│   ├── outcome.ts           How a call that changes something ends, and its failures
│   ├── words.ts             Words that several tools write in the same way
│   ├── ran.ts               Reads which commands a line of shell runs, and in which folder
│   └── once.ts              What the hooks share that add one line once in a session
├── place/
│   ├── run.ts               Runs programs here or inside WSL, with the user's PATH
│   ├── paths.ts             Compares folders by the rules of their system
│   ├── root.ts              Finds the root of the checkout around a folder
│   └── wsl-helper.ts        The program that stays inside WSL, and how Windows talks to it
├── git/
│   ├── read.ts              Asks Git without starting a program that its settings name
│   ├── checkout.ts          One checkout: local facts and commands
│   ├── commit.ts            Makes and signs a commit, and says when it goes without a signature
│   ├── reason.ts            Why a Git command failed, in words for the agent
│   ├── turns.ts             Runs changes one after another, and ends one with a result
│   ├── remote.ts            The way to the remote, and why it does not answer
│   └── github.ts            Pull requests through the GitHub CLI
├── deliver/
│   ├── seam.ts              Contract for the Deliver tools
│   ├── engine.ts            The six actions with their inputs, each carried out by a file below
│   ├── status.ts            Shows the branch and its pull request, with checks and comments
│   ├── commit.ts            Commits only the named files
│   ├── push.ts              Pushes the branch, and confirms that it arrived
│   ├── pull-request.ts      Opens or updates a pull request, and comments on it
│   ├── merge.ts             Merges the verified commit, through GitHub or here
│   ├── clean-up.ts          Removes the merged branch
│   ├── shared.ts            What several of these files need
│   └── comments.ts          Reads comments and reviews, and finds the pantry's own
├── worktree/
│   ├── tools.ts             The `git_worktree_create` and `git_worktree_remove` tools
│   ├── create.ts            Creates a branch in its own worktree
│   ├── remove.ts            Removes a worktree, unless work would be lost
│   ├── folders.ts           Where worktrees lie, and their folders without links
│   └── hook.ts              The command for Claude Code's two worktree hooks
├── repository/
│   ├── state.ts             Writes the repository state for the session-start hook
│   └── agents.ts            Finds the busy Claude Code sessions of this computer
├── overview/
│   ├── overview.ts          Reads all parts, and writes them within a number of characters
│   ├── system.ts            The operating system, and whether it is WSL
│   ├── programs.ts          Which common programs are installed
│   ├── variables.ts         The names in `.envrc` and `.env` files, and never a value
│   ├── docs.ts              The documents with their headings
│   └── tool.ts              The `repo_env_overview` tool
├── dev-routines/
│   ├── list.ts              Reads the recipes and package scripts, and writes the list
│   └── scripts.ts           Finds scripts in folders, and the commands of a Python project
├── files/
│   ├── tool.ts              The `file_inspect` tool: its description, and which reader answers
│   ├── input.ts             Its inputs, which of them go together, and how much room an answer gets
│   ├── parts.ts             Reads what an entry of `file` names, such as `src/order.ts:save`
│   ├── queue.ts             Lets a few calls and small files read at once, and one large file at a time
│   ├── explorer.ts          Reads one file or folder with the reader that it needs
│   ├── text-files.ts        Text, code and data, through the parser or without it
│   ├── binary-files.ts      Binary files, and what they became for the next question
│   ├── several-files.ts     Several files in one answer, and the answer to a question
│   ├── git-view.ts          What changed in Git, beside other files
│   ├── code.ts              Its answers about one source file or document
│   ├── folder.ts            Its answers about a folder
│   ├── pattern.ts           Reads a pattern in the way that `grep` writes it
│   ├── search.ts            Its search and its answers to a question
│   ├── source.ts            A file as the tool reads it, from the disk, a commit or an archive
│   ├── revision.ts          Finds what a name means to Git, and reads files of a commit
│   ├── changes.ts           Writes what changed between two states, from the parts below
│   ├── changed-files.ts     What Git says about each changed file, and its changed lines
│   ├── changed-file.ts      The lines of one file with the function around them, and its room
│   ├── change-lists.ts      The list of files, and what is not shown and why
│   ├── commits.ts           The commits with their texts
│   ├── hint.ts              The line after a shell command over files
│   ├── program.ts           Starts the two programs that read files, with their limits
│   ├── binary/              Readers for binary files, one for each format, and their entry point `worker.ts`
│   └── inspect/             LTCook's explorer: parsers, paths, queries and the parser's entry point
├── code/
│   ├── sources.ts           Reads the source files of a folder, and keeps the parsed ones while unchanged
│   ├── keywords.ts          Ranks by shared words
│   ├── pieces.ts            Splits files into functions and sections, to rank them
│   ├── names.ts             Tells names of code from ordinary words
│   ├── code.ts              What a source file declares, uses and imports, and its language
│   ├── script.ts            Reads JavaScript and TypeScript with Babel's parser
│   ├── python.ts            Reads Python with Lezer's parser
│   ├── lines.ts             Reads other languages by their lines
│   └── outline.ts           Writes the list of a file or folder, and single functions
├── code-trace/
│   ├── tool.ts              The `code_trace` tool
│   ├── trace.ts             Answers one call from the parts below
│   ├── filter.ts            Chooses places by paths and lines
│   ├── places.ts            Sorts the places of a name, and finds callers
│   ├── resolve.ts           Follows an import or a variable to what it means
│   ├── packages.ts          Finds packages of the same repository, and the aliases of paths
│   ├── spelling.ts          The other spellings of a name, and the longer names with it
│   ├── kinds.ts             Tells a symbol from prose, a path and a link
│   ├── test-routes.ts       Finds the tests that reach a name through its callers
│   ├── answer.ts            Writes the answer about a name within a number of characters
│   ├── definitions.ts       Its declarations and their code
│   ├── place-lists.ts       Its callers and uses, by file, in full or in short
│   ├── test-lists.ts        The tests that reach it only through its callers
│   ├── text-lists.ts        Its places outside of code
│   ├── spelling-lists.ts    Its other spellings, and the longer names
│   ├── steps.ts             Callers of callers, or calls of calls
│   ├── way.ts               The calls that lead from one name to another
│   ├── file-answer.ts       Writes the answer about a file: what imports it, and what it imports
│   ├── choice.ts            Writes the short choice for a question without a name
│   ├── whole.ts             Writes the whole code of chosen names, and what is around them
│   ├── hint.ts              Writes the hint after a search
│   ├── similar.ts           Joins both rankings for a question
│   └── colgrep.ts           Ranks by meaning, with ColGREP
├── web/
│   ├── ltcook/              LTCook's web tools, copied: the program, its client and the search
│   ├── public-code/         Search on grep.app and files from GitHub, copied too
│   ├── reader.ts            Asks the program for sources and pages, and explains what failed
│   ├── container.ts         Starts a service in a container, and finds podman or Docker
│   ├── searxng.ts           The SearXNG container, or your own address
│   ├── lightpanda.ts        Reads one page in Lightpanda, in a container of its own
│   ├── browser.ts           Gives the program Lightpanda, or your own Crawl4AI
│   ├── pages.ts             Stores answers to read on, and finds text in them
│   ├── verify.ts            Finds a quote in a stored page, word for word
│   └── tools.ts             `web_search`, `web_fetch`, `web_content` and `web_verify`
└── mcp/
    ├── main.ts              Starts the `pantry` server, or answers a hook
    ├── git.ts               Starts the `pantry-git` server
    ├── images.ts            Starts the `pantry-images` server
    ├── web.ts               Starts the `pantry-web` server
    ├── serve.ts             How each server starts on standard input and output
    ├── search-hint.ts       The small program that answers the hook after a search or a read
    ├── hooks.ts             What both share: the hint, the input of a hook, its time limits and the log
    ├── server.ts            Offers tools over MCP
    └── instructions.ts      Tells a model when to use the tools, one part for each server
.github/                     The checks that GitHub runs, and the form for new issues
build.ts                     Writes the built files of plugin/
pyproject.toml               Python project of the image worker: its dependencies and checks
uv.lock                      Locked Python packages, which the environment installs
.python-version              Python version that uv uses for the project
patches/                     Changes to packages, which `bun install` applies
tests/                       Tests of the source, the packaged server and the documentation, and
                             the check of the plugin in Codex
evals/                       Cases that compare Claude Code with and without the plugin, and a
                             count of the tools that agents choose
docs/                        Documentation for people and for agents in this repository
.claude-plugin/              Lists the plugin as a marketplace for Claude Code
.agents/plugins/             Lists the repository root as a plugin for Codex
.codex-plugin/               Codex manifest, which points at the files in plugin/
BACKLOG.md                   Orders the planned work
package.json                 Its `pi` entry points Pi at plugin/skills
```

<br>

# Change a part

## Add or change a tool

A model chooses a tool by its name and description. A tool that only says what it
does stays unused next to the built-in route the model already knows.

- **Name a tool `<area>_<action>`**, as in `git_deliver_status` and `file_inspect`.
  One job per tool. No acronyms and no `ltcook_` prefix. A tool that works on Git starts
  with `git_`, and its area follows
  ([why](Design.md#start-the-names-of-git-tools-with-git_)).
- **Say "dev routine"** for a `just` recipe, a package script or another script that a repository keeps for a recurring job. Always use both words,
  and never call it a workflow: that word already names how agents work, Claude
  Code's Workflow scripts and GitHub Actions.
- **Write a description in three parts:** what the tool returns, when it beats the
  built-in route, and when to use something else.
- **Keep the server instructions short.** `src/mcp/instructions.ts` says when to use
  each tool family. A harness puts that text into every session.
- **Return text as text.** A list or a report reaches the model as it is. An object
  reaches it as JSON.
- **Keep a hook thin.** A file under `plugin/hooks/` only starts a command of the
  packaged server, so that other harnesses can call the same command.

Update [Tools and their inputs](References.md#tools-and-their-inputs) and
[Limits](References.md#limits) in the same change.

## Report errors and problems

An agent acts on what a message says, and a person looks for a problem in the log. These rules keep both useful:

- **Say the cause, then the next step:** "Git was not found. Install it in WSL." Name a cause only when the code tested it.
- **Word a time limit as "Git did not finish within 30 seconds"**, with the number that the call really had. `inItsTime` in
  `src/place/run.ts` does it. For a server that sent nothing, write "did not answer".
- **Write the name of an input in backticks,** alone or with its value, as in "Leave out `names` and `mode: select`". `given` in
  `src/files/input.ts` does it. An example to copy stands in backticks too.
- **Throw a `Refusal`** from `src/tools/tool.ts` when the tool cannot do what it was asked. The server then sets `isError`. Return
  text when nothing was found, or when only one of several files could not be read. A Deliver or worktree tool returns its `status`.
- **Show an expected failure with `expectedFailure`** from `src/git/turns.ts`. A `Stop` or a `DeliverFailure` carries a message for
  agents, and any other error gives nothing.
- **Let an unexpected error through.** The agent gets a general message, because the error can contain credentials. The log names
  the tool and the error, and leaves out cancelled calls.
- **Never fail a hook that only informs,** as `session-start` and `search-hint` do. It ends with 0, and a problem goes to standard
  error. `claude --debug` shows it. `worktree-hook` does the work itself, so it ends with 1 when that fails.

[The Design](Design.md#mark-a-call-that-did-not-do-its-work-as-an-error) has the reasons.

## Add a component

1. When the component existed before, for example in LTCook, read its code and tests, and
   [list what the new version keeps, changes and loses](Design.md#list-every-lost-feature-before-a-port).
   The owner approves each loss before you build.
1. Compare it with plain Claude Code in the [evals](../evals/README.md), and record the
   result in [evals/RESULTS.md](../evals/RESULTS.md).
2. Keep it when it scores at least 0.15 higher, or when the scores are within 0.15 and it
   costs at least 10 % less. Do not keep it when the control case gets worse by 0.15 or
   more. The [eval README](../evals/README.md#judge-a-component) has the full rule. It
   never removes a component that is already in the pantry: the owner decides that.
3. Record the decision, its evidence and its limits in the [Design](Design.md), also when
   the component is left out.
4. Update the [component tables](References.md#components) and
   [Component names](README.md#component-names).

## Change a work term

1. Edit the section [Domain terminology](Explanations.md#domain-terminology) in
   `docs/Explanations.md`. Link nothing relative inside it.
2. Run `bun run build`. It writes `plugin/skills/glossary/SKILL.md` from that section.
3. Follow the rest of the
   [sync policy](README.md#keep-the-glossary-and-its-skill-in-sync): Design, changelog and
   version.
4. Search the skills for sentences that rely on the old meaning, for example with
   `git grep -n Pass -- plugin/skills`.

## Built files

`bun run build` writes the programs in `plugin/server/`, `plugin/skills/glossary/SKILL.md`,
`plugin/THIRD_PARTY_NOTICES.md` and `plugin/LICENSE`. Commit them with the source change,
because installing the plugin does not build anything. A test compares them with a fresh
build. Edit their [sources](Explanations.md#the-plugin), never the files themselves.

The server contains `package.json`, so a change to that file changes the server too. The
build stops for a package without a license text. Look the license up and decide.

`bun run build` also copies `src/pantry_images/*.py`, `pyproject.toml` and `uv.lock` to
`plugin/python/`, so the worker and its environment ship with the plugin. Commit those copies
with the source change, as for the server.

## Add a Python dependency

A change of the Python dependencies starts with `uv lock` in the repository root, which updates
`uv.lock`. Then run `bun run build` and `just check-python`, and commit `uv.lock`, the copy in
`plugin/python/` and the source together. The environment of an installed plugin is named by the
hash of `uv.lock`, so a changed lock file gives users a new environment on their next image call.

<br>

# Document the project

## Documentation authoring

1. Select the owning page using [Choose a document](README.md#choose-a-document), then
   inspect the relevant source and existing text.
2. Follow the [documentation rules](README.md#documentation-rules) and the
   [component names](README.md#component-names). Edit behavior, prose, and affected
   incoming and outgoing links together.
3. Run changed examples in a scratch folder and compare the results with the documented
   ones.
4. Run `bun test`. It finds missing targets and a broken outline, not unclear explanations
   or misleading claims.

When you move a section, update the links in other repositories too where you can. The
issues of this repository link to sections of the [Design](Design.md).

<br>

# Verify and release

## Verification

| Change | Checks |
| --- | --- |
| Source under `src/` | [Run checks](#run-checks). Add a test for the changed behavior. |
| A part that `exports` in `package.json` names | The same. Other programs depend on it, so a failure in `tests/library.test.ts` means that they break too. |
| Skills, manifests or hooks | [Run checks](#run-checks) and [check the packaging](#check-the-packaging) |
| Skills, manifests, `src/mcp/` or `src/place/` | Also [check the plugin in Codex](#check-the-plugin-in-codex) |
| Documentation | `bun test`, and the changed examples |
| A tool's description, a method or the server instructions | An [eval](../evals/README.md) when a case covers it. It uses your Claude plan. Otherwise say that the effect is not measured. Later, `just tool-choice --since <date>` [counts](../evals/README.md#count-what-agents-choose) whether agents choose the tool. |

Run the checks locally before a merge. GitHub
[runs them again](../.github/workflows/ci.yml) for each pull request and each merge to `main`, on
Linux and macOS. That result is advice, as `RELEASE_REQUIRE_CI` in the [justfile](../justfile)
says. It does not cover the packaging or the plugin in Codex. On Windows, only the
[check in Codex](#check-the-plugin-in-codex) runs by itself. Try other behavior there by hand,
such as a Deliver tool on a repository in WSL. The tests first passed on macOS on
2026-12-16, on GitHub, without those of the helper inside WSL, which need Linux. A session with
the plugin on macOS is not recorded. A test may take 30 seconds on GitHub and 5 seconds on your
computer, unless it names its own limit.

## Publish a version

A merge to `main` publishes the plugin: every marketplace command reads `main`.

1. Raise the version in `package.json`, `plugin/plugin.json`,
   `plugin/.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`, whenever something
   under `plugin/` or in a manifest changes. Claude Code keeps an installed copy while the
   version is the same.
2. Run `bun audit`. It needs the network, so `just check` leaves it out. For an advisory whose package
   has no fixed version yet, an entry under `overrides` in `package.json` can pin a patched library.
3. Run `bun run build`, because the server contains the version.
4. Give the version its own section in the [changelog](../CHANGELOG.md), below `[Unreleased]` and
   with the date of the merge. Move the entries from `[Unreleased]` into it, and leave the six
   empty categories in `[Unreleased]`.
5. After the merge, [update](How-To-User-Guides.md#update-it) one installation and check
   its version.
