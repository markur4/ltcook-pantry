# Changelog

Notable changes to LTCook Pantry, with the newest version first. The
[changelog rules](CONTRIBUTING.md#changelog-and-version) say what belongs here.

## [Unreleased]

### ✨ Added

### 🛠️ Changed

### 🗑️ Deprecated

### 🔥 Removed

### 🐛 Fixed

### 🔒 Security

## [0.63.0] - 2026-12-30

### ✨ Added

- [`image_replace_set`](docs/References.md#image_replace_set-in-detail) makes the next revision of an approved set of files: a new
  folder in which only the listed files are replaced and all others are copied byte for byte, with a manifest. It checks the
  SHA-256 of every file, reads each copy back, and writes the whole set or nothing. A
  [guide](docs/How-To-User-Guides.md#make-a-new-revision-of-an-approved-set) shows how to keep the list of checksums
  ([#194](https://github.com/markur4/ltcook-pantry/issues/194)).

## [0.62.1] - 2026-12-30

### 🐛 Fixed

- Codex gives every model all 29 tools. Before, a model without tool search missed nine, among them `image_warp` and all web tools.
  Codex now reads [a manifest of its own](docs/Design.md#give-codex-a-manifest-of-its-own), and other programs keep the open one. To
  get it, [update the pantry in Codex](docs/How-To-User-Guides.md#install-it-in-codex)
  ([#196](https://github.com/markur4/ltcook-pantry/issues/196)).

## [0.62.0] - 2026-12-30

### ✨ Added

- [`image_montage`](docs/References.md#image_montage-in-detail) takes `output`, the path of a new PNG file for the picture of its
  answer. The file gets the same bytes and never replaces another one. A picture for a person without access to the repository no
  longer needs a script ([#198](https://github.com/markur4/ltcook-pantry/issues/198)).

### 🛠️ Changed

- `image_montage` is no longer marked as read-only, because it can write that file. It says that it only adds files. Claude Code
  therefore runs its calls one after the other, and Codex now also asks for each of them in the approval mode `writes`.

### 🐛 Fixed

- On Windows, the image tools that write a file refuse an output such as `a.png:b.png`. Windows takes it for a second stream of
  data inside `a.png`, so the call wrote into a file that exists.

## [0.61.0] - 2026-12-30

### ✨ Added

- [`image_mask`](docs/References.md#image_mask-in-detail) writes a reusable edit mask from boxes and polygons: a gray PNG with the
  weights of a soft edit and, on request, a black-and-white PNG of exactly the pixels that may change. The first fits
  `image_composite`, the second the check with `image_diff`. A
  [guide](docs/How-To-User-Guides.md#edit-one-area-and-check-it-with-the-same-mask) shows all three steps
  ([#193](https://github.com/markur4/ltcook-pantry/issues/193)).

### 🐛 Fixed

- An editing tool whose output lies below a regular file says that the output could not be written. It said that the output
  exists. The refusal of an output that is no `.png` speaks of the file and no longer of the editing tools.

## [0.60.0] - 2026-12-30

### ✨ Added

- [`image_diff_set`](docs/References.md#image_diff_set-in-detail) checks up to 500 before/after pairs of images in one call, each
  with its own box or mask in which changes are allowed. It names every pair that changed elsewhere, with the number and the
  bounds of these pixels, and every pair that it could not check, with the reason. The pairs can come from a JSON file that
  maps each name to its region, and `from` goes on after a call that reached a limit. It also counts the images of the folders
  that no pair names ([#192](https://github.com/markur4/ltcook-pantry/issues/192)).

### 🛠️ Changed

- The instructions of the image tools say the same in fewer words, so that the new tool fits into them.

## [0.59.0] - 2026-12-28

### ✨ Added

- [`image_locate_crop`](docs/References.md#image_locate_crop-in-detail) finds out which image a crop was taken from, and where it
  lies in it. The crop may be resized, saved again, turned by a few degrees or partly transparent. The answer says whether one
  place fits, several fit equally well or none does, and gives the box, scale, angle and corners of each place
  ([#189](https://github.com/markur4/ltcook-pantry/issues/189)).

## [0.58.0] - 2026-12-27

### ✨ Added

- [`image_similarity`](docs/References.md#image_similarity-in-detail) finds the other versions of one picture among up to 2,000
  images: resized, saved again, stored turned and, on request, mirrored ones. It ranks them, says where the largest difference
  lies, shows the closest ones in one picture, and names identical files apart ([#183](https://github.com/markur4/ltcook-pantry/issues/183)).

### 🐛 Fixed

- `image_inventory` writes a line break in the name of a file or folder as `\u000a` where it lists names, so that such a name
  cannot look like a line of the answer.

## [0.57.0] - 2026-12-27

### ✨ Added

- [`image_compare_set`](docs/References.md#image_compare_set-in-detail) shows two versions of a set of images side by side,
  one page of pairs per call. It pairs the images of two folders by their names, keeps an empty place where one is missing, and
  names the images that only one folder has
  ([#182](https://github.com/markur4/ltcook-pantry/issues/182)).

## [0.56.0] - 2026-12-27

### ✨ Added

- [`image_crop_set`](docs/References.md#image_crop_set-in-detail) saves regions of images as PNG files into a new folder.
  Each has exactly the pixels of its box in the upright image and no metadata, and `manifest.json` gives the box
  and the SHA-256 of each source and crop. A box that leaves its image is refused, and a set is
  written completely or not at all
  ([#181](https://github.com/markur4/ltcook-pantry/issues/181)).

## [0.55.0] - 2026-12-27

### ✨ Added

- [`image_inventory`](docs/References.md#image_inventory-in-detail) checks a folder of images in one call. It decodes
  every image and names the damaged ones, also those that a viewer still opens. It finds copies by their bytes and by
  their pixels, wrong suffixes, unusual sizes, and images and companion files, such as `.txt` descriptions, that do not
  match up. It changes no file
  ([#180](https://github.com/markur4/ltcook-pantry/issues/180)).

## [0.54.1] - 2026-12-27

### 🐛 Fixed

- On Windows, a session in a folder such as `C:\kitchen` can name files and checkouts in WSL as Linux does, such as
  `/home/cook/menu`. They belong to the default distribution, as nothing else says which one is meant. `/mnt/d/menu`
  is read as `D:\menu`. Before, all tools answered that the folder does not exist, and only a path below
  `\\wsl.localhost` worked.
- The message about a missing folder in WSL names the distribution in which the pantry looked.

## [0.54.0] - 2026-12-27

### ✨ Added

- In Codex, the [HTML report skill](docs/How-To-User-Guides.md#read-an-html-report-on-your-phone) shows an interactive
  preview alongside the file link. You can filter the report in the ChatGPT app on an iPhone even when the file viewer
  shows source code. Without Visualize, Codex includes a summary and key rows
  ([#173](https://github.com/markur4/ltcook-pantry/issues/173)).

### 🛠️ Changed

- `just check-codex` also checks that the model sees every skill. Codex can list a skill and still hide it from the model.

## [0.53.0] - 2026-12-26

### ✨ Added

- The list that `file_inspect` gives of a folder names the public fields of each class, and says that its methods include
  getters, setters, `static` ones and properties that hold a function, or that there are none of those
  ([#86](https://github.com/markur4/ltcook-pantry/issues/86)).
- In that list, `(inferred)` stands where TypeScript code names no return type.

## [0.52.0] - 2026-12-26

### ✨ Added

- The list that `file_inspect` gives of a folder ends with a check: how many lines that begin with `export` it covers, and
  which it does not. The count comes from the text, not from the parser that made the list. Files that no parser could read
  are named and not counted
  ([#86](https://github.com/markur4/ltcook-pantry/issues/86)).

### 🛠️ Changed

- That list shows the signatures of exported functions and of public methods, and says "exported" where something is. It is
  about 43 % longer. A list that gets too long gives up signatures first and names the call that shows those of one file.
- A question to a folder names the call that lists everything the folder declares.
- Signatures of JavaScript, TypeScript and Python are cut at 400 characters in place of 200. They leave out comments, and
  the list of a folder counts the overloads of a function.

### 🐛 Fixed

- The list of a folder lacked an import that a file exports again with `export { name }`, called the second name of
  `export let a, b` not exported, lacked `export const a = await import('b')` and the methods of `declare class`, and called
  protected methods private. It said that it marks what is not exported, also for CommonJS files, where it cannot know.
- A folder with several signatures of `export default function (…)` without a name gave an error in place of a list.

## [0.51.3] - 2026-12-26

### 🔒 Security

- The web tools read pages with `linkedom` 0.18.15 and `htmlparser2` 12.0.0. The versions before brought packages with
  9 published advisories, 2 of them high ([#174](https://github.com/markur4/ltcook-pantry/issues/174)).

## [0.51.2] - 2026-12-25

### 🛠️ Changed

- `image_transfer_detail` notes when the new texture ends at a hard edge inside the image, which can show as a border,
  and names `feather`, which fades it out. The default stays a hard edge.

### 🐛 Fixed

- The captions of `image_montage` stand on one line. Before, a label without tall letters, such as `source`, sat 3
  pixels higher than `base` beside it. A sheet with captions can be a few pixels taller than before.

## [0.51.1] - 2026-12-25

### 🐛 Fixed

- On Windows, `git_deliver_commit` with `unsigned: true` works right after a commit whose signer did not answer. Before, the
  ended commit left `index.lock` and `next-index-<process ID>.lock` in the Git folder, and every later commit failed until a person
  deleted them ([#169](https://github.com/markur4/ltcook-pantry/issues/169)). A waiting hook and a cancelled call left them too.
  A lock that another Git holds stays.

## [0.51.0] - 2026-12-25

### ✨ Added

- Three image tools change pixels and write the result to a new PNG, and each answers with how many pixels changed, within which bounds, and how many changed outside the region. [`image_composite`](docs/References.md#image_composite-in-detail) places a patch into a box of an image, [`image_warp`](docs/References.md#image_warp-in-detail) moves points of an image and bends the pixels around them, and [`image_transfer_detail`](docs/References.md#image_transfer_detail-in-detail) moves fine texture from one image into a region of another. They share the rules of [editing](docs/References.md#shared-rules-of-the-editing-tools): an existing file needs `overwrite`, an input is never written, and `record` writes the arguments and checksums beside the output.
  With Haiku 5.5 they were as exact as plain Claude Code at 32 to 55 % less cost ([results](evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25)).
- Four eval cases, `image-composite`, `image-composite-turned`, `image-warp` and `image-transfer-detail`, give each
  editing tool a job that plain Claude Code can also do.

### 🛠️ Changed

- The image worker needs SciPy. uv installs it with the other Python packages on the first call of an image tool.
- The instructions of `pantry-images` name the three editing tools in one line, with the kinds of image that
  `image_composite` places.

## [0.50.0] - 2026-12-24

### 🛠️ Changed

- **Breaking:** 💥 The plugin starts four MCP servers in place of one. `pantry` keeps `repo_env_overview`, `file_inspect` and
  `code_trace`. `pantry-git` offers the Deliver and worktree tools, `pantry-images` the image tools and `pantry-web` the web tools.
  The tool names stay, but Claude Code's full names of the Git, image and web tools change, for example from
  `mcp__plugin_pantry_pantry__git_deliver_merge` to `mcp__plugin_pantry_pantry-git__git_deliver_merge`. Update allow rules, deny
  lists and agent tool lists that name them. In Codex, call these tools on their new server.
- Each server is a program of its own and runs as its own process. Together they use about 215 MB more memory per session than
  the one server before.

### 🐛 Fixed

- Claude Code receives the server instructions in full. Inside WSL, with uv and the web tools, they had 5,219 characters, and
  Claude Code keeps 4,096. It cut the end of the `image_montage` line and the line about the web tools
  ([#162](https://github.com/markur4/ltcook-pantry/issues/162)). Each server now sends only the lines of its own tools, unchanged.

## [0.49.2] - 2026-12-21

### 🛠️ Changed

- The hint after a search takes 0.1 to 0.25 seconds in place of about 0.5 when a search names two things. From Windows for a checkout in
  WSL, it takes 0.2 to 0.35 in place of 0.8. After other commands it is 5 to 15 milliseconds faster.
- `file_inspect` reads up to four files of a call at the same time. Twelve small JSON files take 0.3 seconds in place of 1.1.

### 🐛 Fixed

- `file_inspect` answers at once about a workbook, document or picture that it has read before. Before, the answer waited until the
  large files of other calls were read. SQL, a single sheet and an archive still wait.

## [0.49.1] - 2026-12-21

### 🛠️ Changed

- The code of Deliver, `code_trace`, the worktree tools and the view of what changed in Git is split into files by feature, and rules
  that existed several times have one source. No answer changes. The names in `exports` of `package.json` stay. A program that
  imports internal files has to change its imports, for example `gitReason` now comes from `src/git/reason.js`.

## [0.49.0] - 2026-12-21

### ✨ Added

- [`image_montage`](docs/References.md#image_montage-in-detail) also writes a page for two or more panels: one HTML file that shows one
  panel at a time and steps to the next with a click or a tap, so that a person can flip between before and after on a desktop or a
  phone. `page: false` leaves it out.

### 🐛 Fixed

- `image_montage` names the largest scale that fits also for a scale so large that the sheet exceeds the pixel budget, and its refusal
  sentences end with a period.

## [0.48.0] - 2026-12-21

### 🛠️ Changed

- In Claude Code, the hint about `file_inspect` also follows `cat`, `head` and `sed` that run directly in a shell. Before, it followed
  them only through `wsl`.
- `repo_env_overview` says exactly what its `state` changes: the remote-tracking branches that it compares, and no file of the
  checkout.

### 🐛 Fixed

- The state of the repository no longer fetches submodules. Git did so when a new commit of a compared branch changed one.

## [0.47.3] - 2026-12-21

### ✨ Added

- `file_inspect` reads a text file in UTF-16 that begins with its mark, as PowerShell and older Windows programs write it. A search
  through a folder or an archive still leaves such files out, and so does a file of a commit.
- `file_inspect` with `changes` lists the files of a repository that has no commit yet.

### 🛠️ Changed

- `git_deliver_status` refuses a `target` branch that exists neither here nor on the remote. Before, it answered `success` without
  a distance.

### 🐛 Fixed

- `limit` works for a search with `match`. The answer says how many lines match in all.
- `git_deliver_status` reads all checks of a commit with more than 100. Before, the others counted as pending, also failed ones.
- `code_trace` leaves encoded texts such as Base64 out of the longer names. For a name that exists nowhere, it no longer names places
  that share only everyday words with it.
- The state of the repository says why it has nothing to show, for example because there is no commit yet.
- `git_worktree_create` says when Git could not note the base of the new branch.

## [0.47.2] - 2026-12-21

### 🛠️ Changed

- Refusals name the next step: which tool opens a local file or a downloaded PDF, how to get a new id for `web_content`, how to read
  a page when the browser is off, how to ask for less when an answer is too large, and how to search an archived file with Grep when
  it is too large to read.
- When a file in a list names its own part, such as `src/order.ts:save`, `file_inspect` says which inputs of the call had no effect
  on it.
- Messages about the same situation have the same form: a time limit names its seconds, and the name of an input stands in
  backticks.

### 🐛 Fixed

- `web_fetch` says in plain words that a server does not exist or that the connection failed.
- A wrong input for a text file without a known language is no longer answered with what code takes.

## [0.47.1] - 2026-12-21

### 🐛 Fixed

- The state of the repository says that the GitHub CLI is missing or needs `gh auth login`. Before, it said only that the open
  pull requests could not be read.
- `file_inspect` and `code_trace` refuse a folder with more than 400 MiB of text and name a smaller choice. Before, the call ended
  with "An unexpected error".
- A `checkout` that does not exist, or that is a file, is named as that in every tool. Before, `file_inspect` said that the file in
  it does not exist.
- Messages name the cause that was found: a missing permission for a file, an input that `web_code_fetch` cannot use, a search on
  grep.app that failed, why Git could not compare with `base`, and `paths` that fit no file.
- An unexpected error in a cleanup step after a merge or in the state of the repository goes to the log. The agent reads that it
  happened, and no longer the raw text of a cleanup step. `worktree-hook` prints such an error without the credentials in it.

## [0.47.0] - 2026-12-21

### ✨ Added

- [`image_montage`](docs/References.md#image_montage-in-detail) shows labeled regions of one or more images as one PNG sheet at
  one scale, in a row, a column or a grid. Its text names each panel's file with its source box and its place on the sheet, so an
  agent can read small details of several images side by side.
- [`image_diff`](docs/References.md#image_diff-in-detail) can add a heatmap of the changes as a PNG, of the whole image or of
  `heatmapBox`. A change of 1 shows as dark gray, so no change stays hidden.
- An answer image has at most 1,568 pixels on its long side. A larger sheet or heatmap is refused with the scale or the box that
  fits.

### 🐛 Fixed

- The image worker starts NumPy with one math thread. On a computer with many cores, NumPy's import reserved about 1 GB of
  address space and could fail under the worker's memory limit on Linux.

### 🔒 Security

- The image worker passes on only its own refusals. Any other error answers with its type alone, so that no message of a library
  can carry a path into an answer.

## [0.46.0] - 2026-12-21

### ✨ Added

- [`image_diff`](docs/References.md#image_diff-in-detail) compares two images pixel for pixel and says how many pixels changed
  inside and outside an allowed box or mask, and where those outside lie. It reads PNG, JPEG, WebP, GIF, BMP and TIFF.
- The image tools appear where [uv](https://docs.astral.sh/uv/) is installed. The first image call installs Pillow and NumPy with
  uv from the plugin's lock file, which takes a few seconds and needs the network once.
- Contributors can [arrange and compare decoded images in Python](docs/Development.md#work-with-decoded-images), and `just check`
  runs Ruff, Pyright and pytest on the Python side.

## [0.45.2] - 2026-12-20

### 🐛 Fixed

- With `code: "whole"`, `limit` also shortens the list of functions around the chosen parts, and counts the rest. Before, it
  shortened only the callers and calls.
- With `code: "whole"`, an exact text joins the other parts through the function that contains it. A call with the text "Open
  pull requests: none" and `printSessionStart` now shows `printSessionStart > repositoryState > pullRequestLines`.

## [0.45.1] - 2026-12-20

### 🐛 Fixed

- The state of the repository says which part could not be read, such as the worktrees when Git does not answer. Before, the part
  was missing without a word.

## [0.45.0] - 2026-12-17

### ✨ Added

- Programs that bring their own tools or host can import `Refusal` from `ltcook-pantry/tools/tool`.

### 🛠️ Changed

- **Breaking:** 💥 A call that did not do what it was asked is marked with MCP's `isError`. That holds for every refusal, and for
  every result of a `git_deliver_*` or `git_worktree_*` tool other than `success`. The texts stay the same, and a call in which
  several names fail gives all reasons in place of the last one. In Claude Code, a hook of your own for these calls has to listen to
  `PostToolUseFailure` in place of `PostToolUse`. A program that calls the overview tool itself gets a `Refusal` in place of a text
  when the folder cannot be read.
- The hint after a search has a small program of its own, so each search waits about 80 milliseconds for it in place of 165.
- The server's log names the tool of an unexpected error and leaves out cancelled calls. A hook that fails says why on standard error,
  which `claude --debug` shows.
- Messages about a time limit name its seconds.
- `code_trace` with `base` says when Git ran out of time or could not list the changed files. Before, it blamed the revision or left files
  out without a word.

### 🔥 Removed

- **Breaking:** 💥 The status `pending` is gone from the results of the Deliver tools. No tool ever returned it. A program that names it
  in its own types has to remove it.

### 🐛 Fixed

- The server reads files in WSL on Windows 10 again. Version 0.44.3 had switched to `\\wsl.localhost`, which Windows 10 does not know.
- `code_trace` works when the user's Git settings turn on `submodule.recurse`. Before, Git refused its search as soon as the checkout
  had a new file, and else searched the submodules too.

## [0.44.3] - 2026-12-17

### 🛠️ Changed

- The code of `file_inspect` is split into files by what they read, and helpers that existed two or three times have one source.
- Windows paths into WSL always begin with `\\wsl.localhost`. Before, the server read files through `\\wsl$`.
- `code_trace` reads a template of a document, such as `AGENTS.md.tmpl`, as a document everywhere.
- Large numbers in the repository state have a separator, as in "1,088 commits".

### 🔒 Security

- `file_inspect` on a folder for secrets, such as `.aws`, no longer lists what the files in it declare. It only counts them.

## [0.44.2] - 2026-12-17

### 🛠️ Changed

- General Git code lives in `src/git/` and no longer in `src/deliver/`. The names in `exports` of `package.json` stay. A program that
  imports internal files such as `src/deliver/checkout.ts` has to change its imports.

### 🐛 Fixed

- A Git lookup that runs out of time is reported as `GIT_NO_ANSWER`. Before, it counted as "not found", and the tools could say that a
  branch is missing or not merged.
- `code_trace` and `file_inspect` read correctly when the user's settings turn on `grep.column`.

### 🔒 Security

- Tools that only read no longer start the program that a repository names in `core.fsmonitor`, or in `gpg.program` together with
  `log.showSignature`.

## [0.44.1] - 2026-12-17

### 🛠️ Changed

- `code_trace` keeps what it found while no file of the checkout has changed, so further questions about the same code are answered
  faster. The answers stay the same.

## [0.44.0] - 2026-12-17

### 🛠️ Changed

- **Breaking:** 💥 A failure of Git or GitHub has its own code in place of `UNEXPECTED_ERROR`: `GIT_FAILED`, `GIT_NO_ANSWER`,
  `GITHUB_UNAVAILABLE`, `GITHUB_NO_ANSWER` or `GITHUB_ANSWER_UNKNOWN`. Programs that compare codes have to add them. `UNEXPECTED_ERROR`
  is left for errors that nobody expected, and now has a message.
- **Breaking:** 💥 When GitHub cannot be asked, `git_deliver_status` answers `pullRequest: null` or `comments: null`, with the reason in
  `pullRequestProblem` or `commentsProblem`. Before, these fields held a code as text. Programs that read that text have to read the new fields.
- Refusals of Deliver say what to do next, and a wrong `head`, `id`, `name` or `base` gets an explanation in place of a pattern.
- `just check` and `just test` give each test 30 s, as the hosted checks do.

### 🐛 Fixed

- Messages no longer name a wrong cause. A damaged index, a time limit, a folder of another user, a remote that is not on GitHub and an unreadable
  `docs/` folder are each called what they are, and Git's own words are passed on without credentials.
- `git_deliver_merge` no longer answers `success` when a cleanup step ran out of time, and no longer calls every failed check of a
  local merge a conflict.
- `git_worktree_remove` no longer advises a fetch when only GitHub could tell whether a branch was merged by a squash.
- The description of `git_deliver_commit` says that it refuses while other files are staged.

## [0.43.0] - 2026-12-17

### 🛠️ Changed

- **Breaking:** 💥 The `goal` skill no longer asks for approval of its Plan. Your request to pursue a Goal is the approval, and it
  also covers later changes of the Design and the Plan. The agent reports them and continues. It still asks before it changes the objective,
  removes a feature, deletes your data, spends money, or publishes something you have not authorized. If you want to see the Plan before
  the work starts, ask for a draft of the Goal ([guide](docs/How-To-User-Guides.md#design-plan-or-pursue-a-goal)).
- In a Goal, only a limit that you name stops the work. Before, the agent had to set a maximum of attempts itself and asked you to extend it.

## [0.42.0] - 2026-12-17

### ✨ Added

- `code_trace` names the tests that reach a function through its callers, each with the calls that lead to it. Tests up to three
  calls away are named, and those further away counted. The answer says that other tests may run the function unseen, for example through a
  command. In a trial, Haiku 5.5 found the tests of a function in 21 % fewer turns, with slightly less accurate lists
  ([results](evals/RESULTS.md#tests-that-run-a-function-2026-12-17)).
- `evals/code-trace/tests.ts` compares the tests that `code_trace` names with those that really ran a Python function.

### 🛠️ Changed

- `code_trace` lists evals and examples in a group of their own in place of among the callers, and names them apart for a file that is
  imported. When a name is declared only in an eval or example, its callers stay where they were.
- When several things share a name, the definition of the code comes before those in evals, examples and tests.
- With `steps`, a function that only tests call says so, in place of "nothing here calls it".
- When several functions share a name, the answer lists the calls of the first one that calls something, and says how many others it leaves out. Before,
  it looked only at the first definition and said nothing about the others.

### 🐛 Fixed

- A Python file outside of a test folder that only ends like a test, such as `oven_test.py`, counts as a test only if it declares one. This
  also holds for the list that `file_inspect` makes of a folder.

## [0.41.0] - 2026-12-17

### ✨ Added

- `file_inspect` reads binary files: Excel, SQLite, PDF, Word (`.docx`), PowerPoint (`.pptx`), images, safetensors, and ZIP, tar and gzip
  archives with the files inside. An overview shows the sheets and columns, the tables, the pages, or the size, checksum and embedded texts of
  an image. `match`, `question` and parts such as `manual.pdf#Page 5` and `menu.whl:menu/oven.py` work on them too
  ([guide](docs/How-To-User-Guides.md#look-into-excel-sqlite-pdf-and-other-binary-files)). In a small trial with five files,
  Haiku 5.5 needed 14 seconds in place of 37 and less than half of the cost ([results](evals/RESULTS.md#binary-files-with-file_inspect-2026-12-17)).
- `paths` takes a `select` statement for a SQLite database and for a workbook, in which each sheet is a table. Nothing is ever written.

### 🛠️ Changed

- A call of `file_inspect` waits while four others are running. Before, it was refused as busy.
- A file that is no text is answered with its size and its sha256 checksum, and not only refused.
- A `limit` above 100 counts as 100. Before, `file_inspect` refused the call.

### 🐛 Fixed

- With mode `profile` and a name in `fields`, the answer named a path that had lost the beginning of that name.

## [0.40.1] - 2026-12-17

### 🐛 Fixed

- `file_inspect` ends a range of lines in Markdown at the last line of the file and names that line, as it already did for code.
  Before, it refused `docs/guide.md:1-400` for a shorter file. A range that begins after the end is still refused, and
  the answer now names the last line.

## [0.40.0] - 2026-12-17

### ✨ Added

- `file_inspect` shows what changed in Git. `file` takes `main...HEAD`, a commit, or `changes` for what is not committed, and the
  answer holds the commits with their texts, the files, and each changed line inside its whole function. `main:src/order.ts:save`
  reads a file or a function as it was. These names stand in the same list as paths. An existing file still wins over them.
  In a small trial, Haiku 5.5 reviewed a branch in about 6.6 steps in place of 11.4 at the same cost, and Opus 5.5 saved nothing
  ([results](evals/RESULTS.md#what-changed-in-git-2026-12-17)).
- `file_inspect` takes `checkout`, the path of another checkout or worktree, as `code_trace` does.
- `just tool-choice` counts looking at changes in Git as a job of its own.

### 🛠️ Changed

- A `maxOutputTokens` outside of 256 to 10,000 now counts as the nearest of the two. Before, `file_inspect` refused the call.
- One wrong name in a list of files no longer costs the answers for the others. The answer begins with the problem.
- The server instructions no longer advise plain `git log` and `git diff`, and name `file_inspect` for them.

## [0.39.2] - 2026-12-17

### 🐛 Fixed

- A page that comes back whole no longer begins with a menu that fills the first answer. The menu follows the text under
  "Links before the text", and the answer names the place. The manual of `git rebase` now begins with its name. Before,
  its text stood behind 37,000 characters of links.
- A page that holds up the program that turns pages into text now returns an error after about 35 seconds, or 70 when
  other pages were read at the same time. The other pages of the call still come back. Before, such a page ended its call
  after 120 seconds, and every later call failed too, until the session ended.

## [0.39.1] - 2026-12-17

### 🐛 Fixed

- `web_fetch` now also returns smaller parts of a page that the reader dropped. They follow the text under "Left out by
  the reader", and the answer names the place and how that part begins. Version 0.38.2 noticed only large losses, so
  GitHub's status page could still come back without its status, and PostgreSQL's manual of `SELECT` without its syntax.
  Of 105 public pages with text, 46 return such a part, and the median of them grew by 3 %.
- A page with a very long run of spaces no longer holds `web_fetch` up. Version 0.38.2 needed more than 15 seconds for
  400,000 of them.

## [0.39.0] - 2026-12-17

### ✨ Added

- The hints after a search work from a Windows session that reaches its repository through `wsl`. They read the command that
  runs inside WSL, also from a script.
- `just tool-choice` counts searches for a name as the job of `code_trace`, shows the choice by the version with which a
  session started, and from WSL also reads the logs on Windows. Without a named folder, it leaves out test runs in `/tmp`.

### 🐛 Fixed

- The hint about `code_trace` looks in the repository in which the search ran, and gives it as `checkout` when the session was
  opened in another one. Before, it named functions of the wrong repository.
- The hint about `code_trace` needs two compound names such as `saveOrder`, and leaves out everyday words.
- The hint about `code_trace` ignores `grep -v`, quoted text outside of a search, and folders that only the shell knows,
  such as `cd ~/menu`. With several folders, the first one with enough names counts.
- The hint about `file_inspect` reads the brackets of a plain `grep` pattern as `grep` does.

## [0.38.2] - 2026-12-17

### 🐛 Fixed

- `web_fetch` no longer leaves out a large part of a page without saying so. This happened with lists, manuals, status
  pages and package pages: the manual of `git rebase` came back with 29 % of its text, and GitHub's status page without
  its status. Such a page now comes back whole, without its menus. Articles still come back without the stories around
  them. Of 105 public pages with text, 34 returned more text and none returned less. Those 34 use more tokens, because
  half of them are more than four times as long.
- A short page that runs scripts is read by the browser too, so text that a script adds is no longer missing. Some short
  pages that were complete before take 1 to 9 seconds longer.

## [0.38.1] - 2026-12-17

### 🐛 Fixed

- The hint about `code_trace` after a search no longer names only everyday words such as `open` and `next`. At least one of the
  names that the repository declares must be compound, such as `saveOrder`. Before, any compound word in the search was
  enough.

## [0.38.0] - 2026-12-17

### ✨ Added

- `file_inspect` searches. `match` takes a regular expression for code, Markdown, other text and folders, and returns every
  line that matches. While there is room, the whole function or section around a match comes with it, so no second
  call has to read it.
- One call of `file_inspect` takes up to 12 files, and each can name its part, as in
  `["justfile?retry|sleep", "src/order.ts:save", "src/cli.py:40-80", "docs/guide.md#Setup"]`.
- `question` in `file_inspect` returns the functions and sections of the named files that share the most words with a
  question.
- After a search in a file or `wc` over several files in the shell, Claude Code's hook gives the fitting call of `file_inspect`,
  once in a session. In a small test, the agent followed this hint in 1 of 6 runs.

### 🛠️ Changed

- In code and folders, `match` searches all lines. Before, it listed only declarations, which `match` together with
  `mode: "structure"` still does.
- In a small test with questions about several files, Opus 5.5 used `file_inspect` in 5 of 5 runs, and Haiku 5.5 in 9 of 14.
  With version 0.36.0, none of 5 runs did. Opus needed about 4 steps in place of 6. The cost stayed about the same.

## [0.37.0] - 2026-12-17

### 🛠️ Changed

- The search by meaning in `code_trace` builds its index with four workers instead of one. In a small measurement this was
  more than twice as fast and took half a gigabyte more memory. A Mac keeps one worker.
- With an NVIDIA card and the libraries that ColGREP needs for it, the card builds the index. This is not tested on
  a real card yet. If it does not work, the processor does it.

## [0.36.0] - 2026-12-16

### ✨ Added

- `file_inspect` opens any text file, also one whose name tells no format, such as a `justfile`. Before, it refused
  those of 4,000 characters and more.

### 🛠️ Changed

- `file_inspect` is meant as the first look at a file whose length you do not know, in place of `wc -l` and `cat`. Code
  and other text under 12,000 characters come back whole, with line numbers. Longer code comes back as its length and its
  functions, as before. `mode: "structure"` lists the functions of a short file too. In a small test in auto mode,
  both runs of Opus 5.5 started with it. The one with version 0.32.0 did not.
- Claude Code always shows the description of `file_inspect`. This costs about 1,200 tokens in every session.
- `file_inspect` reads up to 30 functions in one call, before 12, and has twice the space for them. Short functions
  leave their space to long ones, so fewer are cut. For code, `maxOutputTokens` allows 10,000, before 4,000.

### 🐛 Fixed

- A single line that is longer than the answer, as in minified code, is cut in `file_inspect` and `code_trace`. Before, it came
  back whole.

## [0.35.0] - 2026-12-16

### 🛠️ Changed

- The server instructions begin with the advice to ask `code_trace` a question before any other search, when the name of
  the code is unknown. Before, it stood at the end of a long paragraph, and
  that sentence is removed. In a small test with Haiku 5.5, 8 of 8 agents
  asked first, before 1 of 8.

## [0.34.1] - 2026-12-16

### 🐛 Fixed

- The glossary says what happens with an `effort/E2` issue that asks only for an answer or a decision and changes no
  file: the answer in the issue takes the place of the Pass. Before, such an issue needed a Pass with nothing to merge.

## [0.34.0] - 2026-12-16

### ✨ Added

- `code_trace` takes `code: "whole"`, to understand how several functions work together. It returns the uncut code of up
  to 20 names with their callers and calls. With a `question`, it also lists functions around them, and a second call of
  the same form returns those that the agent chose. Other calls answer as before. In a test of a draft, agents used the tool
  more often, but saved nothing certain.
- In Claude Code, in a Git repository, an agent that searches for several functions of your repository gets one line
  about this call, once in a session. A hook checks each search and gives up after 4 seconds, and then gives no line.

## [0.33.0] - 2026-12-16

### ✨ Added

- `code_trace` lists every place of a name by what it is there: symbols, prose, paths and links to
  headings. Before, it only counted longer names such as "dev workflows" for "dev workflow", and the other forms
  of an everyday word. In 155 past renames, the answer now names 98 % of the files that had to change, before 65 %.
- `code_trace` names every file that imports a name. Above six files, it gave only their number.

### 🛠️ Changed

- A `code_trace` answer shows the text of these places while they fit in about 4,000 characters. After that it
  shows line numbers, and then the counts of before. A typical answer about a function grows by a fifth.
- `code_trace` only counts web addresses, unless nothing else has the name, and other spellings in lock files.

### 🐛 Fixed

- `code_trace` finds a name of several words also where a line break splits it, when you ask for it exactly as it is written.
- `code_trace` and `file_inspect` treat `pylock.toml` as a generated file, like other lock files.

## [0.32.0] - 2026-12-16

### ✨ Added

- The glossary defines **Job**: everything from your approval until the work is Done, Failed or
  cancelled. It also says when to split a Pass and what the labels `effort/E1` to `effort/E3` mean.
- The glossary sets one form for the titles of pull requests. Those of a Plan with several Passes
  begin with the Plan and the Pass, such as `[Plan #84 | Pass 2 of 4]`, and the Plan has an issue
  that lists them.
- The `plan` skill looks for open issues about the same files and includes the small ones.

### 🛠️ Changed

- **Breaking:** 💥 A **Pass** is a change that is merged on its own, and a **Task** is a part of it. A
  Plan starts with one Pass and splits it only for one of three reasons. Before, a split was allowed
  whenever parts could be integrated independently. If your repository explains the effort labels by
  how well issues can be batched, replace that text with a link to the glossary. Then check the open
  issues: the old `effort/E1`, which deserved its own Pass, is `effort/E2` now. Only an issue that
  needs several Passes is `effort/E1`.

## [0.31.0] - 2026-12-16

### 🛠️ Changed

- `code_trace` with only a `question` returns a short choice of names, and the agent calls it again with one
  of them. It lists 15 functions with one line each, also several of one file, then up to 8 sections of
  documents and 5 tests. The answer no longer shows lines of the code, the callers and calls of the best
  places, or a list of less likely files. The second call shows the code, the callers and the calls of the
  chosen function.
- That choice names a right function more often, because each function is ranked on its own: in 73 % of 180
  past commits, where the answer before named one in 52 %. No agent has been tested with it yet.
- With ColGREP, the first question in each repository builds its index again. Until that is done, the answer
  comes from the words alone.

### 🐛 Fixed

- `code_trace` with a name and `paths` shows the code of the function in those paths. It showed
  the first two functions with that name, also when they stood elsewhere.

## [0.30.0] - 2026-12-16

### ✨ Added

- `file_inspect` also lists the short constants of a folder or a source file, and the names that a
  file passes on from others with `export … from` or in an `__init__.py`. A default export that is an
  object or a call is listed too, and so is an export under another name.
- `file_inspect` names the other files of a folder, such as a README, an image or an empty file, or
  says that there are none.

### 🛠️ Changed

- The server instructions tell agents to call `file_inspect` in place of searching for `export`, `def`
  or `class`. In a test with a draft of this version, Haiku 5.5 then listed the folder with it in 8 of 8
  runs. With version 0.29.1, it did in 4 of 8.
- The list of a folder says when a file was read without a parser and may declare more.

### 🐛 Fixed

- `file_inspect` no longer says "All they declare" about a folder while it leaves out short
  constants. 101 of 186 measured lists did.
- `match` finds short constants and fields in a single file too. It said that the file declares
  nothing with that text.

## [0.29.1] - 2026-12-16

### ✨ Added

- GitHub runs the checks for every pull request and every merge to `main`, on Linux and macOS.
  The result is advice, and the local checks stay required.
- A form for new issues asks for the problem, the expected outcome and the evidence.
- `just build`, `just test` and `just format`.

### 🛠️ Changed

- Each version has its own section in this changelog, starting after 0.29.0.
- [BACKLOG.md](BACKLOG.md) orders the planned work in place of the roadmap issue.
- `just` without a recipe lists the recipes. It ran every check.

### 🐛 Fixed

- `git_worktree_create` refuses a folder inside a checkout, also when `AGENT_WORKTREES` or
  another part of the path leads there through a link. It created the worktree. A link inside a
  checkout that leads out of it is allowed, because the worktree then lies outside.
- `git_worktree_remove` removes an empty folder such as `feat/`, also when a link leads to the
  folder for worktrees. It left that folder behind.
- `repo_env_overview` names the files of `just` modules from the root of the checkout, and lists
  the package scripts beside them, also when a link leads to the checkout. It named files such as
  `../../../real/repo/tools/just/pans.just` and left those scripts out.

## [0.29.0] - 2026-12-16

This section holds every change up to 0.29.0, because the earlier versions had no sections of
their own.

### ✨ Added

- Design, Plan and Goal skills that work without LTCook.
- A plugin for Claude Code with a portable Agent Plugins manifest.
- Deliver tools that commit, push, open pull requests and merge. They also work on
  WSL repositories when Claude Code runs on Windows.
- A `repo_env_overview` tool that shows what an agent should know about a repository before
  it starts: the system and whether it is WSL, the common programs that are installed or
  missing, the names of the variables in `.envrc` and `.env` files without their values, the
  dev routines with the command that runs them, and the documents in `docs/` with their
  headings. The dev routines are `just` recipes, package scripts, commands of a Python
  project, and scripts in `agents/dev/` and in folders such as `scripts/`.
  `PANTRY_OVERVIEW_SKIP` switches single parts off.
- `repo_env_overview` takes `parts` and then shows only these, with more room for each.
  `parts: ["state"]` looks again at what was only shown when a session started: the distance
  from the remote, the worktrees, the open pull requests and the busy Claude Code sessions. A
  part that an agent names is shown although `PANTRY_OVERVIEW_SKIP` switches it off, and one
  that has nothing to show says so. The session that asks is not listed among the busy ones.
- A session-start hook for Claude Code that puts this overview into the context when
  a session starts, resumes, is cleared or is compacted.
- Inside WSL, the server's instructions say so in their first line.
- Server instructions and tool descriptions that say when a tool beats the
  built-in route.
- An eval suite that compares Claude Code with and without the plugin.
  `just eval` runs its first four cases, which measure the dev routine list.
- `just tool-choice` counts in Claude Code's session logs how often agents chose a pantry
  tool and how often they did the same job by hand. It calls no model.
  ([#4](https://github.com/markur4/ltcook-pantry/issues/4))
- `pi install git:github.com/markur4/ltcook-pantry` gives Pi the design, plan and
  goal skills. The README shows how Codex installs the plugin from the same
  marketplace as Claude Code, and what each harness gets.
  ([#34](https://github.com/markur4/ltcook-pantry/issues/34))
- `git_deliver_push` takes `via: "gh"` to push to GitHub with the GitHub CLI's login, and
  `git_deliver_commit` takes `unsigned: true` to skip the signature. Both help when a
  password manager such as 1Password does not answer. Neither is used unless the call asks
  for it, except that `git_deliver_commit` commits unsigned when Git reports its signer as
  broken. ([#30](https://github.com/markur4/ltcook-pantry/issues/30))
- `web_search`, `web_fetch` and `web_content` search through SearXNG and read pages as
  Markdown. A search takes up to four queries and names the engines that failed. Every
  answer is stored and can be read on in parts or searched for words. Without an address
  in `PANTRY_SEARXNG_URL`, the first search starts a local SearXNG container with podman
  or Docker, inside WSL on Windows. The server lists the tools only where one of these is
  available.
  ([#15](https://github.com/markur4/ltcook-pantry/issues/15))
- `web_verify` checks quotes word for word against pages that `web_fetch` stored, and
  shows the longest part of a quote it does not find. The Claude Code subagent
  `web-researcher` answers a question with each fact's address and a checked quote. On
  Haiku 5.5 it answered 9 of 9 test questions in one run each, as Claude Code's subagent
  with `WebFetch` did, for less than half the cost.
  ([#16](https://github.com/markur4/ltcook-pantry/issues/16))
- The plugin ships the license texts of the packages inside its server, and its own
  license. `bun run build` writes them.
  ([#22](https://github.com/markur4/ltcook-pantry/issues/22))
- `git_worktree_create` gives a branch its own worktree at one agreed place, from the
  newest target branch. `git_worktree_remove` removes a merged one with its branch. It
  refuses when work would be lost, and names ignored files such as `.env` first.
  ([#18](https://github.com/markur4/ltcook-pantry/issues/18))
- `pantry.mjs worktree-hook create` and `… remove` answer Claude Code's WorktreeCreate
  and WorktreeRemove hooks with the same rules, so that `claude --worktree` and
  `EnterWorktree` use them too. The plugin registers no such hook. The README shows the
  two entries for your settings.
  ([#18](https://github.com/markur4/ltcook-pantry/issues/18))
- The LTCook icon and the Graffiti Jam banner. The README shows both. Codex reads
  the logo, a small composer icon and the brand color from the portable manifest.
  The Claude Code manifest names the icon for Anthropic's plugin directory, and the
  MCP server announces the small icon when a harness connects.
- `file_inspect` explores large JSON, JSONL, YAML, TOML, XML, CSV and Markdown files without
  reading them into the context. It shows the structure, reads exact values and sections,
  searches, filters rows, profiles columns and aggregates numbers, and it names the source
  lines. It takes up to 400 MiB of JSON, JSONL and CSV, 100 MiB of XML, and 20 MiB of the other
  formats. It is LTCook's file explorer, adapted. Versions 0.11.0 to 0.18.0 had a smaller tool
  of the same name, which 0.19.0 removed. That tool's `path` is now the list `paths`, and
  answers are JSON. ([#14](https://github.com/markur4/ltcook-pantry/issues/14))
- A `glossary` skill defines Design, Plan, Pass-Preparation, Pass, Task, Step and Action
  for the three methods. Other instructions can name it instead of keeping a copy. It is
  built from [Domain terminology](docs/Explanations.md#domain-terminology), where people
  read and change the terms.
- Documentation in seven pages below [docs/](docs/README.md): explanations, how-to user
  guides, references, examples, development and the Design, with an overview. New are a
  guide to sessions inside WSL, complete examples, and tables of every tool input,
  setting and limit.
- `git_deliver_status` shows the comments, reviews and line comments since the last push,
  each with its author. `git_deliver_comment` writes a comment on the pull request under a
  name, and replaces it on the next call. Other programs can read the comments with
  `readComments` from `ltcook-pantry/deliver/comments`, without a checkout.
  ([#57](https://github.com/markur4/ltcook-pantry/issues/57))
- `git_deliver_status` shows any pull request when the call names it with `pullRequest`: a
  number, `owner/repository#12` or an address. The last two need no checkout. An open pull
  request also says whether it merges without a conflict, or `null` while GitHub has not
  worked that out yet.
  ([#65](https://github.com/markur4/ltcook-pantry/issues/65))
- A Claude Code session that starts in a Git checkout also gets the state of its
  repository: how far the branch and the local `main` are from the remote, the eight
  worktrees that changed last with their last commit and uncommitted files, the three open
  pull requests that were updated last, and up to six other busy Claude Code sessions. The
  hook fetches first, with the GitHub CLI's login.
- The web tools run LTCook's own code and can do what it could
  ([decision](docs/Design.md#use-ltcooks-web-code-in-place-of-a-rewrite)). `web_search` takes
  `recencyFilter`, `domainFilter` and `includeContent`. `web_fetch` takes up to five `urls`,
  `mode: "raw"` and `findMode`, and reads GitHub repositories, issues and pull requests.
  `web_content` takes `queryIndex` and `findMode`.
- `web_fetch` reads pages that need JavaScript with Lightpanda, a small browser. Its image is a
  download of 60 MB, each page gets a container of its own, and nothing runs between pages. On
  64 test pages it read nearly as many as the Crawl4AI image of 0.25.0, and faster
  ([decision](docs/Design.md#read-pages-that-need-javascript-with-lightpanda)). It replaces that
  image of 893 MB, and removes that container and image when
  it is downloaded. `PANTRY_CRAWL4AI_URL` names a Crawl4AI of your own, or turns the browser off.
- `web_fetch` takes `mode: "rendered"`, which reads a page in the browser at once. Use it when a
  page came back with only a part of its text.
- `web_code_search` finds code in public repositories through grep.app, and `web_code_fetch`
  reads a file from GitHub. `PANTRY_PUBLIC_CODE_SEARCH=off` removes both.
- The skills `web-lookup` and `web-explore`, which were LTCook's.
- `code_trace` shows in one call where a name is defined, with its code, every caller with its
  function, the tests, other uses and other spellings. It follows calls over up to eight steps in
  JavaScript, TypeScript and Python, shows how two functions are connected and what imports a file, and
  finds code by a question. It brings back LTCook's Locate and Trace
  ([decision](docs/Design.md#trace-a-name-with-one-tool-and-list-code-in-file_inspect)).
  ([#13](https://github.com/markur4/ltcook-pantry/issues/13))
- `file_inspect` reads code. It lists the classes and functions of a file or a folder with their lines,
  and returns single functions by `names` or `around` a line. This brings back LTCook's outline.
- `just check-codex` installs the plugin of a checkout in an empty Codex home and checks that
  Codex offers every skill and tool, and that a tool works in the open project. From WSL it also
  runs with the Codex app on Windows. It needs no login and calls no model.

### 🛠️ Changed

- **Breaking:** 💥 `workflows_list`, later `dev_routines_list`, is now `repo_env_overview`,
  without an alias. It keeps the inputs and the list, and adds the other parts of the
  overview. The documents say "dev routines" in place of "dev workflows". A permission rule
  that names an old tool needs the new name.
- The tools need Node.js 22.19 or newer.
- A search names failed engines by class, such as `blocked` or `rate limited`, and sends a
  query again to other engines when the failed ones left no results. Snippets are no longer
  cut at 300 characters.
- The server keeps the newest 200 web answers instead of 50, and `web_content` returns up to
  100,000 characters instead of 40,000.
- **Breaking:** 💥 The Git tools now start with `git_`, without an alias. `deliver_status`,
  `deliver_commit`, `deliver_push`, `deliver_pr`, `deliver_comment` and `deliver_merge`
  are now `git_deliver_status` and so on. `worktree_create` and `worktree_remove` are now
  `git_worktree_create` and `git_worktree_remove`. A permission rule that names an old
  tool needs the new name. The `worktree-hook` command keeps its name.
- **Breaking:** 💥 For programs that use the pantry as a library, `createDeliverEngine` takes
  no `workspace` any more. Each call brings its own in the context that `invoke` already
  needs. Leave the option out.
- The `design` skill settles questions while the Design is written. A finished
  Design lists only questions deferred to planning, and a Plan presented for
  approval has none.
- The `design` and `plan` skills let an agent run short experiments without asking.
  It asks before an extensive experiment that the user does not expect.
- The Design and Plan templates mark each section as required or conditional. The
  Plan template has one block per Pass in place of five fixed phases.
- The `plan` skill keeps Design and Plan in sync. Every decision that outlasts the
  work goes into the Design, also when planning or implementing brings it up. An
  approved Plan can now change: its revision rises, and a material change needs a new
  approval. The sections for deferred and settled questions are gone when a Plan is
  presented. Before the working copies leave the branch, the decisions go where the
  repository keeps its decisions, or into the pull request when it has no such place.
  The final Plan goes into the pull request.
- Each Task in a Plan names the classes, functions and commands it adds and uses. A
  core pattern that several Tasks share appears as a checked code example. The Plan
  always says which documentation changes.
- The `design` skill reads the repository's glossary before it names anything, and
  adds new terms to it.
- From Windows, the tools answer much faster for a repository in WSL: a status without
  GitHub in 0.04 s in place of 2.8 s, and a session starts about 1.5 s sooner. One small
  helper stays inside WSL and runs the commands, in place of a new `wsl.exe` for each. It
  needs Node.js inside WSL and ends after a minute without work. Without Node.js there, the
  tools work as before. ([#24](https://github.com/markur4/ltcook-pantry/issues/24))
- On macOS, Linux and in WSL, commands get the `PATH` of the user's interactive
  shell and find the same programs as a terminal.
- `git_deliver_pr` and `git_deliver_merge` reach GitHub only with the GitHub CLI's login,
  which they already needed. They no longer use the SSH key.
- The dev routine list names the file that defines each `just` module. A session in
  a subfolder of a Git checkout gets the list of its own folder and of the root. It
  got only its own folder's, and often nothing.
  ([#24](https://github.com/markur4/ltcook-pantry/issues/24))
- **Breaking:** 💥 A program that uses the pantry as a library imports it by four names:
  `ltcook-pantry/deliver/engine`, `ltcook-pantry/deliver/seam`,
  `ltcook-pantry/overview/tool` and `ltcook-pantry/place/run`. Paths into `src/` no
  longer resolve. A test uses the four names as such a program does.
  ([#60](https://github.com/markur4/ltcook-pantry/issues/60))
- The plan skill asks for a table of every feature that a port, a rewrite or a replacement
  keeps, changes or loses, and the user approves each loss. In the pantry itself, a lost
  comparison no longer removes a component. The owner decides.

### 🔥 Removed

- `docs/Components.md`. Its tables are now in
  [References](docs/References.md#components).

### 🐛 Fixed

- `web_fetch` reads a page that needs JavaScript with the browser also when the page
  declares links, such as to its `llms.txt`. The first such page of a session came back
  with these links alone and counted as read. Short and incomplete pages with such links get
  the browser too, as those without links did.
- The dev routine list shows a recipe in a `just` module by its complete name, such
  as `data weigh`. It showed `weigh` indented below `data:`, and agents called
  `just weigh`, which fails.
- From Windows, the Deliver tools found no GitHub CLI in WSL when a package
  manager such as Homebrew had installed it.
  ([#2](https://github.com/markur4/ltcook-pantry/issues/2))
- A missing GitHub CLI is reported as not found, with the `PATH` that was
  searched. The message claimed that it was not installed.
- `git_deliver_pr` says that a pull request is merged when its branch still ends at
  the merged commit, and names `gh pr edit` for its title and body. It asked for a
  push, which would have brought the merged branch back.
- A push that gets no answer says so and names the SSH key as the likely reason. It
  failed with an empty message. A commit that runs out of time says whether the
  signer or a hook was still running.
  ([#30](https://github.com/markur4/ltcook-pantry/issues/30))
- When Git itself does not answer, the Deliver tools say so. They claimed that there was
  no checkout.
- A command that the pantry stops on macOS or Linux can clean up first. Git left its
  lock file behind, and the next commit failed.
- `git_worktree_remove` also removes the folder of the branch type, such as `feat/`, when
  the removed worktree was the last one in it. It left the empty folder behind.
- `git_deliver_merge` updates the local target branch also when its folder has changes in
  other files, and keeps them. It left the branch behind. When the update would overwrite a
  changed file, the result names it, and so it does for an ignored file, which was
  overwritten without a word.
- `git_worktree_remove` no longer stops at ignored files without content, such as the empty
  `.env` files that Claude Code leaves behind.
- `git_deliver_commit` says why it refuses `.`: it would commit every change.
- When `git_deliver_merge` keeps a branch because a worktree uses it, its result now says
  to remove that worktree with `git_worktree_remove`.
  ([#18](https://github.com/markur4/ltcook-pantry/issues/18))
- In Codex, the tools work on the project that the session has open. Only two read-only
  tools were tried. Before, they looked in the plugin's own folder and found no repository,
  unless the agent named `checkout`.
- A session in a large repository learns that its checkout is outdated. The fetch at session
  start ran out of time there, and the text then said "up to date". The hook now asks the
  remote first, fetches only the branches that it compares, and names those that it could not
  fetch.
- The `worktree-hook remove` command removes a finished worktree when Claude Code asks for it.
  It refused each time, because Claude Code starts it inside the worktree that the session
  is leaving.
- On Windows, the removal of a worktree also finishes when a program still runs in its
  folder. Only the empty folder stays, and the result names it. The branch is deleted too.
- From Windows, the tools read a checkout on a Windows drive that is named through WSL, such
  as `/mnt/c/menu` or `\\wsl.localhost\Fedora\mnt\c\menu`. Windows refuses to read its
  drives that way, so the list showed none of the dev routines.
- The list of dev routines says when it could not look for a `justfile`. It left the
  `justfile` out without a word, as if there were none.

### 🔒 Security

- `web_fetch` refuses private addresses such as `127.0.0.1`, so that a web page cannot lead an
  agent to a service in your network. `PANTRY_WEB_ALLOW_RANGES` allows ranges.
- Searching and reading run in a program that gets none of the harness's keys.

- On Windows, the pantry no longer starts a program that lies in the opened
  repository. A `just.exe` there ran when a session started, and a `git.exe` or
  `gh.exe` when a Deliver tool was used, unless the harness prevented it.
- The server uses version 1.32.2 of the MCP SDK in place of 1.29.0, which has six
  advisories, four rated high. Five concern HTTP transports, OAuth or bearer
  authentication, and one concerns experimental tasks. The pantry's stdio server
  uses none of these features. A Pi install, which runs `npm install`, no longer
  reports a vulnerability.
  ([#38](https://github.com/markur4/ltcook-pantry/issues/38))
