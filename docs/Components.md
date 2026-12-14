# Components

This page names every component of the pantry and every agent tool of its origin,
[LTCook](https://github.com/markur4/LTCook): where it lives, what it does, and
whether the pantry has it, plans it or leaves it out. The
[roadmap](https://github.com/markur4/ltcook-pantry/issues/24) holds the order of
work. Update this page in the same change that closes an issue.

## In the pantry

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| `design`, `plan`, `goal` | Both, separate texts | Ready | Skills that guide an agent from an idea to an approved plan, or toward a goal. | Not measured. They bring fixed templates and approval rules. |
| `dev_routines_list` | Pantry | Ready | Lists `just` recipes, package scripts and the scripts in `agents/dev/` with the command that runs them. | Agents used an existing routine that they otherwise missed ([results](../evals/RESULTS.md)). |
| Session-start hook | Pantry, for Claude Code | Ready | Puts the same list into the context of a session. | Measured together with `dev_routines_list`. |
| `deliver_status` | Both, separate code | Ready | Shows branch, changes, pull request and checks. | One call in place of about three commands before a merge ([trial](Design.md#keep-all-five-deliver-tools)). |
| `deliver_commit` | Both, separate code | Ready | Commits only the named files, signed when Git is set up for it. | It leaves other files out and says when the signer does not answer. |
| `deliver_push` | Both, separate code | Ready | Pushes the branch and reads the remote back. | Success means that the commit arrived. It never forces. |
| `deliver_pr` | Both, separate code | Ready | Opens or updates the branch's pull request. | Title and body need no shell quoting, and no second pull request appears. |
| `deliver_merge` | Both, separate code | Ready | Merges exactly the verified commit and cleans up. | One call in place of the longest script of a delivery. |

LTCook has one tool, `ltcook_deliver`, for all five Deliver actions. "Separate
texts" and "separate code" mean that a change in one repository does not reach the
other.

## Planned

Each of these is built only when a measurement or a comparison speaks for it. The
linked issue holds the evidence.

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| Worktree tools | LTCook has recipes and a command | Planned, [18](https://github.com/markur4/ltcook-pantry/issues/18) | Create a worktree by one naming rule, and remove it only when nothing is lost. | Not measured. Every delivery of the [trial](Design.md#keep-all-five-deliver-tools) still needed a script for this. |
| Warning before a new script | Nowhere yet | Planned, [7](https://github.com/markur4/ltcook-pantry/issues/7) | Points an agent to an existing dev routine when it writes a script. | Little room is left: with the list, agents ran the routine in nearly every measured run. |
| File outline | LTCook: `ltcook_ried` | To compare, [10](https://github.com/markur4/ltcook-pantry/issues/10) | Returns the signatures in a file without the bodies. | Unknown until it is compared with Claude Code's LSP tool. |
| Trace | LTCook: `ltcook_repo_locate` | Planned, [11](https://github.com/markur4/ltcook-pantry/issues/11) | Collects the deciding lines for several leads in one call. | One good run so far. |
| Locate | LTCook: `ltcook_repo_locate` | To decide, [12](https://github.com/markur4/ltcook-pantry/issues/12) | Finds a symbol and labels definitions and references. | Probably not: the LSP tool knows real references. |
| Semantic search | LTCook: `ltcook_repo_search` | Deferred, [13](https://github.com/markur4/ltcook-pantry/issues/13) | Finds code by meaning. | Not yet: it found the right file for three of six questions. |
| Structured-file explorer | LTCook: `ltcook_explore_file` | Planned, [14](https://github.com/markur4/ltcook-pantry/issues/14) | Shows the shape of a large JSON, YAML, TOML or Markdown file and fetches exact parts. | For large files. A small file is cheaper to read whole. |
| Web search and fetch | LTCook: `ltcook_web_search`, `ltcook_web_fetch`, `ltcook_web_content` | Planned, [15](https://github.com/markur4/ltcook-pantry/issues/15) | Search through your own SearXNG, and read stored pages in parts. | Undecided: each side won one of two test questions. |
| Research subagent | Nowhere yet | Planned, [16](https://github.com/markur4/ltcook-pantry/issues/16) | Answers with quotes that code has checked against the pages. | Not built, so not measured. |
| Output compression | LTCook: `ltcook_original_tool_output` reads the full text back | To test, [17](https://github.com/markur4/ltcook-pantry/issues/17) | Shortens long command output and keeps the important lines. | LTCook's strongest result, on a small local model. Not tested with Claude. |
| Instruction audit | LTCook: `ltcook eval audit` | To test, [19](https://github.com/markur4/ltcook-pantry/issues/19) | Finds contradictions in instruction files. | Left out so far, because Claude Code has an audit. The issue tests what that audit reads. |

## Not planned

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| BugHunter | LTCook: a background service, not a tool | Not planned: dropped for the pantry by the author and by the assessment | Investigates failures in LTCook and can propose or run repairs. | No evidence. |
| Summarize | LTCook: `ltcook_summarize` | Not planned: slower and no replacement for reading | Summarizes a text with a small local model. | It did not. It took about 10 s longer, and a source read was still needed. |
| Session memory summaries | Nowhere: removed in LTCook | Not planned | Summarized a session continuously. LTCook still records the conversation, which the next row searches. | No evidence. |
| Conversation history | LTCook: `ltcook_conversation_history` | Not planned: it needs LTCook's stored conversations | Searches earlier messages of a chat and of its team. | Only inside LTCook. |
| Team, Workflow Documents, Restart | LTCook: `ltcook_team`, `ltcook_workflow_document_write`, `ltcook_restart` | Not planned: they belong to LTCook's managed sessions | Coordinate agents, write LTCook's planning documents, and restart LTCook. | Only inside LTCook. |
| Agent status for evals | LTCook: `ltcook_eval_agent_status` | Not planned: it serves LTCook's own evals | Reads the state of an agent in a team. | Only inside LTCook. |

## Names that mislead

- **`ltcook_worktree`** creates no worktree. It reports the path of one to LTCook's
  interface.
- **`ltcook_workspace`** is no tool. It is the name of an MCP server of LTCook.
- **`ltcook_ried`** is LTCook's repository inventory. Its parts are separate rows here,
  because the pantry judges them one by one.

_LTCook's tools as of its commit `60ea417`, the open issues as of 2026-12-14._
