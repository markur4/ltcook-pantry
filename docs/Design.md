# Design

[Documentation](README.md) · [Explanations](Explanations.md) · [How-to user guides](How-To-User-Guides.md) · [References](References.md) · [Examples](EXAMPLES.md) · [Development](Development.md)

This page is the Design of LTCook Pantry: its scope, its requirements and every decision
that still matters, with the evidence and the limits. [Explanations](Explanations.md)
describe how the result works.

- **Status:** Draft

LTCook Pantry 🥫 holds the parts of [LTCook](https://github.com/markur4/LTCook-classic)
that are useful without LTCook. Claude Code is the first harness it serves, and
everything reusable follows a standard that other harnesses read too.

1. [Intent](#intent)
2. [Requirements](#requirements)
3. [Architecture](#architecture)
4. [The Deliver seam](#the-deliver-seam)
5. [Design decisions](#design-decisions)
   - [Deliver and Git](#deliver-and-git)
     - [Write a small Deliver engine instead of moving LTCook's](#write-a-small-deliver-engine-instead-of-moving-ltcooks)
     - [Keep all five Deliver tools](#keep-all-five-deliver-tools)
     - [Show any pull request in the status](#show-any-pull-request-in-the-status)
     - [Read and write pull request comments](#read-and-write-pull-request-comments)
     - [Keep delivering when the SSH key or the signer does not answer](#keep-delivering-when-the-ssh-key-or-the-signer-does-not-answer)
     - [Pass on why Git or GitHub failed](#pass-on-why-git-or-github-failed)
     - [Read Git without starting programs from its settings](#read-git-without-starting-programs-from-its-settings)
     - [Keep general Git code apart from Deliver](#keep-general-git-code-apart-from-deliver)
     - [Start the names of Git tools with `git_`](#start-the-names-of-git-tools-with-git_)
     - [Let Claude Code's permission prompts approve deliveries](#let-claude-codes-permission-prompts-approve-deliveries)
   - [Worktrees](#worktrees)
     - [Create and remove worktrees with two tools](#create-and-remove-worktrees-with-two-tools)
   - [Starting programs](#starting-programs)
     - [Run Git where the repository lives](#run-git-where-the-repository-lives)
     - [Keep one helper running inside WSL](#keep-one-helper-running-inside-wsl)
     - [Use the interactive shell's PATH for every command](#use-the-interactive-shells-path-for-every-command)
     - [Never start a program from the opened repository](#never-start-a-program-from-the-opened-repository)
   - [The overview and the dev routines](#the-overview-and-the-dev-routines)
     - [Show the repository and its environment in one overview](#show-the-repository-and-its-environment-in-one-overview)
     - [Show the repository's dev routines unasked](#show-the-repositorys-dev-routines-unasked)
     - [Show the state of the repository at session start](#show-the-state-of-the-repository-at-session-start)
     - [List the root's dev routines in a subfolder too](#list-the-roots-dev-routines-in-a-subfolder-too)
     - [Start dev routines with the shell, not with a tool](#start-dev-routines-with-the-shell-not-with-a-tool)
     - [Call them dev routines](#call-them-dev-routines)
     - [Format `just --list` and parse no justfile](#format-just---list-and-parse-no-justfile)
   - [Tracing code with `code_trace`](#tracing-code-with-code_trace)
     - [Leave the file outline and Locate to Claude Code's own search](#leave-the-file-outline-and-locate-to-claude-codes-own-search)
     - [Leave Trace to Claude Code's own search](#leave-trace-to-claude-codes-own-search)
     - [Trace a name with one tool, and list code in `file_inspect`](#trace-a-name-with-one-tool-and-list-code-in-file_inspect)
     - [Answer a question with a short choice of functions](#answer-a-question-with-a-short-choice-of-functions)
     - [Index with four workers, or on a graphics card](#index-with-four-workers-or-on-a-graphics-card)
     - [Return whole code for parts that an agent chose](#return-whole-code-for-parts-that-an-agent-chose)
     - [List every place of a name, sorted by what it is there](#list-every-place-of-a-name-sorted-by-what-it-is-there)
     - [Leave files under another word to the agent](#leave-files-under-another-word-to-the-agent)
     - [Name the tests of callers with the way to them](#name-the-tests-of-callers-with-the-way-to-them)
     - [Keep what a trace found until a file changes](#keep-what-a-trace-found-until-a-file-changes)
   - [Opening files with `file_inspect`](#opening-files-with-file_inspect)
     - [Explore structured files with LTCook's file explorer](#explore-structured-files-with-ltcooks-file-explorer)
     - [List everything that a folder declares](#list-everything-that-a-folder-declares)
     - [Make `file_inspect` the first look at a file](#make-file_inspect-the-first-look-at-a-file)
     - [Search and read several files with one call of `file_inspect`](#search-and-read-several-files-with-one-call-of-file_inspect)
     - [Show what changed in Git with `file_inspect`](#show-what-changed-in-git-with-file_inspect)
     - [Read binary files with `file_inspect`](#read-binary-files-with-file_inspect)
   - [Image processing](#image-processing)
     - [Keep pixel operations separate from the worker](#keep-pixel-operations-separate-from-the-worker)
     - [Run the image functions in a short-lived Python worker](#run-the-image-functions-in-a-short-lived-python-worker)
     - [Draw the boundary between TypeScript and Python](#draw-the-boundary-between-typescript-and-python)
     - [Install the Python packages with uv on the first image call](#install-the-python-packages-with-uv-on-the-first-image-call)
     - [List the image tools only where uv is found](#list-the-image-tools-only-where-uv-is-found)
     - [Decode only six formats within a pixel budget](#decode-only-six-formats-within-a-pixel-budget)
     - [Answer `image_diff` with text that says where stray changes lie](#answer-image_diff-with-text-that-says-where-stray-changes-lie)
     - [Check many pairs in one call, and count every pair that could not be checked](#check-many-pairs-in-one-call-and-count-every-pair-that-could-not-be-checked)
     - [Answer a montage or a heatmap with one image and its coordinates](#answer-a-montage-or-a-heatmap-with-one-image-and-its-coordinates)
     - [Write a page for a person that flips between the montage panels](#write-a-page-for-a-person-that-flips-between-the-montage-panels)
     - [Keep the sheet of a montage as a PNG file on request](#keep-the-sheet-of-a-montage-as-a-png-file-on-request)
     - [Refuse an answer image above 1,568 pixels and name a size that fits](#refuse-an-answer-image-above-1568-pixels-and-name-a-size-that-fits)
     - [Show every change in the heatmap](#show-every-change-in-the-heatmap)
     - [Pass on only the image functions' own sentences](#pass-on-only-the-image-functions-own-sentences)
     - [Start NumPy's math library with one thread](#start-numpys-math-library-with-one-thread)
     - [Keep AppRC out of the image tools](#keep-apprc-out-of-the-image-tools)
     - [Write every edit to a new PNG and keep the rest byte-identical](#write-every-edit-to-a-new-png-and-keep-the-rest-byte-identical)
     - [Copy a patch of the box's size without resampling](#copy-a-patch-of-the-boxs-size-without-resampling)
     - [Warp backward with a thin-plate spline or a triangle mesh](#warp-backward-with-a-thin-plate-spline-or-a-triangle-mesh)
     - [Move detail as a band of brightness, and replace the base's own](#move-detail-as-a-band-of-brightness-and-replace-the-bases-own)
     - [Leave the lift of a shadow to a script and `image_composite`](#leave-the-lift-of-a-shadow-to-a-script-and-image_composite)
     - [Write the edit weights and the allowed area from one selection](#write-the-edit-weights-and-the-allowed-area-from-one-selection)
     - [Examine a folder of images in batches, and report what does not match up](#examine-a-folder-of-images-in-batches-and-report-what-does-not-match-up)
   - [The web](#the-web)
     - [Search the web through a SearXNG container that the server starts](#search-the-web-through-a-searxng-container-that-the-server-starts)
     - [Use LTCook's web code in place of a rewrite](#use-ltcooks-web-code-in-place-of-a-rewrite)
     - [Read pages that need JavaScript with Lightpanda](#read-pages-that-need-javascript-with-lightpanda)
     - [Return the whole page when the reader drops a part](#return-the-whole-page-when-the-reader-drops-a-part)
     - [Put a long menu behind the text](#put-a-long-menu-behind-the-text)
     - [End the web program when a page holds it up](#end-the-web-program-when-a-page-holds-it-up)
     - [Answer research questions with a subagent that checks its quotes](#answer-research-questions-with-a-subagent-that-checks-its-quotes)
   - [Harnesses and the plugin](#harnesses-and-the-plugin)
     - [Tell the model when a tool beats the built-in route](#tell-the-model-when-a-tool-beats-the-built-in-route)
     - [Give each tool family an MCP server of its own](#give-each-tool-family-an-mcp-server-of-its-own)
     - [Mark a call that did not do its work as an error](#mark-a-call-that-did-not-do-its-work-as-an-error)
     - [Let each harness install the pantry with its own command](#let-each-harness-install-the-pantry-with-its-own-command)
     - [Give Codex a manifest of its own](#give-codex-a-manifest-of-its-own)
     - [Keep the plugin in a subdirectory](#keep-the-plugin-in-a-subdirectory)
     - [Build the license notices with the server](#build-the-license-notices-with-the-server)
     - [Work in the folder that Codex names](#work-in-the-folder-that-codex-names)
     - [Check the plugin in a real Codex, without a model](#check-the-plugin-in-a-real-codex-without-a-model)
     - [Name the tools that Codex hides from a model](#name-the-tools-that-codex-hides-from-a-model)
     - [Show an HTML report in the conversation in Codex](#show-an-html-report-in-the-conversation-in-codex)
     - [Measure components with `claude plugin eval`](#measure-components-with-claude-plugin-eval)
     - [Count tool choices in session logs](#count-tool-choices-in-session-logs)
     - [Shorten long shell output with a hook](#shorten-long-shell-output-with-a-hook)
   - [Methods and documents](#methods-and-documents)
     - [Own the text of the three methods](#own-the-text-of-the-three-methods)
     - [Let a Goal run without approvals](#let-a-goal-run-without-approvals)
     - [Define the work terms in one glossary](#define-the-work-terms-in-one-glossary)
     - [Name the whole work, and size the Passes in it](#name-the-whole-work-and-size-the-passes-in-it)
     - [List every lost feature before a port](#list-every-lost-feature-before-a-port)
     - [Name code in every Task, and show only core patterns](#name-code-in-every-task-and-show-only-core-patterns)
     - [Follow buildben's documentation structure](#follow-buildbens-documentation-structure)
     - [Adopt buildben's conventions for checks, changelog and backlog](#adopt-buildbens-conventions-for-checks-changelog-and-backlog)
     - [Keep every lasting decision in the Design](#keep-every-lasting-decision-in-the-design)
     - [Leave Instruction Audit out](#leave-instruction-audit-out)
6. [Open questions](#open-questions)

## Intent

- **Purpose:** Keep using the best of LTCook while Claude Code is the main harness.
- **Priorities:** Useful in daily work first, portable second, small always.
- **Included now:** The Design, Plan and Goal methods and their glossary as skills, tools
  for delivery, worktrees, images and the web, a list of the repository's dev routines, a
  research subagent, and one plugin that packages them.
- **Excluded now:** Changes to LTCook or to the dotfiles skills, and a release.
- **Never included:** LTCook's Core, Teams and Paseo interface. They are LTCook.

## Requirements

1. A component works without an LTCook installation, its database or its services.
2. A component earns its place by beating plain Claude Code on real work. A
   component that duplicates a built-in feature stays out. Once a component is in the
   pantry, only the owner decides about its removal.
3. Skills and tools contain no harness-specific behavior. Differences between
   harnesses live in thin packaging files. The skill `html-report` is
   [the one exception](#show-an-html-report-in-the-conversation-in-codex).
4. LTCook may depend on the pantry. The pantry never depends on LTCook.
5. Tool names carry no `ltcook_` prefix.

### Acceptance criteria

- Claude Code's plugin validator accepts the plugin and its marketplace.
- The portable manifests satisfy the published Agent Plugins 1.0.0 schemas.
- No skill refers to a file outside the plugin or needs LTCook's managed features.
- Every Deliver change asks its host first. Refusing the first one changes nothing
  in the checkout, the remote or the pull request. Refusing a later one stops
  there, and a local merge that was started is undone, unless something else was
  staged in the meantime.
- The packaged server works on a repository in WSL when Windows starts it, and
  finds there the programs that the user's terminal finds.
- A session has the overview of its repository in its context from the first turn: the
  system, the programs, the names of environment variables, the dev routines and the
  documents. A part without content is left out.
- The overview shows no value of an environment variable.
- A session in a Git checkout has the repository's state in its context. Outside one, or
  when something fails, the session starts without it.
- The overview runs no code of the repository.

## Architecture

The pantry is one plugin with skills, a built server, a hook and a subagent.
[How the pantry is put together](Explanations.md#how-the-pantry-is-put-together)
describes these parts and the standard that each of them follows. The
[repository layout](Development.md#repository-layout) names every source file.

## The Deliver seam

Deliver has an engine that knows how to deliver and a host that knows who may deliver
what. [Engine, host and seam](Explanations.md#engine-host-and-seam) explains the
contract between them, and [what the seam guarantees](Explanations.md#what-the-seam-guarantees)
lists the rules that every engine and host must keep. LTCook's 16 actions and their
place in the pantry are in the
[reference](References.md#ltcooks-deliver-actions-in-the-pantry).

## Design decisions

The decisions are grouped by what they are about, and not by their date.

### Deliver and Git

#### Write a small Deliver engine instead of moving LTCook's

- **Decision:** Five actions in about 1,000 lines, and later a sixth for
  [comments](#read-and-write-pull-request-comments). LTCook's engine, with about
  3,200 lines of operations, stays where it is.
- **Evidence:** In LTCook's pilot, Deliver and plain Git were equally correct, and
  Deliver used 4,417 to 6,904 more tokens per task. The tools therefore focus on
  rules that agents otherwise have to remember.
- **Rules:** [Deliver](Explanations.md#deliver) lists the rule that each action keeps.
- **Local merges:** A repository without a remote has no pull request, so `merge`
  merges locally. With a remote it always uses the pull request.
- **Trade-off:** The tools know nothing about verification or review. The agent
  must pass the verified commit to `merge`, and its instructions say what
  "verified" means. Failed checks are shown by `status` but do not block a merge,
  unless GitHub's branch protection does.

#### Keep all five Deliver tools

- **Context:** In LTCook's pilot, Deliver was as correct as plain Git and cost more.
  [Issue 9](https://github.com/markur4/ltcook-pantry/issues/9) therefore asked for ten
  real deliveries, to see which tools earn their place.
- **Decision:** All five stay. `git_deliver_comment` came later and is the sixth. Each one kept a rule that an agent otherwise carries in
  its instructions, and none stood in the way after two corrections.

| Tool | Calls | The rule it keeps | Decision |
| --- | --- | --- | --- |
| `git_deliver_status` | 8 | One call before a merge shows that the head, the files, the upstream and the pull request are still the reviewed ones. By hand these are three commands. | Keep |
| `git_deliver_commit` | 21 | Committed only the named files. When the signer did not answer, it said so and made no unsigned commit until the call asked for one. | Keep, changed |
| `git_deliver_push` | 22 | Every success was confirmed on the remote. When the SSH key did not answer, it said so and pushed another way only on request. | Keep, changed |
| `git_deliver_pr` | 15 | Title and body are parameters, so a Windows session needs no quoting to reach WSL. It opened no second pull request. | Keep, changed |
| `git_deliver_merge` | 7 | One call in place of the longest script: ready, merge of exactly the verified commit, cleanup, and the updated local `main`. | Keep |

- **Exception to requirement 2:** No measured comparison with plain Git exists, because
  the sandbox of `claude plugin eval` blocks `git`. The trial stands in for it.
- **Names:** The tools were called `deliver_*` during the trial. This page uses
  [today's names](#start-the-names-of-git-tools-with-git_).
- **Counted:** The calls of the first nine deliveries. The tenth delivers this decision.
  Two of the nine could not be finished with the tools, because the SSH key did not
  answer. That led to the changes of `git_deliver_commit` and `git_deliver_push` in
  version 0.6.0. `git_deliver_pr` once advised to push a merged branch again, which
  version 0.2.1 corrected.
- **Cost:** The five definitions take about 5,000 characters. The desktop app loads them
  when a session needs them. Tokens for a whole delivery are not measured.
- **Limits:** The same author's agents made all deliveries, and all but one were in this
  repository. No delivery met a failing check, a conflict with `main`, or a head that
  moved. Tests cover a failing check in the status, a conflict in a merge without a
  remote, a merge that GitHub refuses, and a head that moved.
- **Done by hand during the trial:** Worktrees and comments on pull requests. Both have
  tools since, for [worktrees](#create-and-remove-worktrees-with-two-tools) and for
  [comments](#read-and-write-pull-request-comments). For comments on issues, `gh` is
  enough.

#### Show any pull request in the status

- **Context:** In real sessions, agents chose `git_deliver_status` in 3 of 40 cases. In the
  other cases they ran `gh pr view` or `gh pr checks`. The session logs show why: 63 of 66
  such commands named the repository, and they asked mostly for the text, the head, the
  state, the comments and whether the pull request merges. The tool knew only the branch of
  a checkout, and gave neither the text nor whether it merges.
- **Decision:** `pullRequest` names any pull request by a number, by `owner/repository#12` or
  by its address. The last two need no checkout. The answer then has the pull request's
  title, text and branch. Every answer says whether an open pull request merges, and names
  the merge commit of a merged one. The server instructions name the commands that the tool
  replaces.
- **Whether it merges:** GitHub works this out only when someone asks, and first answers
  that it does not know. The tool asks again after a moment. `null` means that GitHub still
  did not know.
- **Result:** On three questions about pull requests, Opus 5.5 chose the tool first in 9 of 9
  runs and Haiku 5.5 in 10 of 12. Before, both always chose `gh` ([results](../evals/RESULTS.md#two-unused-tools-2026-12-15)).
- **Not loaded from the start:** Claude Code can show the description of a tool from the
  start. With a first draft, that raised Haiku 5.5 from 6 to 12 of 12 runs. It costs context
  in every session, and the final text came close without it.
- **Alternative:** A separate tool for other pull requests. It would be one more name to
  know, with nearly the same answer.
- **In real sessions**, agents chose the tool in 27 of 45 cases, after 3 of 40 before
  ([results](../evals/RESULTS.md#choice-of-tools-counted-again-2026-12-20)).

#### Read and write pull request comments

- **Context:** The trial above noted twice that `git_deliver_status` did not show
  comments. In six days of session logs, agents then read comments or reviews by hand in
  25 shell calls, and posted or updated comments in 23
  ([issue 57](https://github.com/markur4/ltcook-pantry/issues/57)).
- **Decision:** `git_deliver_status` shows what was written since the last push.
  `git_deliver_comment` writes a comment under a name and replaces it on the next call.
- **Time of the push:** A commit says when it was made. A comment written between the
  commit and its push would wrongly count as new, so the time comes from GitHub's log of
  the branch. When GitHub does not give it, every comment is shown.
- **Comments during the work:** A comment that arrives while an agent works is older than
  the agent's next push. The status therefore counts the earlier comments and names the
  newest one. With `commentsSince`, the agent reads from an earlier time on.
- **Whose comment it is:** The first line of a named comment carries the name, and GitHub
  does not display it. An agent and its user often share one account, so the author alone
  does not tell them apart. The name counts only in comments of the same account. Otherwise
  anyone could copy the line and have their text taken for the pantry's.
- **For other programs:** `readComments` takes a repository and a number. A program can
  look at a pull request before it has a checkout of the branch. It also gets the comments
  from before the push, and decides itself whose comments count.
- **Alternatives:** A separate tool for reading would be one more call before every merge,
  and an agent can forget it. `gh pr comment --edit-last` changes the newest comment of the
  account, whatever it contains.
- **Limits:** The status reads the newest 100 comments, the newest 100 reviews and the first
  100 line comments of each review. It counts what it did not read, but cannot say whether
  that is new. When a person edits a named comment on GitHub, it still counts as the
  pantry's, and the next call replaces the edit.

#### Keep delivering when the SSH key or the signer does not answer

- **Context:** A key agent such as 1Password can wait for an approval on a desktop
  that nobody watches. A push then failed after 60 s with an empty message, and a
  commit could not say whether the signer or a hook was waiting
  ([issue 30](https://github.com/markur4/ltcook-pantry/issues/30)).
- **Decision:** The message names what is waiting. The caller can then pass
  `via: "gh"` to push with the GitHub CLI's login, or `unsigned: true` to commit
  without a signature. Deliver never chooses either after a timeout or a refusal,
  because silence can be a person's answer too. Both inputs are visible in a
  permission prompt.
- **A broken signer is different:** Git can report that the signer is missing, stopped or
  unreachable. No person was asked then, so `git_deliver_commit` commits without a
  signature and the result names the failure. Any other signing error stops the commit.
- **Pull requests:** `pr` and `merge` need the GitHub CLI's login anyway, so their
  Git commands use it as well, and an SSH key is not involved.
- **One command only:** The login is passed as options of a single Git command, which
  replace the remote's own address for that command. The remote's address and Git's
  login settings stay as they are. Like any push, it records the branch's upstream.
- **Who is waiting:** Each commit writes Git's trace to a temporary folder. After a
  timeout, the trace names the program that had started and not ended.
- **Locks of an ended commit:** Windows ends Git without a chance to clean up, and the locks
  that stayed blocked every later commit
  ([issue 169](https://github.com/markur4/ltcook-pantry/issues/169)). The pantry now removes
  them, but only with proof that they belong to the ended commit. The trace holds its process
  ID, which is part of the name `next-index-<process ID>.lock`. Git writes that file while it
  already holds `index.lock`, so an `index.lock` that is newer belongs to another Git and
  stays. Ending Git more gently was tried on 2026-12-25 with Git 2.52.0 on Windows 11: it
  ignored Ctrl+C, and it left both locks after Ctrl+Break and after the `kill` of Git for
  Windows. Without the second file there is no proof, for example when `git add` or the start
  of the commit takes too long. The lock then stays, and Git's own message names it.
- **Alternatives:** A separate push tool, which would repeat every rule of `push`.
  Switching by itself, which issue 30 rules out. Changing the remote to HTTPS,
  which changes the user's setup.
- **Trade-off:** A remote outside GitHub has no second route. A local merge has no
  `unsigned` input, so plain Git finishes it when the signer does not answer.

#### Pass on why Git or GitHub failed

- **Context:** Deliver once answered most failures of Git and GitHub with only `UNEXPECTED_ERROR`, because
  Git errors can contain credentials. Other tools guessed, and said "no commit in common" when Git only
  ran out of time ([issue 115](https://github.com/markur4/ltcook-pantry/issues/115)).
- **Decision:** The engine throws a `DeliverFailure` for a failure that it expects, with a code and the
  words of Git or GitHub. `excerpt` removes credentials from them, as it already did for the worktree tools. Only
  an error that nobody expected stays in the log.
- **The seam chooses the status:** After an approved change, an expected failure is `unknown` and not `failure`,
  because the engine does not know at that point whether the change took effect.
- **One message, one cause:** A message names a cause only when that cause was tested. Everything else keeps Git's own words.
- **Refusal kept:** `git_deliver_commit` still refuses while other files are staged. The commit could leave them out, but
  staged files of somebody else in the same checkout are a sign that the agent should look first.

#### Read Git without starting programs from its settings

- **Context:** Git starts the program in `core.fsmonitor` when it looks for changed files. Cloning does not copy such a setting,
  but an unpacked archive with a `.git` folder can bring one. Tools that only read are marked so, and a harness may run them without
  asking ([issue 120](https://github.com/markur4/ltcook-pantry/issues/120)).
- **Decision:** `readGit` in `src/git/read.ts` makes every call that only reads. It fixes the settings that could start a program, write, or change
  the output. Commands that change something keep the user's settings, because hooks and signing belong to them.
- **Submodules stay out:** With `submodule.recurse` in the user's settings, Git refused the search of `code_trace` as soon as the
  checkout had a new file, and else searched the submodules too. The setting is now fixed, so a search covers the files
  that `git ls-files` lists. A submodule is searched when `checkout` names it.
- **Cost:** A very large repository that uses `fsmonitor` for speed is read more slowly.
- **What can still start a program:** The state of a repository asks its remote, so Git may run the SSH command or the credential helper that
  the settings name. Git also runs the `clean` filter of a changed file when the settings define one. In a partial clone, Git fetches an
  object that is missing, and the settings name the programs for that too. There is no single option against all of this.

#### Keep general Git code apart from Deliver

- **Context:** Four folders took their Git code from `src/deliver/`
  ([issue 121](https://github.com/markur4/ltcook-pantry/issues/121)).
- **Decision:** `src/git/` holds what every tool needs, and `src/deliver/` keeps the contract, the engine and the comments. `src/git/` imports
  nothing from `src/deliver/`. The types of results and failures lie in `src/tools/outcome.ts`
  ([issue 156](https://github.com/markur4/ltcook-pantry/issues/156)). `src/deliver/seam.ts` exports them too, because other programs import
  them from there.
- **A late answer is no answer:** A lookup that runs out of time throws and is never "not found"
  ([issue 129](https://github.com/markur4/ltcook-pantry/issues/129)). Whoever looks after a change has to say that something may be left.

#### Start the names of Git tools with `git_`

- **Context:** A harness often shows a model only the names of the tools until it loads
  them. The name `deliver_commit` did not say that the tool works on Git.
- **Decision:** The Deliver tools are called `git_deliver_<action>` and the worktree tools
  `git_worktree_<action>`. The old names are gone, without an alias. The words Deliver and
  worktree stay the names of the two families, and the `worktree-hook` command keeps its
  name, because it stands in people's settings.
- **Alternative:** `git_commit` and `git_merge` without `deliver`. They are shorter, but
  they read like the plain Git commands, while these tools keep stricter rules.
- **Consequence:** An allow rule for `git_*` would also cover merging and removing a
  worktree. Name a family or a single tool in such a rule.
- **Limit:** No eval has measured whether models choose the tools more often by the new
  names.

#### Let Claude Code's permission prompts approve deliveries

- **Decision:** In Claude Code, its own permission system decides whether a
  Deliver tool may run. The pantry builds no approval system for it.
- **Consequence: one tool per action.** Claude Code grants permission per MCP
  tool, and an allow rule cannot name a parameter. With a single `deliver` tool,
  allowing `status` would also allow `push`.
  [Documentation](https://code.claude.com/docs/en/permissions#mcp)
- **Consequence: one visible effect per action.** Claude Code asks before the
  call and cannot prompt again halfway. Committing, pushing, opening a PR and
  merging are therefore separate actions.
- **No prompts of its own.** Deliver never marks a tool to always ask. Whether a
  merge may proceed is up to the user's agent instructions and permission rules,
  so an approved plan can be delivered without further questions.
- **Merging in auto mode.** Auto mode's classifier allows pushes and matching pull
  requests, but by default it blocks merging a pull request that no human
  approved. A user who wants merges to proceed adds an allow rule for the merge
  tool alone. Narrow allow rules
  [stay in effect](https://code.claude.com/docs/en/permission-modes) in auto mode.
- **Trade-off:** The Claude Code host cannot tell whether a person or a saved rule
  approved the call. It adds no approval of its own. The checks before each
  mutation still stop a cancelled call, and hosts with their own approvals, such
  as LTCook, still use them fully.

### Worktrees

#### Create and remove worktrees with two tools

- **Context:** Every delivery of the trial still needed a personal script for its
  worktree ([issue 18](https://github.com/markur4/ltcook-pantry/issues/18)). The script
  holds rules that plain Git does not have: one place and one naming scheme for all
  worktrees, a fresh start from the target branch, and no removal of unfinished work.
- **Decision:** `git_worktree_create` and `git_worktree_remove` hold these rules. Deliver
  itself creates and removes no worktree.
- **Place and name:** `$AGENT_WORKTREES/<repository>/<branch>`, or `~/_WORKTREES` without
  the variable. A branch is named `<type>/<words-with-hyphens>`. The tool accepts every
  type, because a list of types is a matter of the repository.
- **Start:** From the target branch as the remote has it now. When the remote does not
  answer, the tool creates nothing and says how to go on: with the GitHub CLI's login, or
  from a commit that the call names.
- **When a removal is refused:** The branch is not merged. A file is uncommitted or
  untracked, also when the user's settings hide it. Git was told to overlook changes in a
  file. The session runs there. It is the main checkout, or it contains another worktree.
- **What counts as merged:** The target branch contains the commit, here or on the remote
  as of the last fetch. A tag or a commit ID is no target. Otherwise GitHub must have merged a pull request into the target with
  exactly this commit, which covers squashed branches.
- **Ignored files:** `git worktree remove` deletes them without a word. The tool deletes
  what a build or an installation makes again, such as `node_modules` or an ignored
  `dist` folder with everything in it. For anything else, such as `.env`, it stops and
  names the files. The next call must name each of them. A yes to everything, or to a folder
  around them, would also cover files that nobody has seen. A folder that is ignored as a
  whole counts as one. A file without content does not count, and neither does a folder that
  holds only such files: Claude Code left empty files such as `.env` and `.env.local` in the
  folders where it ran, and they stopped 2 of 21 removals.
- **Empty folders:** After a removal, the folders between the worktree and the
  repository's folder, such as `feat/`, go when they are empty. The repository's folder
  stays.
- **After a merge:** `git_deliver_merge` keeps a branch that a worktree uses, because Git
  deletes no branch that a worktree has checked out. Its result names
  `git_worktree_remove` for the cleanup. The merge does not remove the worktree itself,
  because this session or another one may still work in it.
- **Changes in the folder that has the target:** After 4 of 21 merges, the local `main` stayed
  behind, because its folder had one changed file. The merge now leaves the decision to
  `git merge --ff-only`, which keeps other changes and refuses when it would overwrite one.
  The tool adds `--no-overwrite-ignore`, because Git otherwise overwrites an ignored file
  without a word, and `--no-autostash`, because that setting would mix the changes into the
  update. When the branch itself is checked out in the only folder, changed files still stop the
  switch to `main`: they would move to another branch.
- **No force:** Dropping unmerged work stays with plain Git and the user.
- **Hooks in the settings, not in the plugin:** Claude Code can ask a hook to create and
  remove its worktrees. A hook cannot hand that back to Claude Code, and when the plugin and
  the user's settings both register one, both run, and the documentation does not say whose
  folder Claude Code takes. So
  the plugin registers none. The server answers `worktree-hook create` and `… remove`, and
  whoever wants the rules for Claude Code's own worktrees names that command in their
  settings, through the marketplace copy, whose path stays the same across versions.
- **What the hooks do:** A worktree name of the form `<type>/<words>` becomes the branch,
  others become `claude/<words>`. Creation fetches with the remote's own login and, when
  that fails, starts from the last fetch and says so: another login stays the caller's
  choice, and a hook has no caller to ask. Removal uses the rules of `git_worktree_remove`
  with one exception, and discards no ignored file. These rules come from the author's
  worktree script, which the command replaces.
- **The exception:** The hook does not refuse the folder in which it runs. Claude Code
  2.1.332 starts it inside the worktree that the session is just leaving. Up to version
  0.21.0 the command took this for a session that stays there. It refused every removal that
  Claude Code asked for, and Claude Code shows no reason. The tool keeps the rule, because
  its session does stay.
- **An empty folder may stay:** Windows deletes no folder in which a program runs. When only
  the empty folder is left, the removal counts as done, the branch is deleted too, and the
  answer names the folder.
- **Tried with Claude Code itself:** On Linux in WSL, `EnterWorktree` and `claude --worktree`
  created worktrees at the agreed place, and `ExitWorktree` removed the clean ones and kept
  one with an unsaved file. On Windows, `EnterWorktree` created one, and the hook's command
  removed it from Git Bash and from PowerShell. PowerShell itself stood in the folder: before
  the change the removal stopped halfway there, and after it only the empty folder stayed.
- **Limits:** The tool knows the folder in which the session started, and not one that the
  session moved to later. It does not look for other programs that use the worktree. From
  Windows, it sees an `AGENT_WORKTREES` in WSL only when the variable is set for every
  program there, and not only in a start-up file of the interactive shell.
- **Alternatives:** A worktree made by `git_deliver_commit`, which would hide a second
  effect in one call. Claude Code's `EnterWorktree` alone, which places new worktrees
  inside the repository, names branches `worktree-<name>` and does not exist in other
  harnesses.

### Starting programs

#### Run Git where the repository lives

- **Context:** Claude Code can run on Windows while the repositories, the signer
  and the SSH setup live in WSL.
- **Decision:** For a `\\wsl.localhost` path, the server runs Git and `gh` inside
  that distribution. The server itself needs only Node.js on either side.
- **Consequence:** The GitHub CLI must be installed and logged in inside WSL.
- **Windows drives:** A checkout on a Windows drive can be named through WSL, such as
  `\\wsl.localhost\Fedora\mnt\c\menu`. Codex on Windows did so. Programs still run inside
  WSL, but the server reads the files as `C:\menu`, because Windows answers `EPERM` for its
  own drives below that share. This expects the drives below `/mnt`, where WSL mounts them
  by default. Another `automount` root in `/etc/wsl.conf` is not recognized.
- **Linux paths in a session on a Windows drive:** Agents also name a checkout in WSL as `/home/cook/menu` there.
  Nothing in the call says which distribution they mean, so the pantry takes the default one, as it does for the
  SearXNG container. Before version 0.54.1 it answered that the folder does not exist. In the recorded sessions of
  one computer, all 10 calls that named a checkout only in this way failed. The pantry asks `wsl.exe` only when a
  call names such a path, because that starts a stopped WSL, and keeps the name until the server ends. A path such
  as `/tmp/soup.png` that exists on Windows, below the root of the current drive, is still read there. When an image
  tool writes a file and Windows has one of the named paths, all of them stay on Windows. For a folder in another
  distribution, the agent has to write the path below `\\wsl.localhost`, so the message about a missing folder names
  the distribution.
- **The name of the share:** Windows calls it `\\wsl.localhost` since build 21354, and Windows 10 knows only `\\wsl$`. The pantry
  reads both names and builds the one that fits the build number
  ([issue 133](https://github.com/markur4/ltcook-pantry/issues/133)). Windows 10 itself was not at hand for a test.
- **Only the pantry's own tools:** An agent's other commands still pass through `wsl.exe`,
  where quotes, variables and several lines often break
  ([issue 56](https://github.com/markur4/ltcook-pantry/issues/56)). A desktop session
  [inside WSL](How-To-User-Guides.md#run-a-session-inside-wsl) avoids that, and the pantry
  loaded there in a test. A command of ten lines with quotes, variables and pipes ran on the
  first attempt. The pantry therefore recommends that route and adds no tool that runs
  scripts. A session that has to run on Windows may still need to write such a command to
  a file first.

#### Keep one helper running inside WSL

- **Context:** From Windows, every start of `wsl.exe` took about 200 ms, and a single
  Deliver call runs a dozen Git commands one after another. In the session logs of one
  computer, 267 of 269 pantry calls came from Windows.
- **Decision:** The first command starts one small Node.js program inside the distribution,
  and every command goes through it. The server sends it as text with `node --eval`, so
  nothing is installed in WSL. Each line of JSON is one command or one answer.
- **Same behavior:** The helper starts what `wsl.exe --exec` started: `timeout` for
  the time limit and `env` for the folder and the variables. Exit codes and messages stay
  the same. As with `wsl.exe`, a program that the command leaves in the background does not
  hold up the answer, which then comes 0.2 s after the command ends.
- **When it ends:** After 60 seconds without work, because it would keep WSL running, and
  when the server ends. A command that still runs then finishes, at the latest at its time
  limit. If the helper itself dies, the running commands fail with an error, so a tool that
  was changing something answers `unknown`. The next command starts a new helper.
- **One per server:** The helper belongs to the server process that started it. Each of the
  [four servers](#give-each-tool-family-an-mcp-server-of-its-own) that runs commands keeps its
  own.
- **Without it:** If Node.js is missing inside WSL or does not start within 10 s, the server
  starts `wsl.exe` for each command as before, and does not try the helper again until it
  restarts.
- **Evidence:** The same calls on one computer, before and after. All but the last two use
  a small repository with a local remote.

  | From Windows, for a repository in WSL | Before | After |
  | --- | --- | --- |
  | Status, 14 commands | 2.8 s | 0.04 s |
  | Commit, 14 commands | 3.1 s | 0.06 s |
  | Push, 12 commands | 2.6 s | 0.04 s |
  | First call, which also asks for the `PATH` and starts the helper | 2.4 s | 0.6 s |
  | Session start, which also asks GitHub | 2.9 s | 1.4 s |
  | Status of a named pull request, mostly waiting for GitHub | 3.1 s | 1.6 s |

- **Alternatives:** Only recommending sessions inside WSL. They are as fast without a
  helper, but most sessions ran on Windows. Running the whole server inside WSL, which
  would need a translation of every Windows path in inputs and answers. Joining several
  Git commands into one shell script per call, which mixes shell text into every tool.
- **Limits:** The tests run the real helper on Linux with a script in place of `wsl.exe`.
  Windows itself is tried by hand.

#### Use the interactive shell's PATH for every command

- **Context:** `wsl.exe --exec` starts no shell. Programs that a start-up file
  puts on the `PATH`, such as `gh` and `just` from Homebrew, were not found. Git
  hooks that call such programs failed for the same reason.
- **Decision:** Once per server process and place, ask the user's login shell for
  its `PATH` and give it to every command. The shell is started interactively,
  because most users extend the `PATH` in the interactive start-up file. Native
  Windows is the exception: its commands keep the Windows `PATH`, because Windows
  has no start-up file that extends it.
- **Rationale:** Commands behave as they do in the user's terminal, and no machine
  needs configuring. There is no setting.
- **Alternatives:** A configured list of directories. Resolving only `git` and `gh`
  to absolute paths. Probing well-known directories.
- **Trade-offs:** The start-up files run once per server process and once per
  session start. A start-up file that hangs costs up to 10 s once. The pantry then
  keeps the inherited `PATH` and says so when a program is missing.
- **Exception:** The program for the hint after a search tries the inherited `PATH` first, because the agent waits for it and it needs only
  Git ([issue 157](https://github.com/markur4/ltcook-pantry/issues/157)).
- **Evidence:** From Windows the lookup takes about 0.5 s. Before it, only `git` was
  found in WSL. After it, `gh`, `just`, `rg` and `jq` are found too, and
  `git_deliver_status` shows the pull request.

#### Never start a program from the opened repository

- **Context:** Windows looks for a program in the working directory before it looks
  on the `PATH`. The pantry runs `just` in the opened repository when a session
  starts, and `git` and `gh` when a Deliver tool runs. A repository could bring its own
  `just.exe` and have it run.
- **Decision:** The server sets `NoDefaultCurrentDirectoryInExePath` for itself on
  Windows. Windows then looks only on the `PATH`. The programs that the server
  starts inherit the variable.
- **Rationale:** One variable covers every program. Listing dev routines promises to
  run no code of the repository.
- **Alternatives:** Resolving each program to an absolute path before it starts.
  Relying on the harness, which not every harness justifies.
- **Limit:** The harness itself starts `node` for the server and the session-start hook.
  Where it looks for `node` is decided before the server runs.
- **Evidence:** Tried on Windows with a harmless `just.exe` and `git.exe` in a folder and
  the variable removed from the environment. Version 0.8.0 started the first at session
  start and the second for `git_deliver_status`. This version starts neither. The test
  suite runs on Linux and cannot cover this.

### The overview and the dev routines

#### Show the repository and its environment in one overview

- **Context:** The pantry first had a list of dev routines and nothing else. LTCook's tool
  `ltcook_ried` also showed programs, variables and folders. These parts were left out, with
  the argument that hardly any recorded call failed because a program was missing. That
  argument was worthless: the logs came from one computer on which all these programs are
  installed. The pantry serves other computers and other agents too.
- **Decision:** One tool, `repo_env_overview`, replaces `dev_routines_list` and loses none of
  its features. The session-start hook prints the same text.
- **System:** Codex does not always notice that it works inside WSL. The overview therefore
  names the system first. The instructions of the `pantry` server name WSL too, because a harness can show
  them without running the hook. This line is the only part of the instructions that depends
  on the computer.
- **Programs:** A fixed list of about 30 names, without versions. A version would mean
  starting each program. The missing ones are named too, because that is what an agent does
  not expect.
- **Variables:** Names and files, never values. The names of the variables that an agent
  needs to run a program are useful, and a value in the context would be a leaked secret. The
  values stay inside the function that reads the names. A test puts secrets of several forms
  into such files, also over several lines, and looks for them in the answer. The commands of
  `.envrc` can carry a secret as an argument too. An argument is therefore shown only when it
  is a known environment such as `uv`, or a path that exists in the repository. The quotes and
  brackets of `.envrc` are followed as Bash reads them, so that no line of a long value counts
  as a command. Programs that read `.env` as a list of settings and Bash see different names
  when a quote opens inside a word. A name that only one of them sees is left out, and the
  overview says how many. After a text such as `NOTE=it's hot`, this can be every name up to the
  next quote. A pipe is not read, because a password manager serves `.env` that way and
  would ask for an approval at every session start.
- **Evidence for the variables:** `bun evals/overview-variables/compare.ts` writes random
  scripts with quotes, expansions, brackets, comments, heredocs and Windows line endings, and
  compares the listed names with those that real Bash sets. In 240,000 scripts, of which about
  28,000 were valid, none of the 29,000 listed names came from a value. About 4 % of the names
  were missing. The comparison leaves out pipes and `&&`, and it cannot prove that no other
  form exists.
- **Documents:** File names with headings of the first two levels, read by the code that
  `file_inspect` already has. On Haiku 5.5 a rule that stood only in a document was followed
  in 35 of 35 runs, and in 22 of 35 without the pantry ([results](../evals/RESULTS.md#repository-overview-2026-12-16)).
- **Every part is on by default.** `PANTRY_OVERVIEW_SKIP` switches parts off. An agent that
  lacks a fact does not know that it could switch it on.
- **An agent can ask for single parts.** `parts` names them, and each then gets more room. The
  variable and the input answer two questions: the variable says what every session starts
  with, before an agent can ask, and `parts` says what an agent needs now. A part that is asked
  for is therefore shown although the variable switches it off. `state` is not shown unasked,
  because it waits for the remote. A part that has nothing to show says so, so that silence
  never looks like an answer.
- **Length:** The hook has 10,000 characters in Claude Code, and the overview gets 7,000 of
  them. The headings go first, because the file names alone still lead to a document.
- **Alternatives:** A tool for each part, which would add five descriptions to every session.
  Only the hook without a tool, which leaves out every harness without the hook.
- **Trade-offs:** In the 36 repositories tried, the overview without the repository state had
  about 500 to 6,900 characters, mostly 1,400 to 5,800, and took 0.4 to 0.7 s in WSL. The
  context pays for it at each session start and compaction.
- **Limits:** The benefit of the system line, the programs and the variables is not measured.
  Codex has not been tried with the hook, and it runs a plugin's hooks only after the user
  trusts them. Without that trust, an agent in Codex has to ask for the overview and for the
  state of the repository. `.env` files in other subfolders are not listed. macOS is not tried.

#### Show the repository's dev routines unasked

- **Context:** An agent has no memory of earlier sessions. It writes a new script
  for a job that a `just` recipe already does, unless something shows it the
  recipes. A tool alone does not help, because calling it is the step agents skip.
- **Decision:** A session-start hook prints the list into the context when a session
  starts, resumes, is cleared or is compacted. `repo_env_overview` returns it on request.
- **Sources:** `just` recipes, the `scripts` of `package.json` in the root and in
  the folders of `just` modules, the commands and tasks in `pyproject.toml`, the files in
  `agents/dev/`, and those in folders such as `scripts/` and `tools/`.
- **Script folders:** They also hold files that nobody should start. A file there is listed
  only when it looks made to be started: it begins with `#!`, has a main block in Python, or
  exports nothing in JavaScript. Tests, and scripts that a recipe or a package script already starts, are left out.
- **Rationale for the hook:** Its limit of 10,000 characters and its firing after
  compaction are documented. The limit of server instructions was not documented then. It is
  4,096 characters per server ([decision](#give-each-tool-family-an-mcp-server-of-its-own)).
- **Trade-offs:** The hook serves Claude Code only. Other harnesses get the tool
  and the instructions. For LTCook the list costs about 3,400 characters per
  session start and compaction. In a small repository the list raised the score
  without raising the cost ([results](../evals/RESULTS.md)).
- **Evidence:** Claude Code 2.1.345 on Windows loaded the plugin, started the hook
  without a shell and received the list for a repository in WSL. From Windows the
  command takes about 0.7 s for LTCook and 0.1 s for a folder without dev routines.

#### Show the state of the repository at session start

- **Context:** Several agents work in the same repositories at once. An agent that starts
  in an outdated checkout searches and edits old files, and nothing tells it so.
- **Evidence for the need:** In the author's session logs, agents looked at the local Git
  state before their first edit in 36 of 38 sessions. Only 17 ran something that can
  reveal an outdated checkout, such as `git fetch`. All of them had listed files, so the
  state has no folder map. The logs do not show how often an outdated checkout did harm.
- **Decision:** The session-start hook prints the distance from the remote, the worktrees,
  the three open pull requests that were updated last, and the busy Claude Code sessions.
  `repo_env_overview` shows the same text again with `parts: ["state"]`.
- **Refresh on request:** The first version had no tool for the state. It told the agent to
  check again, and no tool could do that: `git_deliver_status` knows one branch and no other
  agent. The heading now names the call.
- **The session that asks:** It is busy too, and must not appear as another agent. The hook
  receives the session's ID. The tool does not, and the ID changes with `/clear`, so the tool
  leaves out the session whose process has started it.
- **Marked as read-only:** The tool changes no file of the checkout. `state` updates the
  remote-tracking branches that it compares, as the hook does at every session start without
  asking. An approval for each look would keep agents from looking. The description says what the
  fetch changes, because a harness may skip its question for a tool with this mark. The owner confirmed
  this on 2026-12-21 ([issue 153](https://github.com/markur4/ltcook-pantry/issues/153)).
- **Ask first, then fetch:** The hook first asks the remote for the newest commit of each
  branch, which took 0.8 s for a repository of 280 MB. It then fetches only the branches that
  it compares, for at most 5 s. In that repository the fetch of `main` alone took 25 s, so no
  sensible limit is long enough. The first version fetched at once, ran out of time, and then
  said "up to date" for a checkout that was 56 commits behind. The text now says "behind" and
  tells the agent to run `git fetch`.
- **Fetch with the GitHub CLI's login:** A hook has nobody to ask, and an SSH key may wait
  for an approval at every session start. The pull requests need that login anyway. A
  remote outside GitHub is not fetched, and the text says so. The fetch leaves `FETCH_HEAD`
  alone, because another agent may be about to merge it.
- **Busy agents:** Claude Code keeps a file per open session with its name, folder and
  status. No documentation of these files was found, so a new version can end this part, and
  only this part. Busy sessions are listed, up to six, because the folder misleads: each of
  13 open sessions named the same repository, and several of them worked in another. The
  WSL side is read only when the repository or the hook runs in WSL, so a Windows session
  in a Windows repository does not list WSL sessions. Covering that case would
  ask WSL at every session start, which is not built.
- **A part that fails says so** in one line, such as "The worktrees could not be read", with the reason when Git or GitHub gave
  one for agents. Left out without a word, the part made an agent believe that there was nothing to know
  ([issue 135](https://github.com/markur4/ltcook-pantry/issues/135)). A part with nothing to say stays silent, as in a new
  repository without a commit.
- **Titles from outside:** Anyone can open a pull request in a public repository. Its title
  would enter every session without being asked for, so it is shown only for owners,
  members and collaborators.
- **Alternatives:** Only a tool on request, which an agent calls only when it already suspects
  something. Codex sessions from their log files, left out until somebody misses them.
- **Trade-offs:** The text has about 1,000 to 1,900 characters in the repositories tried,
  per session start and compaction. The hook takes about 1 to 1.5 s in WSL, and about as
  long from Windows since the [helper inside WSL](#keep-one-helper-running-inside-wsl).
- **Limits:** The effect on an agent's work is not measured. The eval sandbox blocks `git`.

#### List the root's dev routines in a subfolder too

- **Context:** A session can start below the root of a checkout. It got only the dev
  routines of that folder, which usually has none.
- **Decision:** The list shows the session folder's own dev routines first, then
  those of the root, and all paths in it start at the root. The root is the nearest
  folder above with a `.git` entry. A folder outside Git behaves as before.
- **Alternative:** Walking up to the nearest justfile, as `just` does. Outside a
  checkout that file can belong to another project.
- **Trade-offs:** Folders between the session folder and the root are not listed. When
  the session folder is also a `just` module of the root, its recipes appear twice,
  each time with a command that works.

#### Start dev routines with the shell, not with a tool

- **Context:** A repository in WSL needs another command than one on the same system.
  [Issue 8](https://github.com/markur4/ltcook-pantry/issues/8) asked for either a
  tested command in the list or a tool that runs a dev routine.
- **Decision:** The list names the command, and no tool runs it. From Windows the
  command worked in PowerShell and in Git Bash.
- **Rationale:** The shell tool already has permission rules, background runs and live
  output. A tool would have to repeat them.

#### Call them dev routines

- **Context:** The list first called its entries dev workflows. "Workflow" also
  names how agents work, Claude Code's Workflow scripts and GitHub Actions.
- **Decision:** A command that a repository keeps for a recurring job is a dev routine, such
  as a `just` recipe, a package script or a script in `agents/dev/`. A routine is a fixed
  sequence that is run again and again. In programming, a routine is called by its name.
- **Alternatives:** Task, which already means assigned work. Recipe, which belongs
  to `just` alone. Command, script and runbook.
- **Trade-off:** The tools that define the entries call them recipes and scripts,
  so the word is new to a reader. The list explains it by showing recipes and
  scripts under the heading.

#### Format `just --list` and parse no justfile

- **Decision:** Call `just --list --list-submodules --no-dotenv --color never`,
  remove the padding, and shorten by rule. When the list gets too long, the comments go
  first, then the parameters, so that each group keeps its names on one line.
- **Rationale:** `just` knows its own files best, hides private recipes and
  resolves modules. Listing runs no recipe, no backtick and no `shell()` call, and
  it leaves `.env` unread. LTCook's provider parses the files itself, stops at 40
  items and omits comments.
- **Complete names:** A recipe in a module is listed as `data weigh`, also when the
  list is shortened. `just` prints `weigh` indented below `data:`, and agents left
  the module out when they called it. With complete names the agent ran the recipe in
  14 of 15 runs, up from 8 of 15 before the change ([results](../evals/RESULTS.md)).
  The list grows by the name of the module for each of its recipes.
- **The file of a module:** Its heading names the file, for example
  `data: (data/justfile)`, because agents searched the root justfile for a module's
  recipe. With the file name, 2 of 15 runs looked only there first, down from 10 of 15
  ([results](../evals/RESULTS.md)). The file comes from `just --dump --dump-format json`,
  which runs nothing either. An older `just` does not name it, and the heading then stays as it was. A
  recipe from an `import` cannot be traced to its file.
- **Unknown is not empty:** A source that cannot be read is listed as unknown with
  its reason. A missing `just` must not look like a repository without recipes.
- **Trade-offs:** The text format belongs to `just` and may change between
  versions. A test reads a real justfile to notice that. Makefile targets are left
  out, because listing them reliably means running `make`.

### Tracing code with `code_trace`

#### Leave the file outline and Locate to Claude Code's own search

> [!NOTE]
> Taken back in version 0.28.0: `file_inspect` lists code, and `code_trace`
> [finds names](#trace-a-name-with-one-tool-and-list-code-in-file_inspect). The measurements below stay valid for what they compared.

- **Context:** LTCook has a tool that returns the signatures in a file, and one that
  finds a symbol in the text of a repository.
  [Issue 10](https://github.com/markur4/ltcook-pantry/issues/10) and
  [issue 12](https://github.com/markur4/ltcook-pantry/issues/12) asked for a comparison
  before either is ported.
- **Decision:** Port neither. A
  [guide](How-To-User-Guides.md#add-a-language-server-for-common-names) names language
  plugins for the case that text search handles badly.
- **Outline:** Plain search with one pattern per language returned less than LTCook's
  outline for every file, and with line numbers, which the outline lacks. Three kinds
  of files come back whole from the outline. The shares are of the file's characters:

| File | Characters | LTCook's outline | Plain search | Language server |
| --- | --- | --- | --- | --- |
| TypeScript service | 14,626 | 24 % | 8 % | 58 % |
| React component | 18,402 | 9 % | 3 % | 28 % |
| Python module | 16,494 | 12 % | 3 % | 11 % |
| Shell script | 13,693 | 8 % | 2 % | not tried |
| `justfile` | 32,252 | whole file | 3 % | not tried |
| Markdown | 71,204 | whole file | 1 % | not tried |
| TOML | 2,680 | whole file | 14 % | not tried |

- **Locate:** For four distinctive names, plain search and the language server found the
  same 53 places. For the name `get`, plain search found 458 places, and 4 of them were
  real. LTCook's Locate takes its labels from a text search too
  ([issue 12](https://github.com/markur4/ltcook-pantry/issues/12)), so the same problem is
  expected there. Locate itself was not run on these names. A language server does not
  have the problem.
- **TypeScript 7:** Anthropic's TypeScript plugin starts `typescript-language-server`,
  which needs the `tsserver` program. TypeScript 7 no longer ships it. With TypeScript
  5.9.3 in its place, the server found 1 of 16 and 3 of 31 references in LTCook.
  TypeScript 7's own server, `tsc --lsp --stdio`, found all of them.
- **Limits:** The sample is small: seven files and five names from repositories of one
  author. The answers of the language servers count as the truth. No model took part, so
  this shows what a search returns and not how well an agent uses it. A smaller result also says less: the search shows only the first line
  of a long signature. The language servers were asked directly and not through Claude
  Code's LSP tool.

#### Leave Trace to Claude Code's own search

> [!NOTE]
> Taken back in version 0.28.0 by [`code_trace`](#trace-a-name-with-one-tool-and-list-code-in-file_inspect). The comparison below used a small new tool
> instead of LTCook's Trace, a fixture of 22 files and only Haiku 5.5.

- **Context:** LTCook's Locate collects the deciding lines for several leads in one call
  ([issue 11](https://github.com/markur4/ltcook-pantry/issues/11)). The question was
  whether such a tool saves an agent turns or cost against `grep` and Read.
- **Decision:** Do not port it. A version for the pantry, `repo_trace`, lost the
  comparison whose rule was set before the runs. Its code and the cases are in the
  history at commit `b10e163` and not in `main`.
- **What was tried:** `repo_trace` took up to five leads (an exact name, literal text or
  a pattern) and searched them with `git grep` where the repository lives. It put
  definitions and code outside the tests first, listed generated and lock files only,
  and returned the lines around the best hits with their ranges, in at most 10,000
  characters.
- **The rule:** ship it when the arm with the pantry answers at least as many questions
  correctly and has a lower median cost or fewer turns.
- **Result:** both arms answered all six questions. With the pantry, the median was 7.5
  turns and 0.75 ct, without it 6.5 turns and 0.68 ct
  ([results](../evals/RESULTS.md#trace-on-haiku-55-2026-12-15)). Haiku 5.5 called Trace in
  2 of 6 runs, and these two saved no turn: Claude Code loads MCP tools on demand, so
  each spent a turn on loading it first. In the other runs, plain search took one to
  seven Bash calls and found the file each time.
- **Limits:** Only 6 of 10 questions ran, because a run cost about 0.7 ct and the budget
  was 10 ct, and each ran once per arm. The arm with the pantry also carries the other
  pantry tools, so part of its extra cost is theirs. The fixture has 22 source and test
  files, and only Haiku 5.5 was asked. Trace may still help in a large repository or
  with a model that prefers it; that would need a new comparison.

#### Trace a name with one tool, and list code in `file_inspect`

- **Context:** Reading and searching code fill most of an agent's context. In the owner's session
  logs, reading made up 35 % of the tool output in Codex and 45 % in Claude Code, and searching
  37 % and 10 %. LTCook had an outline, Locate and Trace for this. The pantry had left them out
  after two small comparisons, and the owner wanted them back.
- **Decision:** `file_inspect` lists what a source file or a folder declares, and returns single
  functions. `code_trace` joins Locate, Trace and the pantry's unreleased `code_search`: it shows
  where a name is defined and used, follows calls over several steps, and finds code by a question.
- **What the old tools lacked:** In LTCook's logs, 95 of 199 Trace leads were cut off, and agents
  searched a cut-off name again in 31 % of the cases, against 17 % for a complete one. Trace followed
  calls only in JavaScript and TypeScript. So the new list is complete, names the function around
  each call, and follows Python too.
- **One tool for both:** Locate and Trace answered the same question at different depths. Two tools
  would make the agent choose between them.
- **What is new and what is LTCook's:** The reader of a file's structure and the text of the answers are
  new code. LTCook's reader started at one place and followed it downwards, and a list of all callers
  needs every name of a file. From LTCook come the parser for JavaScript and TypeScript, the rules
  from an import to its file, the rules for tests and changed files, and the test cases.
- **What differs from LTCook:**

| LTCook | Pantry |
| --- | --- |
| Outline through the program `brief`, at most 12 files of 32 KB each, without lines | Every file of a folder, with lines. Parsers for JavaScript, TypeScript and Python. The other languages are read by their lines, which is less exact |
| Locate: up to four names, three places per kind | Up to eight names, every place |
| Modes `hybrid`, `semantic`, `exact`, `literal` and `regex` | `names`, `question`, or `lines` alone for a regular expression |
| Four fields to include or exclude lines, two for plain text and two for regular expressions | `lines`, where `!` leaves out. All are regular expressions of the same engine, RE2, so a dot is written as `\.` |
| At most 8 results, or as many as the question asks for | Every place, or at most `limit` in each list. An answer still has a fixed size. What does not fit loses its text first, and then shows only the number of lines for each file or folder |
| A connection is an import, a re-export, a wrapper, a call or a shared text | A wrapper is shown as a call, and a shared text as the list of its places |
| Folders such as `dist` and `node_modules`, and files that often hold secrets, are left out | What Git ignores is not read. Otherwise the lines of such a folder are counted, except for `build`, `target` and `coverage`, which are read. Files with secrets are searched for exact names only, and show line numbers without text |
| Refuses an answer when a file changes during the call | Reads all files at once, and does not check again |
| Marks in the data for what is missing: search cut off, connection not found, deadline, filter too expensive | Sentences in the answer for what was shortened, left out or could not be read |
| A report with the number of paths and places that a filter rejected | The number of lines that the filter leaves out |
| After a description, a second search for the first name it found, and the way to the next places | [A short choice](#answer-a-question-with-a-short-choice-of-functions), from which the agent asks for a name |
| Locate opens the code around a line | `file_inspect` with `around` |
| Trace shows the code of every place | The code of the definition, and that of the callers on request |
| Up to three steps down, in JavaScript and TypeScript | Up to eight steps up or down, also in Python |
| Structured data | Text. A program can no longer read the fields |
| A deadline of 15 seconds, then a partial answer | No deadline for names. A question waits 3 seconds for the search by meaning |
| `code_search` always showed places that avoid the name | Only when `question` is given too |

- **In view from the start:** Claude Code loads the description of most tools only when it looks for
  them. `code_trace` asks with `anthropic/alwaysLoad` to be shown at once, because it replaces Grep, which
  is always there. This costs about 2,700 characters in every session.
- **Evidence:** On five questions about two public repositories, Claude Opus 5.5 chose the tools in 24
  of 25 runs. With a shell it needed 9.5 turns instead of 13.4 and read a third less, without a shell 9.5
  instead of 17.1 and about half. Every answer was complete, with and without them
  ([results](../evals/RESULTS.md#code_trace-and-code-in-file_inspect-2026-12-16)).
  Compared with TypeScript's own language service on 400 declarations of LTCook Classic, the
  answers held all 1,808 references: 1,641 as certain, 153 as uncertain, and 14 under another thing of the same name.
- **Trade-off:** The two parsers add about 790 KB to the server, and RE2 about 150 KB.
- **Where it does not help:** When the name is unknown, the agent read as much as without the tool.
  For the exports of one folder, a single search in the shell was as good, and the agent chose `file_inspect` for it in only 4 of 7 runs, which the
  [complete list](#list-everything-that-a-folder-declares) changed. For a list of files to rename,
  Opus mostly chose Grep.
- **Limits:** One model, five questions, and two or three runs each. No comparison with a
  compiler exists for Python or for the languages without a parser.
- **Compared with `brief`:** In 12 Rust files, `file_inspect` named all 177 functions and types, and `brief`
  173. In 24 shell scripts it was 15 and 14 of 15. `brief` returned 65 % of the Rust text and gives no
  line numbers. In C++, the reader without a parser takes some lines for declarations that are none.
- **Alternatives:** A language server is exact, but it needs a program per language and did not work with
  TypeScript 7. A database of the repository, as code search services keep it, would have to follow every
  edit. In LTCook Classic, reading the files at each call took 0.2 seconds for a rare name, 1.1 for `get`,
  and 4 seconds for eight steps.
- **Agreed by the owner** on 2026-12-16: the differences in the table, after RE2 and the limit had
  come back. Until version 0.30.0, the four best places for a question showed who calls them and what they
  call.

#### Answer a question with a short choice of functions

- **Context:** With only a `question`, `code_trace` showed one place for each of 22 files. The first eight
  came with up to four lines of their text, and four of them with their callers and calls. Agents opened
  the files anyway and were not faster with it
  ([issue 84](https://github.com/markur4/ltcook-pantry/issues/84)).
- **Decision:** The answer is a choice, with one line for each place: 15 functions of the code, also
  several of one file, and then 8 sections of documents and 5 tests or examples. The agent calls the tool
  again with a name from it.
- **Why not more code at once:** In 180 past commits, with the message as the question, a function that the
  commit changed stood in the first place in 23 % and among the first 15 in 73 %. Code for the first few places
  would mostly be the wrong code.
- **Each function is ranked on its own.** The version before ranked blocks of up to 60 lines and kept the best
  one of each file. It listed a right place for 52 % of the same commits. In four repositories that nobody
  had used while building this, the share rose from 56 % to 74 %
  ([results](../evals/RESULTS.md#code_trace-with-only-a-question-2026-12-16)).
- **Lists of their own for documents and tests:** Both repeat the words of a question. In one list with the
  code they pushed it down, and tests that came after all code were nearly never seen.
- **Words count twice as much as ColGREP.** On 94 described functions the weight made hardly a difference. On
  21 commits, a right place was among the first five in 71 % of the cases. With a place from each ranking in
  turn, as before, it was in 38 %.
- **Calls with names keep their ranking.** In a test with renames, the ranking by functions found 10 to 11 of
  21 files, and the one by blocks 12 to 13.
- **What the answer no longer shows:** the lines of each place, the callers and calls of the best four, and
  the names of further files. The second call shows the code, the callers and the calls of the function that
  the agent chose.
- **With agents, no gain over the answer before:** Haiku 5.5, told to start with a question, needed about as many
  turns with both answers and a third fewer than without the pantry. Untold, it asked version 0.31.0 only a question in
  1 of 22 runs
  ([results](../evals/RESULTS.md#code_trace-with-only-a-question-with-agents-2026-12-16)).
- **The server instructions begin with the advice to ask first:** At the end of a long paragraph, 1 of 8 agents followed
  it. As a line of its own at the top, 8 of 8 did, in a test that still kept the old sentence
  ([results](../evals/RESULTS.md#a-line-that-tells-agents-to-ask-first-2026-12-16)).
- **Untold, agents now ask and save work:** With version 0.45.0, all 12 agents that were asked where a change belongs began
  with `code_trace`, without a word about it in the prompt. They were right in 10 of 12 questions against 11 of 12
  without the pantry, with 18 % fewer turns and 60 % less text ([results](../evals/RESULTS.md#three-reading-tasks-with-agents-2026-12-20)).
- **Limits:** Only one model was tested, with one run for each question, and only with tasks that look for code. A
  commit message is not a question that somebody asked, and a function that a commit changed is not
  the only right one.

#### Index with four workers, or on a graphics card

- **Context:** ColGREP needed 4 to 6 minutes for the first index of each of three repositories with 4,100 to 10,000
  pieces, because the pantry allowed it one worker. Its own setting starts one for each core, up to 16, and each one
  needs memory.
- **Decision:** Four workers. On the processor they needed 5.5 seconds instead of 13 for the same 296 pieces, and 1.6
  instead of 1.1 GB. Eight needed 4.5 seconds and 2.2 GB. The owner chose four on 2026-12-17 to save memory
  ([results](../evals/RESULTS.md#workers-and-batches-for-the-index-2026-12-16)).
- **An NVIDIA card comes first.** If `nvidia-smi` names one, the pantry tells ColGREP to use it, and ColGREP then takes
  batches of 64. If that fails, the processor indexes, and the card is not tried again until the server restarts.
- **Four workers on the card too,** although ColGREP advises one there. All repositories share one settings file, so a
  number only for the card could reach an index that runs on the processor.
- **No larger batches on the processor:** There, ColGREP takes one piece at a time. With one worker, batches of 4 needed 28
  seconds and batches of 16 needed 55.
- **Limits:** The card was tested only with a stand-in, because no computer with one was at hand. A Mac keeps one worker,
  which ColGREP advises for Apple's acceleration. For the index, ColGREP names no support for cards from Intel or AMD
  on Linux.

#### Return whole code for parts that an agent chose

- **Context:** In 50 recorded questions, agents mostly asked how something works from end to end, and already
  knew some names. `code_trace` described each name on its own, and showed at most 6,000 characters of code
  for all of them. The agents then read the files
  ([issue 90](https://github.com/markur4/ltcook-pantry/issues/90)).
- **Decision:** With `code: "whole"`, the answer is the uncut code of up to 20 names and their callers and
  calls. With a question, it also lists the functions around them. The agent chooses from the list and asks
  once more in the same form.
- **The owner decided to keep it** on 2026-12-16, although it saved nothing certain in the test
  ([results](../evals/RESULTS.md#whole-code-for-names-that-an-agent-knows-2026-12-16)). It counts as a first
  step: agents chose the tool more often and used the second call.
- **A later test showed the gain:** With version 0.45.0 and without a word about the tool in the prompt, all 12 agents
  that explained how three named parts work together began with `code_trace`. They needed 45 % fewer turns and 61 % less
  text than without the pantry, and their answers held 78 % of the expected facts against 67 % ([results](../evals/RESULTS.md#three-reading-tasks-with-agents-2026-12-20)).
- **Why not a map:** A first draft answered with a map of the parts and excerpts. Only 1 of 17 agents
  followed its advice to ask again, and they read the same files afterwards. Agents want code that they can
  read in one go.
- **A text joins through its function:** An exact text in `names`, such as a message, stands for the functions that contain it,
  so that the calls that join it to the other parts are shown too. A text that only tests contain joins nothing, because
  tests are no callers here. Before version 0.45.2 it was shown, but not joined
  ([issue 137](https://github.com/markur4/ltcook-pantry/issues/137)).
- **An addition, and no change:** Every call without `code: "whole"` gives the same answer as before. In
  particular, `names` with a `question` still searches for places under other words.
- **The list is in every answer to a question.** In the test it came only with the first call, and 14 of 30 agents
  never saw it, because they asked for whole code at once.
- **Ranked by words alone**, without ColGREP, so that the answer needs no index and no model.
- **A hint after a search:** After Grep, or after `grep`, `rg` or `git grep` in a shell, a hook of Claude Code
  looks whether the pattern has two or more compound names, such as `saveOrder`, that the repository declares.
  Everyday words such as `open` do not count and are not named. In a shell command, only quoted text counts. If it finds them, it adds one line that shows
  the call. In the test, all 5 agents that saw the line called the tool next. It comes once in a session,
  and never after a call of `code_trace`, because an agent that passed it by once would only lose room with a
  second one.
- **The agent waits for the hint:** In the background (`async` in `hooks.json`), the hook would cost no time, but the hint then arrives
  when the agent has already chosen its next step. Of 17 agents that were asked to explain how three functions work together, 13
  followed the waiting hint at once and none the one from the background, as none did without a hint
  ([results](../evals/RESULTS.md#the-hint-from-the-background-2026-12-17)).
- **A small program gives the hint:** `plugin/server/search-hint.mjs` holds only what the hint needs. Every search in Claude Code waits
  about 75 milliseconds for it in place of 165 with the whole server, and Node.js alone takes about 50
  ([issue 124](https://github.com/markur4/ltcook-pantry/issues/124)). The server still knows the command under its old name.
- **The hint does as little as it can** ([issue 157](https://github.com/markur4/ltcook-pantry/issues/157)). It runs Git with the inherited
  `PATH` and asks the user's shell only when Git is not there, because starting that shell took more than half of its time. It reads only
  the files that hold the names, and looks into the record of the session only when it has something to say. It checks its
  input by hand and loads the parsers late.
- **The hint follows the command:** It looks in the repository in which the search ran, also after a `cd`, and names it
  as `checkout` when the session was opened in another one. From Windows it reads what `wsl` runs inside: the text
  after `-c`, a script, or the words after `--`. In two days of recorded sessions on one Windows computer, 755 of 818 shell
  calls with a search went through `wsl`. In a
  [replay](../evals/RESULTS.md#hints-for-searches-through-wsl-2026-12-17), the hint before this change looked in the wrong repository in at least 4 of 7 sessions.
- **Limits:** With two names to look up, the hook takes 0.1 to
  0.25 seconds in WSL, and 0.2 to 0.35 from Windows for a checkout in WSL
  ([measured](../evals/RESULTS.md#what-the-hint-and-several-files-cost-2026-12-21)). The hook gives up after
  4 seconds and then says so only in the log. It does not look outside of Git repositories. Codex and Pi do not get the hint.

#### List every place of a name, sorted by what it is there

- **Context:** An answer named every caller, but it only counted longer names, the other forms of an everyday
  word, and the files of more than six imports. For the term "dev workflow", which stands in 13 files, it named none. In 155 past
  renames it left out 344 of the 975 files that had to change, all for one of these three reasons.
- **Decision:** The answer lists these places too. It sorts them into symbols, prose, paths and links to
  headings, and shows all four groups.
- **Length decides, not the kind of name.** One idea was to list everything only for a term that the code does not
  declare. That sorts badly: `bridge` was declared by a field in one test, and `registry` by two fields. So
  every name gets the list while it fits. Its part is four ninths of the lists, and it gives up details before the
  callers do.
- **The kind never hides a place.** In 265 past renames, the kind hardly told what to change. Of the 202
  that had several symbols and several places in prose, 167 changed both, 25 only symbols, and 8 only prose.
- **What changed in an answer:**

| Before | Now |
| --- | --- |
| Definition, callers, uses, tests, strings and calls | The same |
| Mentions in comments and documents. Those of an everyday word were only counted | Every one, in its group |
| Each other spelling with its files and lines. Those of an everyday word were only counted | Each line in its group, with its text. Where the text does not fit, also the list by spelling as before |
| Longer names, counted | Each line in its group, and counted too where the text does not fit |
| Files that import the name, above six only their number | All of them, or as many as `limit` says |
| Web addresses, with their lines | Only counted, unless nothing else has the name |
| Other spellings in lock files, with their lines | Only counted while the text of the other lines fits. Those in other generated files are listed as before |
| `pylock.toml`, read like a file that a person wrote | Only counted, like other lock files |
| Longer words that merely contain the name, as `resorted` contains `sort`, counted | The same |

  Where the groups do not fit even with line numbers alone, the answer lists or counts these places as
  before. If some have another spelling or a longer name, it says that there are too many to show. The first line of an
  answer counts these.
- **Files that may hold secrets:** an answer says no more about them than before: the spelling and the line number,
  and nothing else of the line. For an everyday word it only counts them together with the other files.
- **Only counted:** web addresses, because a rename changed 7 of 133, and lock files, because it changed none of 2,362. Links
  to headings are listed, because a third of them changed.
- **Evidence:** In the same 155 renames, the answer now names 956 of the 975 files. For 300 ordinary functions and
  classes, the parts on definition, callers, uses and tests are the same as before, and no file is missing that stood
  there ([results](../evals/RESULTS.md#every-place-of-a-name-2026-12-16)).
- **Trade-off:** For an ordinary function or class, the median answer grows from 826 to 990 characters, and the
  mean from 1,223 to 1,598.
- **Limits:** A frequent name in many files is still only counted, and then the agent has to ask for
  one folder. A capital letter inside a word is no sure sign of a symbol, so a name such as
  `JavaScript` counts as prose unless it has backticks. No agent has used the new answer, so it is open whether renames get better.
- **Agreed by the owner** on 2026-12-16, who proposed the groups.

#### Leave files under another word to the agent

- **Context:** Some files that a rename has to change never contain the old name. In one past rename the documents said
  `Terra` and the code said `medium`, and both became `mid`. Four files said only `medium`
  ([issue 85](https://github.com/markur4/ltcook-pantry/issues/85)).
- **Decision:** `code_trace` gets nothing more for this. An agent that reads the lines with the old name has to notice the
  other word itself, and asks for it in a second call. With a `question`, the list of possible places stays as it is.
- **Evidence:** For `Terra`, version 0.51.3 shows `medium` in 5 lines of its first answer, and asking for `medium` names
  all four files. In the older tests with agents, every run of `terra` scored 1.00 with and without the pantry. In `bridge`,
  Opus 5.5 left out files that the tool had shown, so finding them was not all that was missing
  ([results](../evals/RESULTS.md#one-search-for-a-name-and-its-other-words-2026-12-15)).
- **Alternatives:**
  - _Words that often stand beside the name:_ That does not make them another name for the same thing. `High` stands as
    close to `Terra` as `medium` does.
  - _Earlier renames from the Git history:_ In eight past renames, a script looked for earlier commits that had replaced one
    of the two words by the other. It found none in six, and only traces of 3 lines and 1 line in the other two. It found all nine
    renames that were known to have happened. Two names in use side by side leave nothing to find.
  - _A list of renames kept by hand:_ It would have no entry for such names either.
- **Limits:** The other words were picked by eye, with the finished commit in view. The script misses a rename in a line that was
  rewritten too. No agent has tried a rename with the complete list of places, so it stays open whether agents choose the tool for
  one and do better with it.
- **Revisit when** an agent breaks a real rename because it missed a file under another word.
- **Agreed by the owner** on 2026-12-26.

#### Name the tests of callers with the way to them

- **Context:** An agent that changes a function wants to know which tests run it. An answer named only the tests that
  call it directly, and that was a right one for 32 % of the tested functions of one Python library and for 36 % in the Python part of an
  application. In recorded sessions, agents started 3,716 runs of chosen test files. The same answer listed evals and
  examples among the callers.
- **Decision:** The answer also names the tests that are at most three calls away, each behind the calls that lead to it.
  Those further away are counted. Evals and examples get a group of their own. Both happen without an option,
  because an agent does not ask for what it does not know.
- **Evidence:** Now it names a right test for 70 % and 88 % of the tested functions. Of the tests one call away from the function 92 % and 96 %
  really ran it, 75 % with one caller between and 59 % and 47 % with two. After that the share falls fast, so three is the limit
  ([results](../evals/RESULTS.md#tests-that-run-a-function-2026-12-17)).
- **Why the way is shown:** In a trial, a plain list of the same tests made the agents less accurate, because they
  took each test as certain. With the way, the agents can check it.
- **Why the answer says what it does not see:** Calls do not show a test that starts a command, uses a fixture or goes through a
  framework. For only 25 % and 64 % of the tested functions does the answer have every test that ran them. Before the answer said so, agents took
  the list for complete and missed most tests of a command. It also never says that a function is untested. A test had run 276 of the 475 functions
  of the library to which no call from a test leads.
- **Uncertain calls stay,** marked with `?`. In the library, tests behind such a call were right a little less
  often: 68 % in place of 78 % with one caller between, and 57 % in place of 59 % with two.
- **Tests come last when room is short.** They get only what the places of the name leave, so a caller never loses its line to a test.
- **A file that only ends like a test** is none. One module of a library was called `_distribution_test.py`, and its
  calls stood among the tests.
- **Trade-off:** The median answer is 390 to 460 characters longer in the library and the application, and as long as before in the
  pantry. The first call for a name that much of a large repository leads to takes 1.1 to 1.4 seconds in place of 0.4 to 0.8. In the trial, the agents needed 21 % fewer turns, but their lists were slightly less accurate.
- **Alternatives:** A record of what each test runs is exact, but the tests have to run for it, and it is old after the next edit. Leaving
  out the tests with two callers between would raise the share of right ones, and it would lose about 4,800 right ones in the library.
- **Limits:** Agents were tested with one small model and in two Python repositories. For TypeScript, nobody has compared the tests with a record.
- **Agreed by the owner** on 2026-12-17, who proposed both the separation and the connected tests.

#### Keep what a trace found until a file changes

- **Context:** Agents mostly ask several questions about the same code in a row, and each one searched all files
  again ([issue 119](https://github.com/markur4/ltcook-pantry/issues/119)).
- **Decision:** The server keeps what the last question found, for one checkout. Every question still reads all files
  and compares their names and texts, so a change is never missed. File times are not used, because they can stay the same.
- **Limit:** After 500 names the next question starts afresh. Nothing is dropped while an answer is written.
- **Measured:** 58 questions about two repositories got the same answers as without the cache. They took 13.1 s in place of 21.7 s, and 11.5 s in place of 17.7 s.

### Opening files with `file_inspect`

#### Explore structured files with LTCook's file explorer

- **Context:** An agent that meets a data export of 200 MB, a lock file or a long document
  cannot read it whole. Grep finds a word, but it does not show how the file is built, and
  it cannot filter, count or follow a path. `jq` and `yq` are missing on Windows. LTCook has
  an explorer for this in `ltcook_explore_file`, with about 2,800 lines and its own tests.
- **Decision:** `file_inspect` is LTCook's explorer, copied and adapted. It reads JSON, YAML,
  TOML, XML, CSV and Markdown, and JSONL is new. It shows the structure, reads exact values and
  sections, searches, filters, profiles columns and aggregates numbers. Answers are JSON with
  the path and the source lines of each value, and a `cursor` continues a long one.
- **What the pantry changes:**
  - A data file or document under 4,000 characters comes back whole when the call names only the file. An
    overview of it can be longer than the file. Code and other text have
    [a higher limit](#make-file_inspect-the-first-look-at-a-file).
  - A path may be short, as in `packages["node_modules/yaml"].version` or
    `package[name=pydantic].version`. `section` reads a Markdown section by its heading.
  - A range of lines in Markdown that goes past the end stops at the last line and names it, as for
    code. LTCook refused it, which cost agents a call, because they often guess the end. A range that begins
    after the end is still refused.
  - A path that leads nowhere is answered with the place where it stopped and what is there.
    A file that cannot be parsed is answered with the line. An overview shows short values
    and the size of the file.
    `select` and `aggregate` report such a path too, unless a filter accepted nothing, which is
    an answer. In a YAML file of several documents, a path may start with the number of its
    document, as in `[1].name`, instead of `options.document`. A text too long for one answer
    names its lines and shows its beginning.
  - YAML is read as files use it. A version line, an unknown tag or a warning of the parser is
    noted in the answer. LTCook refused such files, and those with more than 128 aliases. Now
    what the aliases expand to is limited.
  - Files above 2 MiB wait for each other. LTCook asked to try again while others were being parsed.
  - The size limits are higher. LTCook's explorer reads JSON up to 16 MiB and every other format
    up to 2 MiB, and a CSV file up to 10,000 rows.
  - A CSV query that compares or adds numbers says that the values of such a file are text, and
    how to treat a column as numbers. Without that, it found nothing and gave no reason.
  - XML may have a DOCTYPE. Nothing that it names is loaded or expanded.
- **What it loses:** LTCook opens only files of its project. `file_inspect` opens any file that
  the user can read, as Read does, because a data export often lies elsewhere. The owner
  agreed to this loss. The declared schema of the answer is gone too: a small file comes back
  as its own text, which no schema of an object describes. The Node program is no setting of the
  user any more. The pantry's server runs on Node and uses the same one, and a program that calls
  `createFileInspectTool` can name another.
- **Protection:** Each file is parsed in a process of its own, which gets the text and no path,
  none of the user's variables, and a limit for its time and its memory. A file that a parser
  cannot handle therefore ends that process and not the server. A large file is read only
  once the one before it is done, because agents call tools in parallel.
- **Measured limits:** On files made of many small values, JSON, JSONL and CSV of 200 MiB took 5 to 9
  seconds and up to 4.1 GB of memory, and XML of 100 MiB 14 seconds and 3.5 GB. YAML, TOML and
  Markdown of 20 MiB took 3 to 8 seconds and up to 4.6 GB
  ([results](../evals/RESULTS.md#file-explorer-from-ltcook-2026-12-15)). The limits follow
  from this. `bun evals/file-inspect/measure.ts` repeats the measurement.
- **Trade-off:** For one known value, a JSON answer has more characters than Grep with the right
  pattern: 312 to 968 against 44 to 359 in four tasks. The difference buys the path, the lines
  and whether the answer is complete. The built parser adds about 640 KB to the plugin.
- **Alternatives:** Plain text answers are shorter. The pantry's earlier version gave them, and
  they had no line numbers, no paging and no sign of completeness. `jq` and `yq` give short
  answers too, but they need an installation, and an agent has to know the structure first.
- **Headings:** LTCook lists the headings of a Markdown file with their lines, and the pantry
  keeps that. The pantry's earlier version named a Grep pattern for them, which returned fewer
  characters, 842 against 2,544 in one file.
- **History:** From version 0.11.0 to 0.18.0 the pantry had a smaller `file_inspect`, written
  from scratch for JSON, YAML, TOML and Markdown. Agents never called it in 145 cases, and in a
  test on four questions they answered as well and as cheaply without it
  ([results](../evals/RESULTS.md#two-unused-tools-2026-12-15)). Version 0.19.0 removed it without
  the owner's consent ([what followed](#list-every-lost-feature-before-a-port)).
- **Open:** Whether agents now choose it. The instructions name what it replaces. No session has
  been counted yet, and that test had neither huge files, XML nor CSV.

#### List everything that a folder declares

- **Context:** The list of a folder said "All they declare", but it left out every constant of fewer
  than four lines. In four repositories, 101 of 186 such lists were wrong about this. It also did
  not say whether the folder holds files without code. Agents that used the list searched for
  `^export` again and listed the files themselves. Others did not choose the tool, although the
  server instructions named it. These said "in place of reading files", but those agents
  searched with Grep.
- **Decision:** The list names the short constants, the names that a file passes on from others, and the
  other files of the folder. The instructions name the habit that the tool replaces:
  searching for `export`, `def` or `class`.
- **Short constants that are not exported are only counted.** Nobody outside the file can use them.
- **In Python, only an `__init__.py` passes names on,** and only from its own package. Every import of a
  Python file can be used from outside, so all others would be noise.
- **A file that holds secrets is named.** Its name is no secret, and `ls` shows it too. Its text stays out.
- **`ls` is not named in the instructions.** Agents used it about 17 times as often as they searched for
  declarations, and mostly want file names, for which the list is too long.
- **Evidence:** With the new instructions, 8 of 8 runs of Haiku 5.5 and 3 of 3 of Opus 5.5 listed the folder
  with the tool. With version 0.29.1, 4 of 8 runs of Haiku did
  ([results](../evals/RESULTS.md#the-complete-list-of-a-folder-2026-12-16)).
- **Where it does not help:** In the test of 2026-12-16, Haiku searched again in every run and read as much as before. On 2026-12-20, with version 0.45.0,
  it still searched again in 6 of 6 runs, but read 56 % less text than without the pantry. Its searches return whole
  signatures, which the list does not show ([results](../evals/RESULTS.md#three-reading-tasks-with-agents-2026-12-20)).
- **Parameters did not change it:** A trial listed the names of the parameters of what other files can call, such as
  `create(checkout, { branch, base, via }, …)`. Haiku 5.5 still searched again in 10 of 10 runs, as it did in 10 of 10 without
  them, although it searched less often and read 7 % less. The lists of 145 folders became 12 % longer, so the change was not
  merged. It is kept on the branch `feat/signatures-in-lists`
  ([results](../evals/RESULTS.md#parameters-in-the-list-of-a-folder-2026-12-20)).
- **A plainer promise did not change it either:** A trial ended the note with "A search for `export`, or for top-level
  functions, classes and their methods, finds nothing that is missing here." Haiku 5.5 searched again in 10 of 10 runs with
  and without it, and Sonnet 5.6 in 3 of 3 without it. The sentence was not merged
  ([results](../evals/RESULTS.md#a-sentence-that-names-the-search-which-a-list-replaces-2026-12-26)).
- **Signatures and a check did in part:** Since version 0.52.0, the list shows whole signatures, says "exported" on each line that is, and
  ends with how many lines with `export` in the text it covers. Code reads the text for this without the parser, so that a mistake of
  the parser shows. Then 6 of 12 runs of Haiku 5.5 looked again, in place of 12 of 12, and read 45 % less text. Sonnet 5.6 still looked again in 5 of 5
  runs, but read 48 % less text. The list says only what was checked, because the agents did not believe a promise
  ([results](../evals/RESULTS.md#signatures-and-a-check-in-the-list-of-a-folder-2026-12-26)).
- **Answering what agents looked for solved it:** Recordings showed that Sonnet searched for getters, `static` members, and properties
  that hold a function, and Haiku for return types. Since version 0.53.0, the list names public fields, says which kinds of methods
  there are or that there are none, and marks return types that the code does not name. Then 0 of 12 runs of Sonnet 5.6 and 4 of 12
  of Haiku 5.5 looked again. So the list says what it covers and what is absent, and never only that it is complete
  ([results](../evals/RESULTS.md#class-members-and-return-types-in-the-list-of-a-folder-2026-12-26)).
- **The price of signatures:** The lists of 152 folders became 43 % longer. Signatures go first when a list gets too long, and the
  answer then names the call that shows those of one file. The owner agreed on 2026-12-26.
- **No next call at the end of every list:** 6 of 11 runs searched again with it, so it was no better than the check. Only
  shortened lists and questions to a folder name a next call.
- **Trade-off:** The lists of 199 folders together became 23 % longer. A long list gives up the new
  parts first, so none of them lost methods or names. The instructions have 136 more characters.
- **Alternative:** Show the description from the start, as for `code_trace`. For folders the instructions were
  enough. For long files they were not, so version 0.36.0
  [does it](#make-file_inspect-the-first-look-at-a-file).
- **Limits:** Two folders, few runs, and the re-exports came after the test. In auto mode, Claude Code 2.1.332
  and later can tell the model to read files with `cat`, `sed -n` and `grep`. All 8 agents still listed the folder with
  the tool, but none of 10 used it for questions about named files
  ([results](../evals/RESULTS.md#file_inspect-in-auto-mode-2026-12-16)).
- **Agreed by the owner** on 2026-12-16.

#### Make `file_inspect` the first look at a file

- **Context:** In auto mode, agents read named files with `cat` and `sed`, and not with `file_inspect`. A first draft that reads
  several files in one call, and a command for the shell, changed nothing
  ([issue 86](https://github.com/markur4/ltcook-pantry/issues/86)). But an agent does not know how long a file is before it opens
  it, and many began with `wc -l`. The owner saw that the tool can answer this question.
- **Decision:** The instructions name the tool as the first look at any file. It gives the length in every case. Code and text
  under 12,000 characters come back whole and with line numbers, so that this first look costs no second
  call. Longer code comes back as the list of its functions.
- **Always in view:** Claude Code shows the description from the start. With the instruction alone, Opus 5.5 took the
  shell, probably because it would have had to load the tool first. This costs about 1,200 tokens in every session.
- **Any text opens,** also a `justfile` or a file without a known ending. A first look that refuses files would not be
  trusted. A file that is no text is still refused.
- **More room for functions:** A call with `names` may return about 24,000 characters, twice as many as a list. A part that
  needs less leaves the rest to the longer ones.
- **What changed:** A short code file no longer comes back as a list. `mode: "structure"` gives that list. Short text has line
  numbers now, and short data still comes back as it is.
- **Evidence:** Both runs of Opus and all five of Haiku 5.5 started with the tool, before 0 of 1 and 1 of 3. In the one
  file that Opus read with both versions, it needed 6 steps in place of 10 and read half as much
  ([results](../evals/RESULTS.md#file_inspect-as-the-first-look-at-a-long-file-2026-12-16)).
- **Limits:** Few runs and two files. Opus used the list as a map and read the functions with `sed`. In recorded sessions, agents
  chose the tool for 398 of 418 data and Markdown files, of which 314 are probably from tests of the pantry ([results](../evals/RESULTS.md#choice-of-tools-counted-again-2026-12-20)).
  Code is not counted.
- **Agreed by the owner** on 2026-12-16.

#### Search and read several files with one call of `file_inspect`

- **Context:** Agents that know which files matter search them with one `grep` pattern for each and then read around the matches with
  `sed -n`. Opus 5.5 did so in 6 steps and did not touch `file_inspect`. The tool refused a search in Markdown and in a
  `justfile`. The owner asked for a tool that leaves agents no reason to go elsewhere.
- **Decision:** `match` is a search in code, documents, other text and folders. It returns every line that matches, and the whole
  function or section around it while there is room. When there is not, the lines stay, and at last their numbers and how many
  more there are, so the answer never hides a match without saying so.
- **The short form** `path:name`, `path:10-40`, `path#Section` and `path?pattern` names the part of each file in a list. It is shorter
  than an object for each file, and agents know most of it from error messages and links. A file whose name
  holds such a character is found first.
- **`question`** ranks the functions and sections of the named files by shared words, as `code_trace` does without its model. It is
  for an agent that knows the files and no pattern.
- **No options of ripgrep.** The pantry searches with RE2 itself. Some options of ripgrep start programs, and ripgrep is
  not installed everywhere. The search ignores case, because agents mix `TTL` and `expire` in one pattern.
- **The border to `code_trace`:** It follows a name through the whole repository. `file_inspect` works in the files and folders
  that the agent names.
- **The name stays.** `file_grep` was considered. It fits the search only, and not opening files, listing functions or
  reading data.
- **The hint** after a shell command gives the fitting call once in a session. The hook starts after a search and, since version
  0.48.0, after every command that reads files: `cat`, `head`, `sed` and `wc`. Before, it saw the first three only through `wsl`, so 5 of
  47 sessions recorded before the hint existed would have missed it. The agent waits about 0.08 seconds for it each time, which makes 0.4 seconds in
  an average session ([count](../evals/RESULTS.md#sessions-that-miss-the-hint-after-reading-files-2026-12-21)).
- **What changed:** `match` in code and folders listed only declarations. With `mode: "structure"` it still does.
- **Evidence:** Opus 5.5 used the tool in 5 of 5 runs and needed about 4 steps in place of 6. Haiku 5.5 used it in 9 of 14. The
  hint was followed in 1 of 6 runs ([results](../evals/RESULTS.md#file_inspect-for-several-files-2026-12-17)).
- **Agreed by the owner** on 2026-12-17.

#### Show what changed in Git with `file_inspect`

- **Context:** The owner asked for a feature that makes agents prefer `file_inspect`. In the recorded sessions of two days, it could
  have replaced about half of the 1,092 shell calls that only read, and nearly all of them once it also knew Git. After `git diff`, agents
  often opened a changed file next, because three lines around a change do not show what a function does.
- **Decision:** `file` takes the names that Git has for changes and for files of a commit. A change in code comes with its whole
  function, and the commits, old versions and other files can come in the same answer.
- **No tool of its own.** Every further tool costs room in each session, and agents already know this one. Git's names also
  mix with paths in one list, so one call shows the change, the old function and the document about it.
- **The pantry's own parser finds the function.** `git diff -W` does it by the words of a line. It knows only the outermost
  functions in many languages, and printed 120,498 characters where this answer has 26,798.
- **An existing file wins** over a name from Git, as it does over a path with a part. So no call that worked before changes.
- **It says when it is complete.** In the first trial, agents ran `git log` and `git diff --stat` after the answer to
  check it. Now the answer names what it leaves out, or says that the two have nothing to add.
- **Git only reads.** The user's settings for colors, prefixes, external programs and renames have no effect on the answer. `git diff` would
  refresh the index on the way and `git status` would start the program in `core.fsmonitor`, so both are off. Names
  reach Git through its input where possible, and a name that Git could take for an option is never one.
- **Also changed:** A `maxOutputTokens` above the limit counts as the limit, and one wrong name in a list no longer costs the others.
  Both cost agents a turn before, and nothing was gained by the refusal.
- **Evidence:** With the final instructions, all 8 runs of Haiku 5.5 began with the tool and needed about 6.6 steps in place of 11.4, at the
  same cost. Opus 5.5 began with it too and saved nothing. The answers agree with Git for 900 commits
  ([results](../evals/RESULTS.md#what-changed-in-git-2026-12-17)).
- **Alternatives ruled out with the [session logs](../evals/RESULTS.md#what-agents-read-in-the-shell):** Returning only what the agent has not seen yet would save 5 to 7 % of what it
  reads. Rescuing shell output that is too large concerns 0.9 % of the shell calls.
- **Limits:** The shell can combine reading with any other action in one command, so a tool that reads can win the first call
  and not the rest. `git blame` and searches through the history stay in the shell.
  A `clean` filter in a repository's own settings still runs, as in every `git status`, because Git LFS needs it.
- **Decided by the owner** on 2026-12-17, when only the earlier draft had been tried and had saved nothing.

#### Read binary files with `file_inspect`

- **Context:** The owner asked for a tool that looks into images, Office files, PDF files and other odd formats. In 520 recorded sessions,
  agents wrote a script for such a file in about 1 % of their calls, mostly for Excel and images. Such a script had about 1,100 characters
  for a workbook in the median, and 8 % of them failed ([counts](../evals/RESULTS.md#how-often-agents-open-binary-files)).
- **Decision:** `file_inspect` reads Excel, SQLite, PDF, Word, PowerPoint, images, safetensors and archives. Each becomes text,
  rows or Markdown, so `match`, `question`, `paths`, sections and lines work as they do for other files.
- **No tool of its own.** An agent that meets an unknown file calls the tool that opens files, and every further tool costs room in each
  session. The description of this one grew by about 150 tokens.
- **SQL reads rows.** In the first trial, agents wrote `select` for SQLite at once, and failed with the paths for JSON on a
  workbook. So the sheets that a statement names are loaded into a database in memory.
- **A program of its own** reads each file, as with the [parser for data](#explore-structured-files-with-ltcooks-file-explorer). It gets
  the bytes and no path, except for SQLite. It sees none of the user's variables. A file that says it is small and unpacks to
  something large is stopped.
- **A database is never changed.** SQLite opens it for reading only, and only `select` and `with` are accepted. A normal reader can still create files beside a
  database that uses a write-ahead log. So such a database is opened as a file that does not change, unless
  another program has it open. When that hides something, the answer says so.
- **What is new code, and what is a library:** PDF files are read by [`unpdf`](https://github.com/unjs/unpdf), which holds Mozilla's pdf.js and
  was already installed for the web tools. SQLite is part of Node. The other formats are ZIP files with XML, or short headers, and are read by
  about 2,300 lines of the pantry. Libraries for the Office formats were not compared.
- **Trade-off:** The built reader adds 2.3 MB to the plugin, most of it for PDF files.
- **Also changed:** A fifth call at the same time waits. Before, it was refused, and agents do open five files at once.
- **Evidence:** With the same task about five such files, Haiku 5.5 stopped writing scripts, and needed a third of the output tokens and less than half of the
  cost. Opus 5.5 chose the tool too ([results](../evals/RESULTS.md#binary-files-with-file_inspect-2026-12-17)).
- **What is not read:** OpenDocument files, the old formats `.doc`, `.xls` and `.ppt`, and `.xlsb`. No recorded session had one.
  Pages that are pictures, because that needs text recognition. Charts. A binary file in a commit, because the way to Git carries only text.
  A database inside an archive, because SQLite needs a file. The numbers of a list in Word are counted from 1, so they can differ from what Word shows.
- **Asked for by the owner** on 2026-12-17, with PDF and Word although agents had nearly no such files so far.

### Image processing

#### Keep pixel operations separate from the worker

- **Context** — A map reviewer needs to read several labels at the same scale. A chart reviewer
  needs a count of changes outside a box. A single misplaced pixel can escape a visual check.
- **Decision** — Two [internal Python functions](Development.md#work-with-decoded-images) work on
  decoded Pillow images. The montage returns the sheet and the coordinates of each panel. The
  comparison counts exact changes on the full grid, independently of any tolerance. NumPy
  supplies the arithmetic. Neither function chooses paths, starts a process or speaks MCP.
- **Alternative** — Putting the calculations in a server adapter would tie the image code to a
  delivery format before a caller can try it. Keeping the core separate lets a worker reuse the
  functions and choose how to bound decoding and return images.
- **Evidence and limits** — Synthetic pixel tests check the results, including transparent pixels
  and changes outside a selection. They do not measure an agent's choices or token cost. The
  comparison reaches agents as [`image_diff`](#run-the-image-functions-in-a-short-lived-python-worker),
  and the montage as
  [`image_montage`](#answer-a-montage-or-a-heatmap-with-one-image-and-its-coordinates).

#### Run the image functions in a short-lived Python worker

- **Context:** The image functions are in Python, while the server, its tool list and its hooks
  are in TypeScript. Since version 0.51.0 they also warp, with SciPy.
- **Decision:** TypeScript stays the only MCP server. Each image call reads its files on the
  server's side and starts one Python worker, `python -E -s -B -m pantry_images`, as
  `file_inspect` starts its parsers. The worker gets one JSON line with the operation, its
  options and the length of each image, then the images' bytes. It answers with one JSON line,
  a result or a problem, and image bytes may follow it. It never opens a path, sees none of the
  user's variables, and keeps tracebacks and error messages to itself. At most two run at once.
  A call that waits for its turn has not read its files yet, so waiting calls hold no image
  bytes. With 32 calls waiting, a further one is refused, as in `file_inspect`.
- **Rationale:** The pattern exists and is tested, a crash ends one call, the server starts as
  fast as before, and file access, limits and WSL paths stay in one place.
- **Alternatives:** A Python process that keeps running would save about 0.1 seconds per call,
  but adds a lifecycle and recovery after crashes. A second MCP server in Python would show as
  failed in every session without Python. wasm-vips would decode and resample in Node.js, but
  offers none of the transforms that come next. Base64 in JSON was several times slower than
  raw bytes in Python.
- **Evidence:** Warm imports in Python 3.12 took 7 ms for the interpreter, 42 ms for NumPy and
  21 ms for Pillow, and 171 and 229 ms for `scipy.ndimage` and scikit-image's transforms.
- **Trade-off:** Each call pays for the start and the imports.

#### Draw the boundary between TypeScript and Python

- **Decision:** TypeScript keeps everything that must work before Python exists, and all
  orchestration. Python takes numerical work on arrays of pixels or coordinates, where its
  libraries are the reference. Every existing component stays in TypeScript. Moving one later
  needs a list of lost features, the owner's approval and an eval.
- **Rationale:** A review of every component found none that Python would do so much better
  that a second runtime in its path would pay off. Moving all parsers would remove 11 direct npm
  dependencies, but most of the npm risk lies in the web program and the MCP SDK.
- **Trade-off:** Contributors work in two languages.

#### Install the Python packages with uv on the first image call

- **Context:** Pillow and NumPy have to be on every computer that uses the image tools.
- **Decision:** The first image call runs `uv sync --frozen --no-build --no-dev
  --no-install-project --compile-bytecode --link-mode copy --no-progress` in `plugin/python`, with
  `UV_PROJECT_ENVIRONMENT` set to `<data>/python/<hash>/`. `<data>` is `CLAUDE_PLUGIN_DATA`,
  which Claude Code exports to the server, or else `~/.cache/ltcook-pantry`. `<hash>` is the
  first 16 hexadecimal digits of the SHA-256 of `uv.lock`. A file `ready` marks a finished
  environment, calls that arrive meanwhile wait for the same installation, and the two newest
  environments stay. uv gets the server's environment, so proxies and mirrors work, and five
  minutes.
- **Rationale:** The lock fixes every version and hash. `--no-build` accepts only wheels, so no
  package runs code while it is installed. The pantry's own Python code runs from the plugin
  folder and is never installed. Copies keep the environment apart from uv's cache. The data
  folder survives plugin updates, and the hash reuses an environment across versions with the
  same lock.
- **Alternatives:** An installation in the session-start hook would have 15 seconds and cost
  every session. Wheels in the plugin would multiply its size by the platforms. The system's pip
  has no hashes and changes the user's Python.
- **Evidence:** With uv 0.13.15, a lock whose NumPy hashes were changed made `uv sync --frozen`
  stop with a hash mismatch, from uv's cache and without it. The unchanged lock installed NumPy
  2.5.5 and Pillow 13.0.0 from the cache in about 2 seconds.
- **Trade-off:** The first call takes up to a minute and needs the network. Each lock takes
  about 70 MB.

#### List the image tools only where uv is found

- **Decision:** At its start, `pantry-images` looks for `uv` in `PATH`, `~/.local/bin` and
  `~/.cargo/bin`, and outside Windows in `/opt/homebrew/bin` and `/usr/local/bin`. Without it, no
  image tool and no line about them is listed.
- **Rationale:** An agent never sees a tool that can only fail. The web tools do the same with
  podman.
- **Trade-off:** A uv installed during a session counts from the next session on.

#### Decode only six formats within a pixel budget

- **Decision:** Pillow opens only PNG, JPEG, WebP, GIF, BMP and TIFF. Another format is named by
  Pillow's checks of the first bytes alone, so none of its other parsers reads the file. An image
  above the pixel budget is refused from its header. The EXIF orientation is applied, so images
  are compared as viewers show them. Modes 1, P, LA, CMYK and YCbCr become L, RGB or RGBA, and two
  images in different modes are compared in the richer one. 16-bit and floating-point images are
  refused. An animated image counts with its first frame, and the answer says so. On Linux, the
  worker's address space is limited to 6 GB or half of the memory.
- **Rationale:** Few decoders mean less exposure. Conversions that lose nothing visible are done,
  and those that would are refused.
- **Limits:** 64 MiB per file, 200 MiB per call, 60 seconds per call, and 64 million pixels for a
  comparison.

#### Answer `image_diff` with text that says where stray changes lie

- **Decision:** `image_diff` answers with a short text: the changed pixels and their box, the
  largest change, the changes inside and outside an allowed box or mask, and the box of those
  outside. `DiffSummary` gained `outside_changed_bounds` for it.
- **Rationale:** A count of 1 outside the box does not find the pixel. The exact report is useful
  without an image, so the text stays the answer, and a
  [heatmap](#show-every-change-in-the-heatmap) is added only when the agent asks for it.
- **Evidence:** With the tool, Haiku 5.5 found the 17 stray pixels and their box as often as
  without it, in 38 % less time, at 4 % less cost. That misses the rule of 10 %. The tool stays,
  because the case holds only plain PNG files, which a short script handles too
  ([results](../evals/RESULTS.md#image_diff-for-stray-changes-2026-12-21)).

#### Check many pairs in one call, and count every pair that could not be checked

- **Context:** After an edit of a whole set, such as a new price on every card, each card has its own region that may change. With
  `image_diff`, an agent has to call once for each card, match the masks, collect the failures and notice the cards that it
  skipped. One changed pixel over a barcode makes a card useless.
- **Decision:** `image_diff_set` compares up to 500 pairs in one call, each with its own box or mask. The first line counts the
  requested, the checked, the changed and the unchecked pairs. Only the last two are named, in the order of the call.
- **Never a looser check:** A wrong mask, a box outside the image, another size or a damaged file leaves its pair unchecked,
  with the reason. The tool never compares without the region instead. A pair without a region must be equal. A pair whose two
  images are the same file, also through a link or a hard link, is unchecked, because a file always equals itself. There is no threshold.
- **Stricter than `image_diff` for damaged files:** Pillow opens some files that lost their end. In a report about one pair the
  agent sees the numbers, but here a pair that is fine is only counted. So the check of `image_inventory` runs on each
  file first.
- **One comparison:** The worker prepares and compares a pair with the same functions for both tools, so their numbers cannot
  drift apart.
- **A failure stays with its pair:** The worker reports a pair that it cannot compare and goes on. When the whole worker ends, the batch is
  halved until one pair is left, and only that one stays unchecked. What was found before is always in the answer.
- **Short rows:** With folders, `key` stands for both paths, so a row of a large set needs only its name and its region. The answer then also
  counts the images that no pair names, because a forgotten card is no failed one.
- **Pairs from a file:** In a comparison, no agent used the first version. The regions of the cards lay in a JSON file, and the tool wanted
  every row typed again. So `pairs` also takes the path of a JSON file, as a list of pairs or as an object that maps each key to its region.
  Anything else in it refuses the call, also a key that stands twice, of which `JSON.parse` silently keeps the last one. The rows keep the
  order of the text, while `JSON.parse` puts keys that are numbers first.
- **First in the instructions:** With the file alone, three of four agents still went from a look at the files straight to a script. Its line
  now stands first and says that the tool is the first call. After that, all eight runs used it, 15 % cheaper
  than plain Claude Code ([results](../evals/RESULTS.md#image_diff_set-for-24-cards-with-new-prices-2026-12-30)).
- **Going on after a limit:** Pairs that were not reached are counted, and only the first one is named. `from` takes its key, because
  an agent cannot shorten a list that lies in a file. Each call settles at least one pair, so that the calls come to an end. A
  cursor holds the number of reached pairs, because the time never ends at the same pair twice.
- **First frames in the first line:** Only the first frame of an animation is compared. A clean sentence alone would hide that, so
  the first line counts such pairs.
- **A cursor that checks again:** The pantry stores nothing between two calls, so a further part of a long answer needs the whole check once more. The
  cursor holds a mark of the inputs, the bytes of every compared file and the results, and another mark is refused. That is
  stricter than the size and the times of the files, and a new list of exceptions can never be joined to an old one. Few answers are so long.

#### Answer a montage or a heatmap with one image and its coordinates

- **Decision:** A tool may answer with an `ImageAnswer`, a text and PNG images. The MCP server
  sends the text first and then one image part per image, with base64 data. `image_montage` and
  `image_diff` with `heatmap` answer with one PNG. The text names the sheet's size and scale, and
  for a montage each panel's label, file, source box and output box. `image_montage` reads each
  distinct file once and sends the panels to the worker by index.
- **Rationale:** An agent can only compare small details by eye at the same scale, and it needs
  the coordinates to say where in the source a detail lies. Text and image in one answer save a
  second call.
- **Alternative:** Writing the sheet to a file would need a write and a second read, and leaves a
  file in the repository.
- **Evidence:** Haiku 5.5 read a label 7 pixels high in three revisions as often as without the
  pantry, at 4 % more cost. That misses the rule of 10 %. The tool stays, because the difference
  is smaller than the spread between runs and plain Claude Code solves the case with a script too.
  A description that leads with the occasion, small text or the same region in several images,
  raised the share of runs that used the tool from 2 of 5 to 4 of 5
  ([results](../evals/RESULTS.md#image_montage-for-a-small-label-in-three-revisions-2026-12-21)).

#### Write a page for a person that flips between the montage panels

- **Context:** A person sees a small difference best when one version replaces the other in the
  same place. The sheet shows the panels side by side, and it stays in the agent's context.
- **Decision:** For two or more panels, `image_montage` also writes a page, unless `page: false`:
  one HTML file that shows one panel at a time and steps to the next with a click or a tap. It
  goes to `<data>/pages/`, in the pantry's data folder, and each new page removes pages older than
  a day. The answer ends with its path. The page never reaches the model.
- **No script:** Hidden radio buttons and labels switch the panels with CSS, so a mouse and a
  finger work alike, also in a file that was sent and opened elsewhere. A Content Security Policy
  forbids scripts and every load from outside, and labels and file names are escaped.
- **The tag stands below the panel:** It says which panel is shown. On top of the panel, a long
  label hid the very spot that had changed. Below it, the tag hides no pixel, and the panel stays
  in place whatever the length of the label.
- **The whole window reacts to a tap:** A flat strip is only a few pixels high on a phone, and a
  thumb would miss it.
- **The description asks to hand the page over:** Claude Code cuts the server's instructions at
  4,096 characters, and the line about `image_montage` lay beyond that while one server sent
  the lines of every tool ([decision](#give-each-tool-family-an-mcp-server-of-its-own)).
- **Built from the sheet:** The page holds the sheet once and cuts each panel out of it by its
  output box. Neither the worker nor its protocol had to change. A PNG of each panel from the
  worker, or an image element for each panel, would hold the same pixels several times.
- **No approval for a look:** An approval for each montage would keep agents from looking. The
  page changes no file of the checkout, so the tool was marked as read-only. Since `output`, it is
  [marked as only adding files](#keep-the-sheet-of-a-montage-as-a-png-file-on-request) instead.
- **A failed page is no refusal:** The sheet is for the agent, and the page is an extra for the
  person. When the page cannot be written, the answer says so after the sheet's text.
- **Alternatives:** Off by default, which agents would rarely turn on. A page in the workspace,
  which would show up in Git.
- **Evidence and limits:** In a browser with phone emulation, taps stepped through a grid of five
  panels of different sizes and back to the first, and each panel ended exactly at its edge.
  Safari on a phone is not tested. In a task where nobody asked to see the images, every agent
  that called the tool turned the page off
  ([results](../evals/RESULTS.md#image_montage-with-its-page-on-the-same-case-2026-12-21)). Whether agents
  hand it over when a person wants to compare is not measured.

#### Keep the sheet of a montage as a PNG file on request

- **Context:** A still picture suits a ticket, a document or a review without a network better than
  the page does. The answer held the PNG, but an agent could not make a file of it and drew the
  sheet again in a script ([issue 198](https://github.com/markur4/ltcook-pantry/issues/198)).
- **Decision:** `image_montage` takes an optional `output`, the path of a new PNG file, which gets
  the bytes of the picture in the answer. The path is checked as for the
  [editing tools](#write-every-edit-to-a-new-png-and-keep-the-rest-byte-identical), before any
  image is read: a name without `.png`, an input, also through a link, and a taken name are
  refused. There is no `overwrite`.
- **It only adds:** The tool is no longer marked as read-only. Its `readOnlyHint`,
  `destructiveHint` and `openWorldHint` are all `false`: it can write, it only adds a file of the
  user's, and it reaches nothing outside the computer. Hosts must still not ask before every look.
  Codex asks for no approval of such a tool in its default approval mode
  (`requires_mcp_tool_approval` in `codex-rs/core/src/mcp_tool_call.rs`). The page of Claude
  Code's documentation about MCP names `readOnlyHint` only for running calls in parallel and for
  repeating a call after a lost connection, not for approval.
- **What is lost:** Claude Code no longer runs montage calls in parallel with other read-only
  calls, also those without `output`. In the approval mode `writes` of Codex, which asks for every
  tool that is not read-only, each montage call now asks.
- **A failed file refuses the call:** The answer is then marked as an error and has no picture, as
  for the editing tools ([decision](#mark-a-call-that-did-not-do-its-work-as-an-error)). With the
  picture it would look like a success, and an agent could go on as if the file were there. One
  more call, with another path or without `output`, shows the sheet. No page is written then. The
  file is saved before the page, so a failed page never affects it.
- **Rejected, `sheet: true`:** A first version wrote the PNG beside the page, in the pantry's data
  folder, so that the tool could stay read-only. On a computer without an image library, all four
  agents called the tool, and all four failed to copy the file, because the host refused to reach
  outside the working directory. They scored 0.67, and plain Claude Code 1.00
  ([case](../evals/image-montage-sheet-bare/case.yaml)). Claude Code also saves every answer
  picture itself, so a file outside the project adds nothing.
- **Alternatives:** A file with every call, which would leave files that nobody asked for. A second
  rendering, which could differ from what the agent saw.
- **Evidence:** Without an image library, agents made the picture with `output` in 4 of 4 runs at half
  the cost of plain Claude Code, at the same score. With Pillow at hand, a script is as good and
  the pantry costs 31 % more
  ([results](../evals/RESULTS.md#image_montage-with-a-png-file-2026-12-30)).

#### Refuse an answer image above 1,568 pixels and name a size that fits

- **Decision:** A sheet or heatmap above 1,568 pixels on its long side is measured before it is
  drawn and refused. The refusal names the largest `scale` in hundredths that fits, or a
  `heatmapBox`: the bounds of all changes when they fit, otherwise a box around the largest change.
- **A scale far beyond the limit:** Even the measurement refuses it, because the sheet breaks the
  pixel budget or a side of 2³¹ pixels. That refusal has a class of its own, `PixelBudgetRefusal`,
  and gets the same answer with a scale that fits. Every other refusal, such as a label on two
  lines, keeps its own sentence, since no scale would repair it.
- **Rationale:** Claude Code shrinks larger images, which would hide single pixels, the point of
  both tools. Measuring first means an oversized sheet allocates no pixels.

#### Show every change in the heatmap

- **Decision:** The heatmap is an 8-bit gray PNG. An unchanged pixel is black, and a changed pixel
  gets `64 + delta * 191 // 255`, where `delta` is its largest channel change. A change of 1 shows
  as 64, and one of 255 as white. The text answer states this mapping.
- **Rationale:** The raw change of 1 or 2 is black to the eye, and such faint changes are what the
  tool finds. The exact numbers stay in the text.

#### Pass on only the image functions' own sentences

- **Decision:** The image functions refuse with `ImageRefusal`, whose message is a sentence for
  the user. The worker passes on only those and its own sentences. Any other exception, a
  library's `ValueError` included, answers with its type alone.
- **Rationale:** A library's message can hold a path or other data of the user's machine.

#### Start NumPy's math library with one thread

- **Decision:** The worker's environment holds `OPENBLAS_NUM_THREADS=1` and, since 0.59.0, `DUCC0_NUM_THREADS=1` for SciPy's Fourier transforms, and on Windows
  `SystemRoot`.
- **Rationale:** On a computer with 24 cores, importing NumPy reserved 1,034 MiB of address space
  and started 24 threads. With one thread it reserved 113 MiB. Under a limit of 1 GiB, as on a
  Linux computer with 2 GB of memory, the import failed with `MemoryError`. The image functions
  use no matrix math, so one thread costs no speed.

#### Keep AppRC out of the image tools

- **Decision:** The worker takes its options from the request and reads no settings.
- **Rationale:** The tools need well-organized inputs, not configuration. AppRC can follow when
  the Python side needs settings that users edit.

#### Write every edit to a new PNG and keep the rest byte-identical

- **Context:** Agents edited images with PIL scripts that wrote over their input, resampled pixels
  that should not change, and left no trace of how the result was made
  ([#139](https://github.com/markur4/ltcook-pantry/issues/139),
  [#140](https://github.com/markur4/ltcook-pantry/issues/140),
  [#141](https://github.com/markur4/ltcook-pantry/issues/141)).
- **Decision:** `image_composite`, `image_warp` and `image_transfer_detail` share one contract. The
  result goes to a new `.png` in `output`, never to an input, also not through a link, and an
  existing file needs `overwrite`. A pixel outside the region and inside `protect` keeps the base's
  bytes, because the blend copies them after the arithmetic. The answer counts the changed pixels,
  their bounds and the changes outside the region or in `protect`, which must be 0. `record: true` writes the
  arguments and the SHA-256 of each input and of the output beside it, and `show: true` adds one
  picture of at most 1,568 pixels. Boxes are pixel edges with right and bottom exclusive, points are
  pixel indices, and polygons cover their outline and inside. The tools are not read-only, so the
  harness asks before they write. An output may lie outside the workspace, as an input of the
  reading tools may. The blend and the feathering compute only the bounding box of the region, so
  a small region of a large image needs little memory.
- **Rationale:** The input stays the master that a person can return to, and exact bytes outside the
  region let `image_diff` prove that nothing else changed. The shared pieces live in
  `src/images/edits.ts`, `_protocol.py` and `_regions.py`, so the three tools cannot drift apart.
  SciPy is the one new package: it gives the distance transform for `feather`, the spline and
  triangle fits of the warp and the Gaussian blur of the detail band, and scikit-image adds
  nothing that these need.

#### Copy a patch of the box's size without resampling

- **Decision:** `image_composite` copies a patch pixel for pixel when it has the size of `box`.
  Another size is resized with a Lanczos filter on premultiplied colors, and a change of shape is
  refused unless `stretch` is true, with the box that keeps the shape. `blend` is `over` by
  default, which lets the base show through transparent parts. `replace` takes the patch's pixels
  with their alpha, so a crop of a half-transparent base goes back unchanged, and it refuses a turn.
- **Rationale:** The common case is an edited crop that goes back where it came from, and any filter
  would change pixels that the crop did not change. A silent stretch distorts lettering, and the
  refusal names the box that fits.
- **Evidence:** Haiku 5.5 placed a sticker at half size and turned 15° as exactly as without the tool, at 32 to 48 % less
  cost. Putting a crop of the same size back cost the same, in 37 % less time. Agents called the tool for the sticker
  only after its server line named resizing and turning ([results](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25)).

#### Warp backward with a thin-plate spline or a triangle mesh

- **Decision:** `image_warp` fits a map from each output pixel back to the input, through the moves,
  the anchors, points on the ring of `box` and on the outlines of `protect`. `smooth`, a thin-plate
  spline, is the default, and `mesh` maps each Delaunay triangle affinely. A pixel whose shift is
  below 10⁻⁶ pixels keeps its bytes, and a warp that folds the image over itself is refused with the
  place where it folds.
- **Rationale:** Mapping backward leaves no holes. The fixed ring keeps the box's edge from tearing,
  and the outlines of `protect` hold lettering still. The answer gives the landmark error, so a point
  that was not met is visible.
- **Evidence:** Haiku 5.5 moved a chart marker as exactly as without the tool, at 55 % less cost and in 71 % less time
  ([results](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25)). A 4,000 × 3,000 image with 198 control points warped in 3.7 seconds with
  `smooth` and 3.8 with `mesh`.

#### Move detail as a band of brightness, and replace the base's own

- **Decision:** `image_transfer_detail` takes the difference between the source and its Gaussian blur
  of `radius` as the detail, on luminance by default, and puts it in place of the base's own detail.
  The base keeps its broad shading. Before it writes, the worker correlates the detail at small
  shifts of `offset` and warns when another shift matches better.
- **Rationale:** Grain and texture are fine, while light and shadow are broad, so a blur separates
  them. Replacing the base's detail keeps texture from doubling, and luminance keeps the base's
  colors. A misaligned source doubles edges, which the correlation catches before a person sees it.
- **Evidence:** Haiku 5.5 brought paper grain over without the shadow in 2 of 3 runs, as without the tool, at 51 % less
  cost. The lost run set `fineRadius` and left the finest grain behind, which the answer could not show, so a note now
  names it ([results](../evals/RESULTS.md#image_composite-image_warp-and-image_transfer_detail-2026-12-25)). Three later
  runs were all correct, but none set `fineRadius`, so no run has measured the note ([results](../evals/RESULTS.md#image_transfer_detail-again-with-the-pantry-only-2026-12-25)).
- **Hard edges:** The default leaves the edge of the region hard, because a feathered edge would change an exact edit
  unasked. The answer names `feather` when the new texture ends inside the image.

#### Leave the lift of a shadow to a script and `image_composite`

- **Context:** A fold or a shadow across textured paper should become lighter while the grain keeps its contrast
  ([issue 197](https://github.com/markur4/ltcook-pantry/issues/197)). A lighter color laid over the area at half strength
  halves the grain as well, and `image_transfer_detail` keeps the shading, so neither does it.
- **Decision:** The pantry gets no tool for tones. A guide shows
  [the way with a brighter copy](How-To-User-Guides.md#lighten-a-shadow-and-keep-the-grain): a short script adds the levels
  to the whole picture, and `image_composite` puts the area of that copy back with a soft edge. Both layers carry the same
  grain, so any mixture of them keeps it.
- **Rationale:** Plain Claude Code already did the whole task right to the pixel in every run, so a tool could only save a
  part of 0.9 ct. Every tool costs text in every session, and Codex left out the last ones at that time
  ([limit](#name-the-tools-that-codex-hides-from-a-model)).
- **Evidence:** In two patches with alternating values of 56 and 72, a lift by 32 gave a mean of 96 and a contrast of 16, also
  on the soft edge. The second patch, a protected line, the transparency and hidden colors stayed as they were, and a lift of 0
  changed nothing. `tests/images/test_composite.py` holds these checks. The lighter color gave the same mean and a contrast
  of 8. The runs are in [the results](../evals/RESULTS.md#a-lighter-fold-in-a-scanned-letter-2026-12-30).
- **Limit:** No candidate tool was built and measured, so its saving is an estimate. The levels are added to the stored
  values, without a conversion to linear light.

#### Repeat recorded edits with the tools that made them

- **Context:** An approved card was made in two steps, and the same steps are needed on other cards. Calls written by hand
  can take the first card's mask, the wrong base or a file that changed since the approval
  ([issue 195](https://github.com/markur4/ltcook-pantry/issues/195)).
- **Decision:** The pantry gets no tool that replays records. The records of the editing tools are the recipe, and the agent
  calls the same tools with them. A [guide](How-To-User-Guides.md#repeat-approved-edits-on-other-files) says what to ask
  for: a plan before the first call, the digests of all files, a repetition of the approved steps as a test, and new names.
- **Rationale:** With the existing tools, every card was right to the pixel, also 23 cards in 46 calls. Every agent left out
  the card whose mask had changed. A replay tool could therefore only make the work cheaper. It would add its text to every
  session and a second way to write files, which has to distrust each record that it reads. A repeated call goes through the
  checks of the tool itself, so a record can name no other tool and overwrite nothing by itself.
- **Evidence:** [Results](../evals/RESULTS.md#repeated-image-edits-on-other-cards-2026-12-30), from cases with 6 and 24 rows, and one in which
  a shared file was replaced after the approval. All four agents noticed that file. They made the cards nevertheless and
  reported it at the end, so the guide asks them to stop.
- **Limits:** No replay tool was built and measured. 23 cards cost 3.1 ct, about 0.13 ct for each, so a tool may pay off for
  hundreds of cards. An intermediate file that does not fit the next record and two swapped masks were not tried. A table
  with digests finds a swapped mask, because its digest is then the wrong one.

#### Rank images by two simple measures, and show where the largest difference lies

- **Context:** To find the exported versions of an illustration, an agent has to invent a fingerprint, its preprocessing and a
  threshold each time. A checksum finds only identical files, and a comparison of pixels needs images of one size
  ([#183](https://github.com/markur4/ltcook-pantry/issues/183)).
- **Decision:** `image_similarity` compares one reference with up to 2,000 images. It ranks them by the correlation of their
  brightness at 32 × 32 plus the difference of their colors at 8 × 8, and names identical files apart.
- **Why this measure:** Nine measures were compared on the drawn pictures of the evaluation. A difference hash of 64 bits, brightness
  at 64 × 64 alone and colors at 8 × 8 alone each put a lookalike before a real version. The other six put all versions
  first. Of these, the chosen one keeps the nearest unrelated picture farthest away, at 0.38. Its
  last version lies at 0.008 and its first lookalike at 0.020. It needs only Pillow and NumPy, and no model.
- **No jump for faint pictures:** The first version treated a picture below a fixed contrast as flat. Resizing moved a page with one
  short line across that limit, and two of its three smaller copies ranked behind an empty page. A small constant added to both variances of the
  correlation took the place of the limit. It changes nothing for pictures with ordinary contrast.
- **A second number for small changes:** A sign with another word is almost the same picture, and the distance of 0.020 lies close to the 0.017
  of a tiny one of 96 × 64. The largest difference within one of 16 × 16 fields separates them, because a changed word is
  concentrated in one place, and its box tells the reader where to look.
- **No threshold:** The numbers depend on the picture. The answer ranks and never says that two images are the same.
- **What it misses:** Everything is compared as a whole, so crops, frames and turned copies rank among unrelated images. The
  [reference](References.md#image_similarity-in-detail) has a table. Local features would find them, but need a new dependency.
- **The method has a number:** The answer names method 1, so that numbers of a later method are not compared with these.
- **The answer shows the closest images:** In the first version, which had only text, the agents opened up to 12 candidates one by one to check
  them, and a run cost 1.48 ct. With one picture of the reference and the 11 closest images it cost 1.02 ct. The picture uses the
  drawing of `image_compare_set`, because it fits images of any size into equal places.
- **Evidence:** Haiku 5.5 found exactly the right pictures in 8 of 8 runs for 1.17 ct, and plain Claude Code with Pillow in 7 of 8 for
  1.96 ct. So the tool saves cost and adds hardly any accuracy here. The control, a check of an edit with `image_diff`, cost 0.57 ct with
  the tool and 0.55 ct without it ([results](../evals/RESULTS.md#image_similarity-for-the-versions-of-one-sign-2026-12-27)).

#### Search for a crop by its pixels, and name one origin only when it has no rival

- **Context:** To correct a crop and put it back, an agent has to know which sheet it was cut from and where. It wrote a new search with
  template matching each time, and such a search always has a best place, also in the wrong sheet
  ([#189](https://github.com/markur4/ltcook-pantry/issues/189)).
- **Decision:** `image_locate_crop` compares the crop with every image at all sizes and angles of a range, and then judges the places of
  all images together. It names one origin only when the place matches well, shows enough to be recognized, and has no rival.
- **Three steps:** Equal pixels are looked up first, which finds an untouched crop with certainty and counts every copy of it. A reduced
  version of the crop, 28 cells on a side, is then correlated with the reduced image at each size and angle, on the mixture of red, green and blue in
  which the crop varies most. The best places are fitted to a part of a pixel, with more detail in each round.
- **Long strips by a part of them:** The number of sizes and angles to try grows with the length of the crop. A line of text of 900 × 30 pixels took
  46 seconds for each image. The search now looks for the part of a strip that is held most firmly in both directions, and then aligns longer and longer
  parts. That takes 4 seconds, and crops up to four times as long as wide are searched as before.
- **A second search at a known size:** The first search keeps 16 places in coarse cells. In a page of text all lines look alike there, and in a table every row
  may begin with the same label. The tool therefore missed one of two equal places in 25 of 145 drawn pages and named a wrong row in 6 of 100 drawn
  tables. Now it looks for the whole crop once more at the sizes and angles of the best places, in cells four times as fine, and repeats
  this with the best find. That is quick, because only a few sizes are left.
- **A second look at the other images:** An image that holds only lookalikes gives the second search a size that is a little off. A copy in another
  image was therefore missed in 3 of 307 drawn pairs of pages, and the answer named the other one as the only place. When one place fits without having
  exactly the pixels of the crop, the tool now searches the other images once more, only at its size and angle. A better place found there starts
  this again, with at most three rounds in all. This search found the copy in 303 of the 307 pairs, and in the other four a place that matched as well.
  It takes 0.1 to 0.4 seconds for each image. If it is not possible for all images, the answer does not claim that
  the place is the only one.
- **No new dependency:** SciPy's Fourier transforms make the correlation fast enough. Local features would need OpenCV, and flat
  drawings have few of them.
- **Why the limits are as they are:** They come from random crops of photographs that come with the operating system and of drawn signs, which were
  resized, turned, saved again and changed in brightness. More than 1,000 of them served to choose the limits, and 220 others to check them: all 108 places that the tool named were right,
  and none was named in an image that did not show the crop.
- **Colors count apart from the pattern:** The match ignores brightness and contrast, so a sign of the same word in another
  color matched by 87 %. A mean difference of more than 4 % therefore rules a place out, unless the pattern matches by 97 %, as it
  does after a change of brightness.
- **Fine detail counts apart too:** Two smooth areas match well without being the same. The fine detail alone has to match by 60 %.
- **A rival is measured against the best place:** A second place counts as a rival when its mismatch is less than three times as large. A fixed
  distance would call two copies apart in a sharp image and ambiguous in a compressed one. The two are compared in the same round of the
  alignment, because more detail can raise a match from 92 to 99.9 %, and one of two equal places would otherwise drop out.
- **Crop and image are reduced in the same cells:** The cells of the image begin where the crop begins. When they lay anywhere, two equal places matched by
  97 and 95 %, and a pattern of dots of one pixel matched its own copy by only 76 %. The outermost cells are left out where the image is
  reduced, because what lies beside the place bleeds into them. At the edge of the image, a cell that would lose more than a quarter is left
  out, because all cells are squeezed for such a one, and a copy there matched worse. An enlarged crop keeps more cells than the image has pixels
  there, because fewer would blur its letters.
- **Repeats only for good matches:** The alignment is repeated from the place it found until it settles, at most three times, when that place matches by
  85 %. With a single repeat, two equal copies could differ by 0.7 points. In 8,400 alignments, no place below 85 % rose to 90 % by a repeat, so
  leaving those out keeps the second search almost as fast as the first version.
- **Another export is no source, but a trimmed image is:** An image that shows the crop and nothing around it is set aside when a larger one fits. An
  image with a border of one pixel is not, because a lookalike at 80 % would otherwise win over the picture that the crop was cut from.
- **What it does not do:** It ignores mirrored crops, changed proportions and crops with a large changed part, and says so in the
  [reference](References.md#image_locate_crop-in-detail). Each would need further searches and make a wrong place more likely.
- **Memory:** On a computer with 24 cores, SciPy's Fourier transforms reserved 1.6 GiB for idle threads. The server now
  allows the worker one thread, as it already did for NumPy.
- **Evidence:** Haiku 5.5 named the origin of all five pieces in 12 of 12 runs, in a minute for 0.9 ct. Plain Claude Code finished 1 of 4 runs within
  15 minutes, and that one was right as well ([results](../evals/RESULTS.md#image_locate_crop-for-five-pieces-of-20-sheets-2026-12-28)). The control was solved in all runs.

#### Show two sets of images in pairs by name, and leave the judgment to the reader

- **Context:** To review a new version of a set of illustrations, an agent opened every image, or wrote a script that made
  contact sheets. Such a script pairs by position in a list, so that one missing file shifts every later pair, and one
  large sheet hides small differences ([#182](https://github.com/markur4/ltcook-pantry/issues/182)).
- **Decision:** `image_compare_set` pairs the images of two folders by their path, and what is left over by the path without suffix
  and case. It answers with one PNG of up to 12 pairs, where a missing image leaves an empty place, and with a cursor for every
  further page.
- **No guess about a pair:** Several files of one name stay in one unclear row, and images with other names are paired only when the
  agent names them in `pairs`. A wrong pair would look like a change.
- **No verdict:** A picture that was painted again differs in every pixel, so a number would call every pair
  different. The answer says only when two files are equal, and the description of the tool names `image_montage` for a closer look.
- **All cursors in the first answer:** Agents call independent tools at the same time. With one cursor after the other,
  26 pairs would take four steps instead of two.
- **A cursor belongs to one state:** It holds a mark of the rows and of the size and times of every file, and a changed file makes it invalid.
  The pantry stores nothing between two calls, so it cannot say what changed. The cursor also
  holds the page size, because an agent that forgets to repeat it would skip rows unnoticed.
- **No page to flip through:** Flipping helps with one pair at a time, and the page of `image_montage` already does that. A
  second page for the whole set would need the user to open a file that the agent does not see.
- **Damaged images are counted by page:** Only the images of a page are opened, so a count for the whole set would cost as much as
  all pages. `image_inventory` gives it.
- **An answer that says how large it draws:** The text gives the scale of the drawing, so that the reader knows when a small detail
  may be lost. A sentence that sent the reader on to `image_montage` was tried and dropped, because one of four agents then
  enlarged all 26 pairs a second time.
- **Evidence:** Haiku 5.5 found every difference in 20 of 20 runs for 1.47 ct, and plain Claude Code with Pillow in 15 of 15 for 1.73 ct.
  The gain is small, so both sides were measured in two rounds. The control, a single pair, was solved in every run. It cost 0.51 ct
  with the tool, 0.48 ct with the pantry without it, and 0.36 ct with plain Claude Code ([results](../evals/RESULTS.md#image_compare_set-for-two-versions-of-26-cards-2026-12-27)).

#### Export crops as a new folder with a manifest, completely or not at all

- **Context:** To save the approved regions of a picture, an agent wrote a script, and often a second one that
  checked the first. A script easily takes a box in the stored picture instead of the upright one, Pillow
  fills a box beyond the edge with black, and the files do not say which version of the picture they came from
  ([#181](https://github.com/markur4/ltcook-pantry/issues/181)).
- **Decision:** `image_crop_set` writes one PNG for each box, with the pixels of the upright image and nothing else,
  and a `manifest.json` with the box and the SHA-256 of the source and the crop. It takes only a new folder. The
  files are written to a folder beside it under another name, which is renamed at the end. A failure removes only
  what the call made. One answer names every image that cannot be decoded and every box with a problem, so that
  one corrected call is mostly enough. A missing file, a wrong name and a limit are found earlier, one at a time.
- **Strict names:** A name must work on Linux, macOS and Windows, and two names that differ only in case are refused,
  because a set that is made on one system is used on another.
- **Paths in the manifest:** They start at the manifest, so that a set can move together with its pictures. Outside
  the workspace only the file name is kept, because a path could name a private folder. The SHA-256 still identifies the image.
- **No option to leave out bad boxes:** The issue asks that one bad crop leaves no set. A caller that wants the others
  calls again without it.
- **Color profiles:** The crops leave out the profile as every PNG of the image tools does, and the answer and the manifest say so for a
  profile other than sRGB.
- **An answer that saves a second look:** Agents listed the folder after the first version, and one called `preview` before the set. So the answer
  names the files, says that the pixels were compared, and the description says that no preview is needed. A run
  then cost 0.69 instead of 0.76 ct. Two rounds of plain Claude Code differed by more, 0.84 and 0.96 ct, so the
  gain of this change alone is not proven.
- **Evidence:** Haiku 5.5 exported 11 regions as exactly as plain Claude Code with Pillow, for 0.69 instead of 0.90 ct
  over 8 runs each. Looking at a region with `image_montage` cost the same with and without the new tool ([results](../evals/RESULTS.md#image_crop_set-for-twelve-regions-of-three-pictures-2026-12-27)).

#### Make a new revision of a set from a list, and copy the rest byte for byte

- **Context:** After a few files of an approved set were corrected, the next delivery must hold the whole
  set, with all other files exactly as approved. Copying the folder and overwriting names that match risks an
  outdated folder, an unapproved draft in the result, or a picture that was encoded again although nobody
  touched it. A file name alone is ambiguous when two folders of the set have a file of the same name.
- **Decision:** `image_replace_set` takes the approved folder, the SHA-256 of every file of the set, an
  explicit list of replacements with their SHA-256, and a new folder. It copies bytes and decodes nothing, and
  writes a `manifest.json` that says for each file whether it was kept or replaced. It shares the writer of new
  folders and the rules for names with `image_crop_set`.
- **Digests of every file:** The files that are replaced are checked too, because an outdated folder shows
  itself in any of its files. A list in a file keeps a long set from costing thousands of tokens.
- **Replace and keep only:** A replacement for a name that the list lacks is refused, and no spelling is
  corrected. Files of the folder that the list lacks stay behind, and the answer names them.
- **Checked twice:** Each file is hashed before anything is written and again while it is copied, and each
  copy is read back before the folder gets its name. So a change between the check and the write is found.
- **Formats by their first bytes:** A replacement for a name with a PNG, JPEG, GIF, WebP, BMP or TIFF suffix
  must begin as that format does. Decoding it is left to `image_inventory`, so that the tool needs no worker.
- **One folder on every system:** Two folders of the set that differ only in case, or in how a letter is
  composed, are refused. Windows and macOS would make one folder of them, and the manifest would not fit it.
  `image_crop_set` does not check this.
- **Claim only what was checked:** An agent skips its own check when the answer says that one was made. So the
  answer names the formats that were compared, a listed manifest that was not checked, and the folders that
  could not be read.
- **Never a link:** A link would let the delivery change with the file that it points to. So copies are new
  files, and a source that is a link is refused.
- **Limits:** A file is not checked for damage, and a set of more than 2,000 files or 2 GiB is refused.
- **Kept as an exception:** The tool misses the rule for keeping a component. Haiku 5.5 was as right without it and cost 1.41 instead of 1.46 ct, and
  only three of eight agents called it ([results](../evals/RESULTS.md#image_replace_set-for-two-decks-of-120-cards-2026-12-30)). The owner keeps it, because a tool saves the
  throwaway script that an agent would write for each new set.

#### Write the edit weights and the allowed area from one selection

- **Context:** A soft edit needs gray weights, and its check needs a mask of 0 and 255, because `image_diff` takes no other
  values. An agent that draws the region twice risks a difference of one pixel along the outline, or a leak through a
  protected label. A box and a polygon also count differently: `[2,2,6,6]` and the polygon through 2 and 5 select 16
  pixels, and a polygon through 6 selects 25.
- **Decision:** `image_mask` draws boxes and polygons once, with the functions of the editing tools, and writes both
  masks. The order is fixed: unite the regions, expand them, take `protect` out, feather inward. The black-and-white mask
  is 255 exactly where the saved gray is above 0. It writes only new files, and with two outputs both appear or neither.
- **From the saved levels:** At the edge of a wide feather a weight rounds to 0. An area taken from the weights before
  rounding would allow pixels that the gray mask never changes.
- **A round margin:** `expand` measures the straight distance between pixel centers, and `protect` is taken out
  afterwards, so the margin never fills a protected hole.
- **Not for a single edit:** `image_composite` takes `polygon`, `protect` and `feather` itself. A mask file is for a
  region that serves several steps.
- **An empty selection is refused:** A mask that allows nothing would let an edit do nothing and a check pass.
- **Evidence:** In 12 runs with the tool, Haiku 5.5 got both masks right each time, against 9 of 12 without it, and the final version cost
  18 % less. The answer names the curve of the soft edge, because agents measured the file again without that
  ([results](../evals/RESULTS.md#image_mask-for-two-masks-of-one-area-2026-12-30)).

#### Examine a folder of images in batches, and report what does not match up

- **Context:** To check a folder of images with text files beside them, an agent combined a file
  list, checksums and a decoder in a script of its own, and a pairing by name alone can join two
  images of different folders ([#180](https://github.com/markur4/ltcook-pantry/issues/180)). Such a
  script also trusts its decoder, which opens some files that have lost their end.
- **Decision:** `image_inventory` takes a folder or a list of files, decodes every image, groups
  files with equal bytes and images with equal pixels, and pairs an image with a companion file only
  inside one folder, by the whole name before the suffix. It answers with the findings, and with rows
  of CSV only on request. It decides nothing and changes no file. A companion is never opened, only
  asked for its size, and no link below the named folder is followed.
- **An overview that saves a second look:** The first version answered with the findings alone. Agents
  that had forgotten `exclude` then counted again with a script. So the answer counts the images of
  each folder, and gives the formats, sizes and modes with the names of the few that differ. It also
  says in one line what was checked, and that sizes are those a viewer shows. Without that, four of
  four agents checked again with a script, and three of them named turned photos as a reason.
- **Damage that opens:** Pillow opens a JPEG or a WebP whose end is empty, and a PNG with a wrong
  checksum. The worker therefore checks the checksums of a PNG, looks for the end marker of a JPEG by
  going from marker to marker, and for empty bytes at the end of the picture data of a WebP. The
  flat bottom of a whole WebP also compresses to thousands of empty bytes. So the worker decodes the
  picture again without the last 512, which only a damaged one survives. It goes through the
  structure of the file, because a phone appends a video to a photo and Windows pads metadata with
  zeros, and neither is damage. A few changed bytes inside a JPEG or a WebP leave no trace that a
  program could find.
- **Several workers per call:** The limit of 200 MiB holds for each batch and not for the call. A
  call examines up to 2,000 images and 2 GiB, one worker after the other. A single photo folder
  exceeds 200 MiB, and an agent that had to split it would lose the copies that lie in different
  parts. A worker also stops after a billion decoded pixels, so that a batch of
  usual photos stays below its 60 seconds, and TypeScript sends the rest again. A batch that a worker
  refuses is halved, until the one image that it cannot take is named.
- **Partial results:** At a limit, or when a folder cannot be read, the first line begins with
  "Partial result". It names the first image that was not examined, or says that folders are
  missing. A folder is always listed whole, so that no image seems to lack its companion.
- **Damaged or not decoded:** The worker marks a cut file and one that is no image. A 16-bit image
  or a format that it does not read is listed apart, because it need not be damaged.
- **Alternatives:** Resized or recompressed copies have other pixels. To find them is a question of
  similarity, which [#183](https://github.com/markur4/ltcook-pantry/issues/183) examines. Rows by
  default would cost about 150 characters per image without a finding in them.
- **Evidence:** Haiku 5.5 found every fault among 160 images in 8 of 8 runs, for 0.85 instead of 1.41 ct,
  where plain Claude Code with Pillow missed a damaged photo in 2 of 4. For 40 images both were right, for 0.64 instead of
  0.79 ct ([results](../evals/RESULTS.md#image_inventory-on-folders-of-picture-cards-2026-12-27)). The first version of the tool cost as much
  as a script, so the overview, the deeper check and the line about what was checked made the difference.

### The web

#### Search the web through a SearXNG container that the server starts

> [!NOTE]
> Since 0.25.0, LTCook's code searches and reads, and it replaced Defuddle and the
> pantry's own reader ([decision](#use-ltcooks-web-code-in-place-of-a-rewrite)). The container
> and its start are as decided here.

- **Context:** LTCook's web tools need LTCook's services and its secret store. In their
  test, each side won one of two questions against Claude Code's WebSearch, and LTCook's
  answer to the first came as a German page
  ([issue 15](https://github.com/markur4/ltcook-pantry/issues/15)).
- **Decision:** Ship `web_search`, `web_fetch` and `web_content`. They need either an
  address in `PANTRY_SEARXNG_URL` or podman or Docker. Without an address, the first search
  starts the container `pantry-searxng` from LTCook's pinned SearXNG image, on
  `127.0.0.1:8890`, and waits up to 60 seconds for it. On Windows it runs in WSL. The
  server lists the tools only where an address or a container engine is there. Answers
  are stored in the server's memory, the newest 50.
- **Why the server starts it:** the owner chose this over a container file that the user
  starts. A failed start says why and names `PANTRY_SEARXNG_URL`.
- **Why Defuddle:** it turns a page into Markdown without menus. It made 1,848
  characters of the `just` manual's dumping page in 300 ms, and 297,211 of the Claude Code
  hooks reference in about a second. It and `linkedom` load only with the first page,
  because they quadruple the server file to 3.9 MB: a start of the server or the
  session-start hook then takes about 135 instead of 92 ms, and 160 when loaded at once.
- **Result:** both questions of issue 15 ran from WSL and from Windows. With the language
  set to English, the hooks reference came first. Of the eight `just` sources, three in
  WSL and two in Windows named `just --dump --dump-format json` or `just --json` in their
  snippets. The engines answer differently each time: the first source in Windows was an
  unrelated Stack Overflow question. The first
  search from WSL created the container and answered in 6.7 seconds, and the one from
  Windows started it again in 3.7 seconds. DuckDuckGo refused with a CAPTCHA, which the
  answer named. Reading the hooks reference with `find` returned 8,051 characters of
  excerpts in 1.2 to 1.6 seconds.
- **Limits:** alone, the tools are not compared with Claude Code's WebSearch and WebFetch.
  The [research subagent](#answer-research-questions-with-a-subagent-that-checks-its-quotes)
  that uses them is. Some
  sites turn programs away: Stack Overflow answered HTTP 403, so the answer says to take
  another source. The pantry does not pretend to be a browser. GitHub sent the page of a
  repository without its README: 279,414 characters of HTML with the file list only. Tables
  with merged cells stay HTML in the Markdown. A restart of WSL or the computer stops the
  container until the next search.

#### Use LTCook's web code in place of a rewrite

- **Context:** the web tools of version 0.15.0 were new code. They lacked features that
  LTCook had: filters by age and site, reading the sources with the search, several pages per
  call, raw mode, exact and fuzzy search, GitHub repositories and issues, the block on private
  addresses, and Crawl4AI for pages that need JavaScript. The pull request listed none of
  these losses. The owner asked for LTCook's own code instead.
- **Decision:** copy LTCook's `web.ts`, `web-mcp.mjs` and `searxng.mjs` with their tests, and
  change only what ties them to LTCook. They use `pi-web-access`. The pantry keeps its tool
  names, the ids such as `p2`, `web_verify`, the language setting and the start of SearXNG.
- **Why a second program:** LTCook runs this code apart from the harness, with a short list of
  environment variables, so that no key reaches it. The pantry keeps that. The program also
  keeps 4.7 MB out of the server, which starts for every session.
- **Which browser reads a page:** version 0.25.0 built its own Crawl4AI image. Lightpanda
  replaced it in 0.26.0 ([decision](#read-pages-that-need-javascript-with-lightpanda)).
- **Changed against LTCook:** a page shows 6,000 characters at first instead of 30,000,
  answers are text instead of JSON, and results are in English unless the call says
  otherwise. Each page has its own id instead of an index. Videos on YouTube are read as
  plain pages: LTCook tried a Google login that its program never had. The program names
  itself `ltcook-pantry` to sites, because the package's default names OpenAI and xAI.
- **Changed against version 0.24.0:** private addresses are refused unless
  `PANTRY_WEB_ALLOW_RANGES` allows them. The reasons of failed engines are LTCook's classes,
  such as `blocked`, instead of the engine's words.
- **Not brought back, open for the owner:** LTCook could also pass on the hosted service
  Context7, which was off by default, and the browser control `agent-browser`. Its settings for
  running its own services are gone too: the path of podman, a podman machine or connection, the
  compose file and its program, and a tunnel through Paseo. A service somewhere else is named by
  its address, in `PANTRY_SEARXNG_URL` or `PANTRY_CRAWL4AI_URL`. Its commands
  `ltcook services start`, `stop`, `status` and `logs` are podman commands in the
  [guide](How-To-User-Guides.md#look-after-the-containers).
- **Limits:** the new version is not compared with Claude Code's own tools, and the numbers of `web-researcher`
  come from the earlier one. grep.app answered 2 of 5 trial searches with a timeout, and one
  of these a moment later.

#### Pin page parsers without known advisories

- **Context:** `pi-web-access` 0.47.0, and still 0.49.0, asks for `linkedom` 0.16. With it came versions of
  `domutils` and `css-what` with 9 published advisories, 2 of them high. These parsers read pages that
  anyone may have written.
- **Decision:** `overrides` in `package.json` pins `linkedom` 0.18.15 and `htmlparser2` 12.0.0.
  `bun audit` then finds nothing. The bundle holds one copy of `linkedom` instead of two.
- **Trade-off:** `linkedom` 0.18.15 itself asks for `htmlparser2` 10, so this pair is tested only here. Version 12 also
  follows the rules of browsers more closely. A malformed page, such as one with an empty `<title/>`, can lose text that
  the old version returned, and one with `--!>` at the end of a comment no longer does.
- **Alternatives:** A patch of `pi-web-access` would change more lines. An override of `domutils` alone would
  pair it with a `domhandler` of another major version.
- **How urgent it was:** Pages with 5,000 nested or neighboring elements took at most 11 ms with either
  version, and the parsers run in the web program, which has a time limit and no keys.
- **Evidence:** 20 public pages gave the same text with both versions, and the tests of the web tools pass.
- **`bun audit` is a step of publishing,** not of `just check`. It needs the network, and an advisory
  published today would fail a change that has nothing to do with it.
- **When it can go:** once `pi-web-access` and `linkedom` ask for versions without advisories themselves. Until
  then, an update of either one needs a look at both pins.
- **Agreed by the owner** on 2026-12-26.

#### Read pages that need JavaScript with Lightpanda

- **Context:** plain HTTP misses the text of many pages. Version 0.25.0 read them with a
  Crawl4AI image that it built on the user's computer: 893 MB on disk, about a minute to build,
  and a container that kept running with about 500 MB of memory. The owner asked for something
  smaller, for a comparison of the programs that can do this, and for a decision.
- **Decision:** read such pages with [Lightpanda](https://lightpanda.io) 1.0.9, a browser without
  windows that does not build on Chromium. Its official image is a download of 60 MB and takes
  160 MB on disk. Every page gets a container of its own that is gone afterwards.
  `PANTRY_CRAWL4AI_URL` still names a Crawl4AI of your own, which then takes its place.
- **Measured on 2026-12-16:** 64 public pages, read twice by each program: documentation,
  package registries, forums, news, status pages and public offices. A read counts when it
  holds at least 80 % of the text on which two different browsers agreed.

  | Program | Complete reads of 128 | Median time | What it needs |
  | --- | --- | --- | --- |
  | Plain HTTP | 70 | 0.3 s | Nothing |
  | **Lightpanda 1.0.9** | 115 | 2.4 s | Official image, 60 MB to download |
  | Moli 1.1.32 | 125 | 3.0 s | No image. The pantry would build and publish one |
  | Crawl4AI 0.9.6, waiting three seconds more | 119 | 4.1 s | An image of 893 MB, built by the pantry |
  | Chrome Headless Shell | 106 | 1.3 s | An image of its own, with Chromium's updates |
  | Obscura | 104 | 4.8 s | Official image, 100 MB to download |

- **Why Lightpanda:** it read nearly as many pages as the Crawl4AI image, in less time and from
  the smallest image. Six of its 13 misses came from three sites that refuse its name: arXiv,
  Codeberg and dev.to. They let the name `ltcook-pantry` in, which the pantry uses.
- **Why not Moli, which read the most:** it was four months old, had 1,220 open issues and no
  container image. The pantry would have to build one, publish it and follow its security fixes.
  It is the first one to try again when that changes.
- **Why a container for each page:** a page runs the code of strangers. A container of its own
  adds 0.6 seconds, keeps nothing for the next page, and needs no memory between pages. It may
  not write to its disk, has no privileges and at most 512 MB of memory. Seven heavy pages needed
  42 to 179 MB each. At most four are read at once, and others wait for their turn.
- **Why the browser keeps out of your network:** a public page can send a browser on to a
  private address. Lightpanda refuses these. Tried were the address itself, a name that leads
  to one, its IPv6 form, `fetch`, a script that changes the page, and a redirect: none arrived.
  `PANTRY_WEB_ALLOW_RANGES` opens the same ranges for the browser and for plain HTTP.
- **Why it waits until the network is quiet:** that gave the same text in both rounds. Two
  faster settings lost text. Waiting for every timer took 12.6 seconds a page, so only a page
  that shows fewer than 500 characters within ten seconds gets that. The Crawl4AI image waited
  until the text stopped growing, and Lightpanda has no such setting.
- **Why `rendered`:** on 13 of the 64 pages, plain HTTP found some text and reported no error,
  but 44 % to 97 % of the words that the browser shows were missing. Version 0.38.2 finds
  [most of these cases](#return-the-whole-page-when-the-reader-drops-a-part) itself. For the
  others, an agent that misses something can ask the browser at once.
- **Why the server answers in Crawl4AI's format:** LTCook's program and `pi-web-access` already
  know it, so both stay as they are. The address is on `127.0.0.1` under a random port, and only
  the web program gets its token.
- **Lost against 0.25.0:** Chromium itself. Of the 64 pages, `observablehq.com` let Chromium in
  and keeps Lightpanda out with a check for bots. `leetcode.com` did so in one later run. A
  page that uses a feature that Lightpanda lacks can stay incomplete. For such pages, you can
  name a Crawl4AI of your own.
- **Limits:** Lightpanda sends its makers usage data unless it is told not to, and the pantry
  tells it. It is under AGPL-3.0 and runs unmodified from its own image, so nothing of it is in
  the plugin.

#### Return the whole page when the reader drops a part

- **Context:** `pi-web-access` turns HTML into text with Readability, which looks for one
  article. It accepted every text of 500 characters or more. Of a list, a manual or a status
  page, Readability often keeps only a part, and the answer reported no error. The result for
  `git rebase` began in the middle of the options, and GitHub's status page came back without
  the line "All Systems Operational". An agent that looked for such a text was told that it is
  not there.
- **Decision:** `patches/pi-web-access@0.47.0.patch` adds three checks:
  1. The text is compared with the whole page without menus, footers and reader comments. When
     it holds fewer than 75 % of the letters, the whole page is returned.
  2. Otherwise, what the reader dropped follows the text under "Left out by the reader". The
     answer of `web_fetch` names the place and shows how that part begins. This note is not part
     of the stored page, so `web_verify` does not take it for a quote. Blocks with more than 90 %
     of their letters in links stay out, because they are menus and other stories.
  3. A page with scripts and fewer than 2,000 letters is read by the browser too. The browser's
     text is taken when it has at least 1.5 times as many letters. The page waits up to 15
     seconds for it.
- **Why the dropped text follows:** version 0.38.2 had only the first and the third check. About
  an hour after the measurement, GitHub's status page listed other incidents. The reader then
  kept 91 % of the page and dropped "All Systems Operational". A share cannot tell how much a
  small part matters. PostgreSQL's manual of `SELECT` had lost its syntax, and RFC 9110 what a
  proxy is. Both are 13 % of the page or less.
- **Why 75 % for the whole page:** when much is missing, the original order is easier to read.
  On 2026-12-17, 63 public pages that plain HTTP could read were compared. Of the pages that
  lost much, the reader kept at most 74 %, and of articles at least 80 %. Counting letters in
  place of words also works for languages without spaces.
- **Why the comparison works on the HTML:** a first version compared the finished Markdown. The
  review found that code in a list hid the text after it, that a new row in a known table got
  lost, and that a crafted page took minutes. In the HTML, each paragraph, list item, short
  table row and code block is compared on its own. It counts as dropped when one run of five
  words is missing. A block with fewer than five words counts as dropped when the text has no
  such line, or when a block beside it is dropped. So a state such as "Operational" stays with
  its name. Short buttons that repeat, such as "Copy", do not count.
- **Why 90 % for links:** of the saved pages, 65 stayed above the limit of 75 %. In them, blocks
  above 97 % were menus. Between 50 and 90 % stood the signatures of functions, the names of
  authors and a paragraph of the BBC. Hardly any block lay between 90 and 97 %. Two exceptions
  keep the name of a state: a table row with words outside its links, and a link of fewer than
  five words directly before a short line.
- **Why Turndown has a patch:** Turndown writes the Markdown, and two of its searches for spaces
  took time that grew with the square of the longest run. In version 0.38.2, a page with 400,000
  spaces took longer than 15 seconds. `patches/turndown@7.2.5.patch` replaces both searches. The
  new ones gave the same result for 630,000 short texts. After that, none of 5,700 crafted texts
  of 40,000 characters took longer than 25 milliseconds. Shortening the runs before Turndown was
  tried first. The review found a way around it three times, for example with a hidden element
  between the spaces.
- **Why 2,000 letters and 1.5 times:** the news of the WHO come from a script, and the page had
  1,647 letters without them. Of eight short pages, four got text from a script, and the browser
  returned 1.8 to 3.4 times as many letters. The other four were complete, and it returned at
  most 1.11 times as many.
- **Why 15 seconds:** the slowest of the measured pages took 9 seconds. Without a limit of its
  own, a page that was read already waited 60 seconds for a browser that never answered. During
  the first download of Lightpanda, a short page can therefore come back without the browser.
- **Why the third check needs the browser:** the HTML of a page does not tell whether a script
  will add text. Most short pages are complete, and the browser also returns menus and notices,
  so only a clearly longer text counts. When the browser fails, the text from plain HTTP stays.
- **Why a check for people is left alone:** some sites first ask the browser to show that a
  person is there, for example with Anubis. The third check does not send such a page to the
  browser, so the answer holds the site's own words, as before.
- **Measured with the finished tool:** 114 public pages, read by 0.36.0 and by the changed
  version. 40 of them were chosen after the limits. Of the 105 pages with text, 31 came back
  whole or from the browser, and 46 more got the part that the reader had dropped. None returned
  less. Those 46 grew by 3 % in the median and by 23 % at most. The manual of `git rebase` grew
  from 12,870 to 44,669 letters. The browser was asked about 15 more pages. Four of them were
  complete and took 1 to 9 seconds longer. The median time of a page rose from 0.44 to 0.62
  seconds in the first 74 pages. Stack Overflow is not counted, because it refuses the browser
  only now and then.
- **Rejected:** Defuddle, the second reader of the package, for pages that lost text. It kept
  9 % of a Packagist page and 39 % of GitHub's releases. Also rejected: always returning the whole
  page, because an article would then begin with menus and teasers.
- **Limits:** a whole page costs more tokens: half of the pages that came back whole became more
  than four times as long. It can begin with a menu, which
  [moves behind the text](#put-a-long-menu-behind-the-text) only when it is long. The part
  at the end often holds only an advert, a survey or the name of the author. An image that the
  reader dropped is not named, and neither is a sentence that differs from a kept one only in a
  sign, such as a minus. A state outside a table can lose its name when that is a link of five
  or more words, or stands after the state. A script that adds a part to a long page stays
  unnoticed. Then `mode: "rendered"` helps. A page nested tens of thousands of levels deep comes
  back as before, without the comparison. The slowest crafted page of 5 MB took 15 seconds,
  twice as long as in 0.36.0. A page that takes much longer
  [is ended](#end-the-web-program-when-a-page-holds-it-up).

#### Put a long menu behind the text

- **Context:** a page that comes back whole keeps the menus that no element marks as one. The
  manual of `git rebase` began with a list of all other commands and versions. Its first
  sentence stood at character 37,000, so the first seven answers of `web_fetch` held only links.
- **Decision:** when such a page begins with at least 6,000 characters in which half of the
  letters or more are links, they follow the text under "Links before the text". The answer of
  `web_fetch` names the place. The text begins at the first line with 60 letters outside of
  links, together with the headings and short lines above it, and with a title that is a link.
  Lines without a gap between them, such as a table, are not split.
- **Why the links are kept:** links can be the content, such as the dependencies on a page of
  Packagist. No rule on the saved pages told such a list from a menu in every case, so nothing is
  deleted.
- **Why 6,000 characters:** this is what `web_fetch` shows at once. A shorter menu leaves room
  for text in the first answer. With a limit of 5,000, the first half of the dependencies on
  Packagist moved too, away from the rest of the list.
- **Measured:** of the same 114 pages, only the manual of `git rebase` changed. It begins with
  its name now and holds the same letters as before.
- **Limits:** a shorter menu stays where it is, and a page that consists only of links is not
  changed. Text that comes from the browser keeps its order. On GitLab, the list of files stands
  before the README.

#### End the web program when a page holds it up

- **Context:** one program turns all pages into text, one after the other. While it works on a
  page, it answers nothing else. With the program of version 0.38.2 and a page that it could not
  finish, the call ended after 120 seconds, but the program worked on. Each later call, also for
  other pages, failed after 120 seconds too. This lasted until the server stopped.
- **Decision:** while a call waits, the server asks the program every 5 seconds whether it still
  answers. When it stays silent for 30 seconds, the server ends it, and the next call starts a
  new one. The same holds when the program ends by itself. When several pages waited, each is read
  again in a program of its own, so that only the bad page fails. A search asks for its sources
  again without the pages, and then reads them in the same way. When the server ends, it ends the
  program too.
- **Why silence and not the time of the call:** a slow site or the browser can take long while
  the program still answers. Only a page in work keeps it from answering.
- **Why 30 seconds:** the slowest page that was still finished took 15 seconds.
- **Measured:** with the same program and page, the bad page fails after 35 seconds when it was
  alone, and after 70 when others waited with it. A good page that was asked for at the same time
  arrives after 34, and the next one after 0.3.
- **Rejected:** a program for each page from the start. Starting one takes about 0.3 seconds, and
  a median page takes 0.6.

#### Answer research questions with a subagent that checks its quotes

- **Context:** a model that cites a page can quote words the page does not contain.
  Issue 16 asks for answers whose quotes code has found in the fetched pages
  ([issue 16](https://github.com/markur4/ltcook-pantry/issues/16)).
- **Decision:** add `web_verify` and the Claude Code subagent `web-researcher`.
  `web_verify` finds up to ten quotes in pages that `web_fetch` stored. It compares word
  for word, ignores case, punctuation, Markdown and line breaks, and needs at least three
  words. A quote that is not found shows its longest part that is. `web-researcher` runs
  on Haiku with the four web tools only. It answers with each fact's address and its
  checked quote, and leaves out what it could not check.
- **Why a subagent:** the pages it reads stay out of the main session, and its tool list
  keeps it to the tools that store what `web_verify` checks. Agent Plugins 1.0 has no
  subagents, so another harness gets the four tools without it.
- **Result:** on Claude Haiku 5.5 it answered 9 of 9 questions correctly and with a
  source, as Claude Code's general-purpose subagent with `WebFetch` did, for 7.5 instead
  of 17.9 ct ([results](../evals/RESULTS.md#web-research-subagent-2026-12-15)). The runs
  found a defect: a lone `<` in a page hid the words after it from `web_verify`. A tag
  now needs a name and ends on its line.
- **Limits:** one run per arm and question, on Haiku only. The arm without the pantry had
  `WebFetch` but not `WebSearch`. The runs did not check whether every quote in an
  answer was verified. Stored pages live in the server's memory, the newest 50, so a
  quote can be checked only in the session that fetched its page.

### Harnesses and the plugin

#### Tell the model when a tool beats the built-in route

- **Context:** A model chooses tools by name and description. Descriptions that
  only said what a tool does gave no reason to prefer it over plain Git.
- **Decision:** Tool names have the form `<area>_<action>`. A description says what
  the tool returns, when it beats the built-in route, and when to use something
  else. Short server instructions say when to use each tool family.
- **Trade-off:** The instructions and descriptions cost context in every session.
  They stay short, and a test checks that the instructions name only tools that
  exist.

#### Give each tool family an MCP server of its own

- **Context:** Claude Code keeps only the first 4,096 characters of a server's instructions
  ([MCP documentation](https://code.claude.com/docs/en/mcp)). With every tool in one server, the
  instructions had 5,219 characters inside WSL with uv and the web tools. The cut took the end of
  the `image_montage` line and the whole line about the web tools
  ([issue 162](https://github.com/markur4/ltcook-pantry/issues/162)). With tool search, these
  instructions are what the model knows about the pantry before it searches.
- **Decision:** The plugin starts four servers: `pantry` with `repo_env_overview`,
  `file_inspect` and `code_trace`, `pantry-git` with the Deliver and worktree tools,
  `pantry-images` and `pantry-web`. Each sends the lines of its own tools, word for word, and
  has a limit of its own. The WSL line goes with `pantry` alone, because the instructions of all
  servers reach the same session. A server whose prerequisite is missing starts without tools
  and without instructions. A test fails when one server's text reaches 4,096 characters in the
  longest case.
- **Names:** The server names begin with `pantry-`, because Codex lists a plugin's servers by
  their plain names, and a user's own server named `git` or `web` would collide. The tool names
  stay. Only the server part of the full name changes, such as
  `mcp__plugin_pantry_pantry-git__git_deliver_merge`.
- **One program per server:** Each server is built from its own entry into
  `plugin/server/<server>.mjs`, so that it loads only its own code. Idle memory, measured in WSL
  on 2026-12-24:

  | Program | Memory |
  | --- | --- |
  | Node.js alone | 47 MB |
  | A server without tools | 63 MB |
  | The Git tools only | 66 MB |
  | The image tools only | 72 MB |
  | The former server with every tool | 96 MB |

  The four built programs use 89, 67, 71 and 85 MB, together 313 MB: about 215 MB more per
  session than the former server. The former program, started four times, would have cost
  about 290 MB more.
- **Alternatives:** Denser wording would keep one server, but every line would have to shrink
  by about a fifth, with the risk of losing a fact, and the next sentence would reach the limit
  again. `CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH` raises the limit only where a user sets it, not
  for other installations or the evals. Three servers, with the Git tools in `pantry`, would
  keep their names, but `pantry` would send 3,941 of 4,096 characters inside WSL.
- **Trade-off:** Allow rules, deny lists and agent tool lists that name a Git, image or web tool
  by its full name have to follow. From Windows, each server that runs commands in WSL starts
  its own helper there.

#### Mark a call that did not do its work as an error

- **Context:** A refusal came back as ordinary text, such as "There is no file at soup.md." The agent understood it, but a harness
  counted the call as a success ([issue 125](https://github.com/markur4/ltcook-pantry/issues/125)). The
  [MCP specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools#error-handling) wants `isError` for wrong
  input, for a service that fails and for a rule that forbids the call.
- **Decision:** Each call that did not do what it was asked carries `isError`: every refusal, and every result of a `git_deliver_*` or
  `git_worktree_*` tool other than `success`. `partial` and `unknown` count too, because the agent has to look before it goes on.
- **No error:** An answer that nothing was found is the answer to the question. That includes a function, a heading, a path or a line that
  a file does not have, because the file was read. When only some of several files, pages or comparisons could not be read, the others
  are still an answer, and the text names the missing ones.
- **The words stay the same,** so nothing changes for an agent that reads them. Only a call in which several names fail now gives all
  reasons, and no longer the last one. In the code, a tool throws a `Refusal`, and the server
  sets the mark in one place. A program that calls a tool itself receives the `Refusal`.
- **The log:** Only an error that nobody expected goes there, with the name of the tool. The agent already knows the reason of a
  refusal, and a cancelled call is no problem. [Report errors and problems](Development.md#report-errors-and-problems) has the rules.
- **Evidence:** In Claude Code 2.1.346, Haiku 5.5 corrected its call after a marked refusal in 6 of 6 runs, and calls that ran beside it
  were not stopped. Codex notes such a call as not successful. This was read in its source and not tried.
- **Consequence:** Claude Code runs a user's `PostToolUseFailure` hooks after a marked call, and no longer those for `PostToolUse`.

#### Let each harness install the pantry with its own command

- **Context:** The pantry is meant for any harness, but only Claude Code was
  documented and checked.
- **Decision:** Claude Code installs the plugin from `.claude-plugin/marketplace.json`, and
  Codex from [a file of its own](#give-codex-a-manifest-of-its-own). Pi installs the
  repository as a package, and the `pi` entry in `package.json` points it at
  `plugin/skills`. All three read the same skill files, and a test keeps the routes on one
  folder.
- **Rationale:** Each harness keeps its own install and update commands, and no copy
  is made for any of them.
- **Trade-offs:** Pi gets the skills only. A Pi extension could start the server,
  but no tool has earned that yet. Pi also runs `npm install` for the package,
  although the packaged server already contains its dependencies. The server
  inlines `package.json`, so any change to that file changes the plugin and needs
  a new version.
- **Evidence:** In isolated homes, Codex 0.171 installed the plugin, listed the
  three skills in its rendered prompt and configured the server. Pi 1.3.0 installed
  a checkout and loaded exactly the three skills.

#### Give Codex a manifest of its own

- **Context:** Codex [hid nine of the 29 tools](#name-the-tools-that-codex-hides-from-a-model) from a model without tool search, because
  it limits plugins with an open manifest. A manifest in its own format has no such limit, but in one folder Codex prefers the open one.
- **Decision:** Codex gets its manifest in another folder. `.agents/plugins/marketplace.json` names the repository root as the plugin,
  and `.codex-plugin/plugin.json` there points at the skills, servers and icons in `plugin/`. Codex reads this marketplace file before
  `.claude-plugin/marketplace.json` ([source](https://github.com/openai/codex/blob/main/codex-rs/core-plugins/src/marketplace.rs)).
- **Alternatives:**
  1. Remove `plugin/plugin.json`. Hosts that read only the open format could then no longer install the pantry.
  2. Leave out its `$schema`, so that Codex ignores it. The open format requires that field.
  3. Build a second plugin folder for Codex. Everything in `plugin/` would exist twice.
- **Trade-offs:** Codex copies the whole repository with its `.git` folder into its cache and not only `plugin/`, about 28 MB in
  place of 14 MB. From a checkout on the same computer it also copies `node_modules` and `.venv`. The model gets a longer list of tools:
  78,360 bytes for 29 tools in place of 47,231 bytes for 20. Codex's own count is higher, because it repeats the description of the
  server with every tool. The version and the description now stand in three manifests, which a
  test compares. The servers start below the repository's `.node-version`, so a version manager that searches parent folders for it
  may look for that Node.js.
- **Evidence:** Codex 0.171.0 on Linux and 0.178.0-alpha.5 on Windows gave a model all 29 tools and all skills. The same check with
  the earlier files failed and named nine hidden tools. On Linux, Codex
  loaded no hook of the pantry, neither before nor after. In both versions, the two update commands replaced 0.62.0 by 0.62.1. On Linux, a
  server that the user had switched off stayed off.

#### Keep the plugin in a subdirectory

- **Decision:** The plugin is `plugin/`, and the repository root is its marketplace.
- **Rationale:** Installing copies only what agents need, except in
  [Codex](#give-codex-a-manifest-of-its-own). It also keeps the plugin MCP configuration
  from loading as this repository's own project configuration.

#### Build the license notices with the server

- **Context:** The server contains the MCP SDK, Zod and the packages they need. Their
  licenses require that the license text accompanies a copy, and an installed plugin
  contains nothing from outside `plugin/`.
- **Decision:** The build asks the bundler which packages it used, and writes their
  names, versions and license texts to `plugin/THIRD_PARTY_NOTICES.md`. It also copies
  the pantry's own license. A test fails when one of them is out of date.
- **Rationale:** A list kept by hand would miss the packages that a dependency brings
  along. Six of the eight bundled packages are of that kind.
- **Trade-off:** The build stops for a package that ships no license text. Somebody
  then has to look the license up and decide.

#### Work in the folder that Codex names

- **Context:** The tools work on the checkout in which the session was opened. Claude Code
  names it in a variable. Codex 0.171 starts a plugin's server in the plugin's own folder and
  passes no such variable. `git_deliver_status` therefore answered that its folder is no
  checkout, and `dev_routines_list`, now `repo_env_overview`, found nothing, unless the agent
  named `checkout`.
- **Decision:** The server announces the capability `codex/sandbox-state-meta`. Codex then
  sends the session's folder with every call, and the call works there. Without it, the
  server works in the folder from Claude Code's variable, or else in its own.
- **Rationale:** It is the only exact answer that Codex gives, and one function in
  `src/mcp/server.ts` reads it. A call carries its own folder, so the Deliver engine takes it
  from the call and no longer when it is created.
- **Trade-offs:** The capability belongs to Codex and not to MCP, so it may change. The tools
  would then ask for `checkout` again. Codex 0.167 on Windows names no folder at all. When
  Codex names a folder that the server cannot place, the server works as without the capability.
- **Never its own folder:** Since 0.62.1, Codex keeps the plugin in
  [a clone of the pantry](#give-codex-a-manifest-of-its-own). A server that started there and
  knows no other folder refuses each call without an absolute `checkout`. A relative one starts
  from the folder that Codex names. Otherwise the tools would answer for that clone, and
  `git_worktree_create` would make a branch of the pantry. The refusal also meets a call that
  only has absolute paths and would not need the folder.
- **Alternatives:**
  1. MCP roots, the standard's own way. Codex answered with an empty list.
  2. The list of repositories that Codex sends without being asked. It can name several.
  3. A `cwd` in the plugin's server configuration. It holds one fixed folder.
  4. An instruction to name `checkout` in every call. An agent can forget it.
- **Evidence:** In Codex 0.171 in WSL, both tools answered for the project without `checkout`.
  Codex 0.178 on Windows also names a project in WSL in a form that the server reads. The
  [check in Codex](#check-the-plugin-in-a-real-codex-without-a-model) repeats this.

#### Check the plugin in a real Codex, without a model

- **Context:** The tests give the server what Codex is expected to send. In Codex 0.178 on
  Windows, an agent named a project on drive `C:` through WSL, and version 0.23.0 of the pantry
  could read nothing there. Version 0.23.1 [reads such a
  project](#run-git-where-the-repository-lives). No test ran on Windows, and none started Codex.
- **Decision:** `just check-codex` installs the plugin in an empty Codex home and calls a tool
  through Codex's app server, which the desktop app uses too. From WSL it also runs with the
  Codex app on Windows. `bun test` leaves it out.
- **Rationale:** The app server calls a tool on request, so the check needs no login, costs
  nothing and gives the same answer each time. An update of Codex can break it, and that should
  not stop the tests of the pantry itself.
- **Trade-offs:** The app server is experimental, so the check may need a repair. Somebody has
  to start it, because hosted CI installs no Codex. The check sends Codex's HTTPS traffic to
  a proxy that listens nowhere, because a background download once kept its temporary folder in use.
- **Alternatives:**
  1. `codex exec` with a model. It would also show which tool an agent chooses, but it needs a
     login, uses the plan and has to run several times, because the answers differ.
  2. More tests with invented Codex messages. They cannot show what Codex really sends.
- **Evidence:** With the reading of Windows drives taken out again, only the project on the
  Windows drive failed. Without the capability that asks Codex for its folder, every project
  failed. The runs used Codex 0.171.0 on Linux and 0.178.0-alpha.5 on Windows.

#### Name the tools that Codex hides from a model

- **Context:** In one Codex session, an agent had nine of ten image tools, and exactly `image_warp` was missing
  ([issue 196](https://github.com/markur4/ltcook-pantry/issues/196)). The server registered all ten, and `just check-codex` passed, because it
  compared only what the servers register.
- **Cause:** Codex gives a model at most 64,000 bytes of tool definitions from plugins with an open manifest, which is `plugin/plugin.json` here, and
  8,000 bytes for one tool ([source](https://github.com/openai/codex/blob/main/codex-rs/core/src/mcp_tool_exposure.rs)). It counts the
  description of the server again with every tool. Servers and tools come in alphabetical order. What does not fit is hidden, or, for a
  model with tool search, found only by a search. Codex also cuts each description at 1,000 characters.
- **Decision:** `just check-codex` starts one turn against an endpoint of its own and compares the tools in the request with those that
  the servers register. It names the hidden ones and fails when there are any. A
  [guide](How-To-User-Guides.md#find-a-tool-that-codex-does-not-offer) says where to look.
- **Evidence:** With version 0.61.0 and Codex 0.178.0-alpha.5 on Windows, a model without tool search gets 20 of 29 tools, with 62,784 bytes. The next
  one would need 3,497. The same servers without the open manifest had no such limit. With the image server alone, all twelve image tools
  arrived. That the first session met the same limit fits its nine names, but nobody could look into it.
- **Solved since 0.62.1:** Codex now reads [a manifest of its own](#give-codex-a-manifest-of-its-own), which has no such limit.

#### Show an HTML report in the conversation in Codex

- **Context:** The ChatGPT app on an iPhone opens an HTML file as source code
  ([Codex issue 23631](https://github.com/openai/codex/issues/23631)). It can show interactive content through OpenAI's
  plugin Visualize, but the instructions of Visualize say that a request for a standalone file is no request for
  a visualization. So Codex only linked its reports ([issue 173](https://github.com/markur4/ltcook-pantry/issues/173)).
- **Decision:** The skill `html-report` tells Codex to deliver both: the file, and a preview that it writes for Visualize from the
  same data. Without Visualize, or when a part needs the desktop, the message holds a summary. The skill never publishes the
  report.
- **Exception to requirement 3:** The skill is for one harness, because only the ChatGPT app has the problem.
  Its metadata keeps it away from the others. `disable-model-invocation: true` in `SKILL.md` hides it from the models of
  [Claude Code](https://code.claude.com/docs/en/skills#control-who-invokes-a-skill) and
  [Pi](https://pi.dev/docs/latest/skills), as their documentation says. Codex ignores that field and reads `agents/openai.yaml`, which allows the
  model to choose the skill. Codex 0.171 and 0.178 offer it without that file too. The file is there in case a later
  version honors the field.
- **The name carries the trigger:** Codex gives its list of skills 2 % of the context. When the list is longer, it drops the
  descriptions. On the computer of the test, the model saw more than 30 skills and no description. So the skill is called what
  people ask for, and the description only helps where it fits.
- **A preview of its own, not the report:** Visualize takes a fragment without `<html>`, blocks most addresses and styles the controls
  itself. In one trial the agent copied the report's styles, and the filter became wider than the screen. The skill now
  forbids that. It also asks for few lines per row: a first draft gave each column a line, and ten orders were 2,700 pixels high
  in place of less than 1,000.
- **Evidence:** With the skill, the agent wrote a preview in 8 of 8 runs, and each one worked in a desktop browser. Without it,
  0 of 3 runs wrote one ([results](../evals/RESULTS.md#html-report-in-codex-2026-12-25)).
  In a separate check, the user confirmed that the ten-order preview, its status filter and the linked file worked
  in the ChatGPT app on an iPhone.
- **Limits:** The trials covered one model and one small table. The exact widths and row counts were checked in a desktop
  browser. The iPhone check did not cover sorting.
- **Trade-offs:** The agent writes the content twice and reads two skills, about half as many input tokens again. The preview depends on a
  preview feature of OpenAI. When an app does not support it, the message shows a raw line with a path, so the
  skill asks for the main result in words too. Visualize itself asks for one short conclusion at most and for no table beside
  the preview. The skill allows up to three sentences and keeps the rule about the table.
- **Alternatives:**
  1. A tool that turns a report into a fragment. It would have to rewrite any page, its scripts and its layout for a phone.
  2. A hosted page. It renders everywhere, but the report would leave the computer.
  3. A picture or a PDF. The filters would be lost.
  4. A sentence in the servers' instructions. It would enter every session and has no room for the four cases.
- **Reconsider** when the ChatGPT app renders HTML files itself.

#### Measure components with `claude plugin eval`

- **Context:** A component stays only when it changes what an agent does. That
  needs the same task with and without the plugin, several times.
- **Decision:** The cases in `evals/` run with Claude Code's own
  `claude plugin eval`. Each case grades the resulting file and the route to it.
  [evals/README.md](../evals/README.md) says when a component is worth keeping.
- **Rationale:** The command runs both arms in a sandbox, counts cost and writes
  a report. A runner of our own would repeat that.
- **Hidden dev routines:** They write a file in a format that the agent cannot know
  without reading the script. A correct file shows the routine's output, and the
  `ran-the-dev-routine` grader shows that the routine ran. Both are needed.
- **Control case:** One task has no fitting dev routine. It shows whether the list
  misleads an agent, and what the list costs where it cannot help.
- **Alternatives:** LTCook's own eval runner, which depends on LTCook. Headless
  sessions with a script, which would need their own sandbox and report.
- **Trade-offs:** The sandbox blocks `git` in the shell on Fedora, so Deliver cannot
  be compared with plain Git yet. It also hides Homebrew's programs on Linux, so
  `just` must come from the system's package manager. The runs use the plan of
  whoever starts them.

#### Count tool choices in session logs

- **Context:** The sandbox of `claude plugin eval` blocks `git`, so the cases cannot show
  whether an agent picks the Git tools. A tool that nobody picks is no help.
- **Decision:** `just tool-choice` reads Claude Code's session logs. For each job it counts
  the calls of the pantry's tool and the same job done by hand.
  [What counts](../evals/README.md#count-what-agents-choose) is in the eval README.
- **Result:** Agents chose the tools for commits, pushes, pull requests, merges and
  worktrees in 130 of 143 cases, `git_deliver_status` in 3 of 40 and `file_inspect` in
  0 of 145 ([results](../evals/RESULTS.md#choice-of-tools-in-real-sessions-2026-12-15)).
  The status then [learned what agents had asked `gh` for](#show-any-pull-request-in-the-status),
  and `file_inspect` was first removed and then
  [replaced by LTCook's explorer](#explore-structured-files-with-ltcooks-file-explorer).
- **Only for this repository:** The count is no part of the plugin. It serves whoever
  changes the tools, and the format of the logs is Claude Code's own and not documented.
- **Privacy:** Session logs hold private text. The count prints numbers, dates, model
  names and shortened session IDs, and nothing else from a log.
- **Alternative:** Sessions started by a script in a sandbox of our own. They would compare
  with and without the plugin, but cost model usage and need a stand-in for GitHub.
- **Limits:** The count shows a choice and not a benefit. The sessions come from one user,
  whose own instructions ask for the Git tools. For the benefit of Deliver, the
  [trial](#keep-all-five-deliver-tools) stands in.

#### Shorten long shell output with a hook

- **Context:** LTCook has two studies of output compression. Its qualification uses
  compression by default in managed Pi sessions, for qualified completed Bash results,
  diagnostic `.log` reads and some MCP results. In its matched run with a context of
  8,192 tokens, the session with compression found 7 of 7 facts and never compacted.
  The session without it found 5 of 7 and compacted four times. Claude's context is far
  larger, so the gain for Claude may be smaller. LTCook's study of hosted compression
  deferred automatic compression, and every routed band in it missed at least one
  screening threshold. [Issue 17](https://github.com/markur4/ltcook-pantry/issues/17)
  asked whether a Claude Code hook can shorten the output of the built-in shell tool,
  while the full output stays readable.
- **Decision:** The mechanism works: the model gets the short text and can read the
  rest. The rule of the test hook does not yet meet the requirement, because it hid a
  line that the task needed, and the model had to read the saved file.
  [Issue 48](https://github.com/markur4/ltcook-pantry/issues/48) describes the hook for
  the plugin. It is deferred and not built.
- **Why it is deferred:** In the session logs of one computer from 2026-12-09 to
  2026-12-14, 169 shell outputs were longer than 4,000 characters. Only 4 % of their
  characters came from checks, tests and builds. The rest was mostly files, diffs and
  listings that the agent had asked to read, and shortening those would hide what it
  wanted. The split follows the description of each call, so it is approximate. Look at
  it again when session counts show that logs fill the context.
- **The test:** a throwaway PostToolUse hook shortened Bash output above 4,000
  characters. It kept the first and last 10 lines and up to 40 lines with "error",
  "fail" or "warn", saved the full text in a file and named the file at the top. A
  script printed 19,469 characters, and one fact stood only in the part that the hook
  left out. Claude Code 2.1.346 ran the task with Claude Haiku 5.5:

| Question | Answer |
| --- | --- |
| Does the model receive the shortened text? | Yes, in 3 of 3 runs: 1,201 characters. Two runs quoted the hook's first line as the first line of the output. |
| How much time does the hook add? | 57.6 ms for a call that it shortens and 56.6 ms for one that it leaves unchanged, as medians of 20 calls without a model. The hook's own work adds about 1 ms. The rest is the start of a Node process for every Bash call, which this measurement does not divide further. |
| Can the full output be read back? | Yes, in 3 of 3 runs, with Grep or `grep` on the saved file. |

- **The format:** the hook returns `updatedToolOutput` inside `hookSpecificOutput`. It
  copies the Bash tool's own result and replaces only `stdout`, because the
  [hooks reference](https://code.claude.com/docs/en/hooks.md) asks for a value of the
  same shape as the tool's result.
- **A rule the hook needs:** it leaves a command unchanged when the command names the
  folder of the saved files. Otherwise it would shorten the reading of the full text
  as well.
- **A side effect:** the test hook wrote the full text into a folder inside the opened
  project and never removed it.
- **Time and cost:** the runs with the hook needed one more turn, because the task asked
  for the fact that the hook left out. They took 5.3 to 6.6 s by Claude Code's own
  count, and the run without the hook 3.0 s. The costs were 0.26 to 0.34 cents with the
  hook and 0.37 cents without it. One run without the hook allows no conclusion about
  cost.
- **Limits:** four runs on one model and one made-up log, so the saving in real work is
  not measured. Which lines the hook keeps decides whether facts get lost: in LTCook,
  the first and last lines alone kept 12 of 28 critical lines. The first run with the
  hook also had a connector to Claude's documentation, 8 more tools and one more
  built-in plugin, which the other runs lacked. Not tried on Windows, where the shell
  tool can be PowerShell, or with output above 30,000 characters, which Claude Code
  handles in its own way.

### Methods and documents

#### Own the text of the three methods

- **Context:** The design, plan and goal methods existed here, in LTCook and in
  personal skill collections, and an edit in one copy did not reach the others
  ([issue 21](https://github.com/markur4/ltcook-pantry/issues/21)).
- **Decision:** The pantry owns the text of these methods. A personal skill
  collection should load the plugin's skills and keep no copy of its own. LTCook's
  copy is not kept in step.
- **Rationale:** Requirement 4 lets LTCook depend on the pantry and never the
  reverse, so only the pantry can be the source.

#### Let a Goal run without approvals

- **Context:** The goal skill asked for approval of the exact Plan and Goal, again after each
  material change, and it required a maximum for repeated attempts. In one real Goal, Codex asked
  twice within eight minutes, although its own permission prompts were off. First it asked for
  approval of the Plan. Then it asked to go beyond three attempts, a limit that it had chosen
  itself. In another Goal, it applied a limit of the user to work that the user had asked for later.
- **Decision:** The request to pursue a Goal approves the Goal, its Plan and every later revision.
  The agent changes its approach and reports that afterwards. Only limits that the user named bind
  it. The [goal skill](../plugin/skills/goal/SKILL.md#work-without-asking-for-approval) lists the
  changes that still need an answer.
- **Rationale:** A Goal is for work that goes on without the user. What works is found out
  on the way, so the Design and the Plan change after almost every result. "Material" has no clear
  border, and a careful agent then asks too often.
- **Alternatives:**
  1. Approve the first Plan and leave later changes to the agent. The user still has to wait for
     the first question, which they have already answered by starting the Goal.
  2. Define "material". Every definition leaves cases open, and each one stops the work.
  3. Leave it to each user to say "you need no approvals". The user in the case above did that, and
     the limit still stood in the Goal's files afterwards.
- **Unchanged:** A Plan outside a Goal needs approval as before, and so does the removal of a feature.
- **Evidence:** Claude Haiku 5.5 read the old or the new text and eleven invented situations, five
  times each, and said whether it goes on or asks. In the five where work should go on, the old text
  stopped it 25 of 25 times and the new one never. In the six where it should ask, such as before it
  deletes data or at a limit of the user, it asked 30 of 30 times with both texts. A draft still
  stopped it in 2 of 5 runs when the user had approved a Plan before the Goal. The exception was then
  moved to the main rule, and that situation was worded more clearly.
- **Limits:** One small model described its next step. Nobody has measured a whole Goal yet.
- **Trade-offs:** An agent can work longer in a wrong direction before the user notices. It
  therefore reports each change, and it stops when different approaches bring no improvement. A
  user who wants to see the Plan first has to say so.

#### Define the work terms in one glossary

- **Context:** Pass and Task were defined in the plan skill, in LTCook and in the
  author's personal instructions. The wording had drifted: only the plan skill left
  out that a Pass is authorized and autonomous. People look for terms in `docs/`, but
  Claude Code installs only `plugin/`, and Codex offers an agent nothing else of the
  repository, so an agent in another repository never sees `docs/`.
- **Decision:** [Domain terminology](Explanations.md#domain-terminology) in
  `docs/Explanations.md` is the only definition of the work terms, from Design to
  Action. The build writes the skill `glossary` from that section, and a test fails while
  the two differ. The three methods link to the skill. Instructions outside the pantry
  should name it and keep no copy. The
  [sync policy](README.md#keep-the-glossary-and-its-skill-in-sync) holds the rules.
- **Rationale:** People and agents read the same text, each where they look for it. The
  place and the heading are those of LTCook's glossary.
- **Alternatives:**
  1. A file inside the `design` skill, as in version 0.14.0. Every installation had it, but
     other instructions could name it only by its path, and people did not find it in
     `docs/`.
  2. Only the page in `docs/`. No installed plugin contains that page.
  3. The skill as the source, with a link from `docs/`. People would then have to read and
     change the terms in a file that is written for agents.
  4. A link to LTCook's glossary. It breaks requirement 4.
- **Exception to requirement 2:** The skill was not measured against plain Claude Code. It
  replaces copies of the same table and is not meant to make an agent faster.
- **Trade-offs:** The skill's description enters every session. The definitions themselves
  are seen only when an agent opens the skill, so instructions have to say when to read it.

#### Name the whole work, and size the Passes in it

- **Context:** Plans with several Passes opened many pull requests, and nothing on GitHub showed
  which Plan they belong to. There was no term for the work from approval to its end. A Pass had
  no size, and the Plan skill allowed a split whenever parts "can be integrated independently",
  which is almost always true. The effort labels said only how well issues can be batched.
- **Decision:** The glossary defines **Job**, describes Pass and Task by what separates them, names
  three reasons to split a Pass, explains the labels `effort/E1` to `effort/E3` by these terms, and
  sets the form of titles such as `[Plan #84 | Pass 2 of 4]`. A Plan with several Passes has an
  issue, whose number stands in the titles and which lists its pull requests.
- **Rationale:** The number in "Pass 2 of 4" means something only when the size of a Pass is clear.
  The title names the Plan and not the Job, because a second Job can finish the Plan of a failed one.
  The labels and titles stand next to the terms they use, where every harness and every repository
  can reach them.
- **Alternatives for Job:** _Turn_ means a whole request in Codex and one round of a loop in Claude's
  Agent SDK. _Run_ is a common verb. _Plan_ is the document, not the work. _Mission_ is free, but
  the author prefers an everyday word.
- **Alternatives for the titles:** One pull request for a whole Plan, with each Pass merged as a part.
  GitHub merges a pull request only as a whole. Its stacked pull requests need force-pushes.
- **Evidence:** A fresh Claude Haiku labelled 29 open issues of six repositories by the new text alone,
  without seeing the old labels, and wrote three titles. With a draft it was sure about 11 labels, with
  the corrected text about 17. All titles had the agreed form both times. "Not worth merging
  alone" was dropped as the meaning of E3, because it fitted none of five small issues: even a tiny
  fix is useful by itself.
- **Limits:** One small model and 29 issues show unclear sentences, not how well agents follow the rules
  in daily work. Four sentences were corrected after the last test, and one was added. No tool checks a title.
- **Trade-offs:** The skill grew from 2,000 to about 5,300 characters. "Small" and "clear" remain a
  judgment.

#### List every lost feature before a port

- **Context:** `file_inspect` was new code with fewer features than LTCook's file explorer,
  which also had XML, CSV, search, filters, statistics and paging. The approved Plan
  listed the formats that the tool would read and not what it left out. The owner assumed
  a port. A later comparison of four reading questions on files of mixed sizes then led to
  its removal in version 0.19.0, without the owner's consent. Version 0.24.0 brought LTCook's
  explorer [back as a port](#explore-structured-files-with-ltcooks-file-explorer). The web tools also lack
  features of their original, such as filters by date and website, that the Plan did not
  name.
- **Decision:** A Plan that ports, rewrites, replaces or removes existing code has a table
  with every feature of the old version: kept, changed or lost. The user approves each
  loss. Copying and adapting is the default, the old tests run against the new version,
  and the reviewer compares the result with the old code. In the pantry, a lost comparison
  is advice, and only the owner removes a component.
- **Alternatives:** A general instruction to mention limits. The Plan followed the instruction
  to set out exclusions, and still named only one of the losses.
- **Trade-off:** A port takes longer to plan, because someone has to read the old code
  first. A small rewrite can still be right, and the user then knows what it costs.
- **Evidence:** Not measured with an eval. The tools above are the cases.

#### Name code in every Task, and show only core patterns

- **Context:** A Task said what it does, but not which classes and functions it adds or
  uses. Names were first seen in the finished code.
- **Decision:** Each Task lists the names that other code will use and the existing ones
  it builds on. A code example appears only for a pattern that several Tasks share or an
  API that is new to the repository, and it is checked before the Plan is presented.
- **Alternatives:** An example in every Task makes the Plan long, and it goes stale
  during the work.
- **Trade-off:** Planning takes longer, because names and patterns are settled earlier.

#### Follow buildben's documentation structure

- **Context:** The guides, the reference and the explanations were spread over a README of
  393 lines, the Design and a component page. The author's other projects start from the
  scaffold [buildben](https://github.com/HisQu/buildben), which gives each kind of question
  its own page.
- **Decision:** `docs/` has buildben's six pages with their fixed names, and the README is
  an overview that links to them. [Choose a document](README.md#choose-a-document) says
  what belongs where. A test checks the outline, the links and their anchors.
- **Deviation:** `Design.md` stays as a seventh page. buildben has no page for decisions,
  and this repository keeps each decision with its evidence in one place.
- **Moved:** The component page became [Components](References.md#components) in the
  references. The file tree went to [Development](Development.md#repository-layout), and
  the standards and the Deliver contract went to [Explanations](Explanations.md).
- **Trade-off:** Links from outside to `docs/Components.md` and to sections of the old
  README no longer work.

#### Adopt buildben's conventions for checks, changelog and backlog

- **Context:** A merge to `main` publishes the plugin, and only the agent that merged had run
  the checks. The changelog kept everything up to version 0.29.0 in one section, so nobody could
  see what an update brings. The order of work stood in a roadmap issue and in this page, and
  both were out of date.
- **Decision:** GitHub runs the checks for each pull request and each merge, as advice. Each
  version has its own section in the changelog. [BACKLOG.md](../BACKLOG.md) orders the work, and a
  change that closes an issue also removes its entry. A form asks for the three parts that the
  issues already had.
- **Advice, not a gate:** A failure of GitHub or of an action should not stop a merge whose local
  checks passed. `RELEASE_REQUIRE_CI` in the [justfile](../justfile) records this.
- **Python since 0.46.0:** The image tools brought buildben's Python layout: `pyproject.toml` with
  a `dev` extra for Ruff, Pyright and pytest, `uv.lock`, `.python-version`, the `uv_build` backend
  and a `check-python` recipe that `just check` runs. The repository stays usable with pip.
- **Left out of the scaffold:** The configuration library AppRC, and the parts for installers,
  PyPI and React, because the pantry has none of them. The worktree recipes, because
  [two tools](#create-and-remove-worktrees-with-two-tools) do that job. The workflow that labels
  each issue of the owner as `accepted`, because agents open issues under the same account.
- **Trade-off:** A new order of work now needs a commit, where the roadmap issue needed only an
  edit. Versions before 0.29.0 stay in one section, and without Git tags no link compares two
  versions.

#### Keep every lasting decision in the Design

- **Context:** The Plan template collected answers under Settled Questions, and no rule
  sent them back to the Design. In one real pair of documents, a data format was
  decided only in the Plan, and the Design still listed an answered question as open.
- **Decision:** A decision that still matters to a reader of the merged code belongs in
  `DESIGN.md`, whenever it is made. `PLAN.md` holds what stops mattering after delivery.
  A discovery updates the Design first and then the Plan. The sections for deferred and
  settled questions exist only until the Plan is presented, and the file tree moves from
  the Design to the Plan. At delivery, the decisions go where the repository keeps its
  decisions, or into the pull request when it has no such place. The final Plan goes
  into the pull request.
- **Alternative:** Keeping the question sections until the approval shows each question
  with its source while the user decides. The Plan would then change right after it was
  approved. Without them, the user approves exactly the text that stays.
- **Trade-off:** An approved Plan can change. Its revision number rises, the approved
  revision stays retrievable, and a material change needs a new approval, except
  [in a Goal](#let-a-goal-run-without-approvals).
- **Evidence:** Not measured with an eval. The two documents above are the only case.

#### Leave Instruction Audit out

- **Context:** Instruction Audit was proposed as the first tool because Claude
  Code appeared to have no equivalent.
- **Finding:** Claude Code has `/doctor prompt-audit`. It reports contradicting
  files, missing paths and commands, and outdated prompting across `CLAUDE.md`,
  `AGENTS.md`, rules, skills, commands and subagents, then proposes edits.
  [Documentation](https://code.claude.com/docs/en/memory#audit-your-instruction-files)
- **Scope:** The instructions that Claude Code 2.1.346 gives the audit say what it may
  read. They were read in the installed program on 2026-12-28.

  | Instructions | Does the audit read them? |
  | --- | --- |
  | Files that an instruction file imports from inside the project | Yes |
  | Imports with an absolute path, `~` or `..`, and files behind a symbolic link | No. The report only names them |
  | Reference files of a skill inside the project | Yes, when the link is relative |
  | Skills, commands and subagents of plugins | Yes, but it proposes no edits |
  | Hooks, other settings and the MCP configuration | No, because they can hold secrets |
  | Automatic memory under `~/.claude/` and the texts of MCP servers | Not mentioned |
  | Instruction files of other harnesses | `AGENTS.md` and rule files such as `.cursorrules`. A folder such as `~/.codex/` is not mentioned |

  The skipped files are read when the user names their folder, because the rule covers
  only paths that the audit finds itself. `/claude-api prompt-audit ~/shared/instructions`
  starts the same audit for one folder.
- **Decision:** Leave it out under requirement 2. The largest gap, instructions that are
  shared through an import or a link, closes when the user names the folder. No case is
  known in which a contradiction in one of the other places caused harm.
- **Trade-off:** The built-in audit relies on the model and serves Claude Code
  only. LTCook's version verifies each quoted line against the file. The table shows what
  the audit is told, not what a run did, since only the user can start `/doctor`.
  Reconsider the decision if a run misses a folder that the user named, if the built-in
  audit proves unreliable, or if another harness needs one.

## Open questions

- **What are the system line, the programs and the variables worth?** Nobody has measured
  them. A fair test needs a computer on which programs are missing, or Codex inside WSL.
- **Does the dev routine list help other models?** It helped Claude Haiku 5.5 and,
  in a small test, Claude Sonnet 5.5 ([results](../evals/RESULTS.md)). Opus and Fable
  are not measured.
