# Components

This page names every component of the pantry and every agent tool of its origin,
[LTCook](https://github.com/markur4/LTCook-classic): where it lives, what it does, and
whether the pantry has it, plans it or leaves it out. The
[roadmap](https://github.com/markur4/ltcook-pantry/issues/24) holds the order of
work. Update this page in the same change that closes an issue.

## In the pantry

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| `design`, `plan`, `goal` | Both, separate texts | Ready | Skills that guide an agent from an idea to an approved plan, or toward a goal. They share one [glossary](../plugin/skills/design/references/glossary.md) of work terms. | Not measured. They bring fixed templates and approval rules. |
| `dev_routines_list` | Pantry | Ready | Lists `just` recipes, package scripts and the scripts in `agents/dev/` with the command that runs them. | Agents used an existing routine that they otherwise missed ([results](../evals/RESULTS.md)). |
| Session-start hook | Pantry, for Claude Code | Ready | Puts the same list into the context of a session. | Measured together with `dev_routines_list`. |
| Server instructions and tool descriptions | Pantry | Ready, [effect open](https://github.com/markur4/ltcook-pantry/issues/3) | Tell the model when to use the dev routine list and the Deliver tools, and that reading stays with plain Git. | Not measured. The sandbox of `claude plugin eval` blocks `git`, so the choice of tools cannot be measured yet ([issue 4](https://github.com/markur4/ltcook-pantry/issues/4)). |
| `deliver_status` | Both, separate code | Ready | Shows branch, changes, pull request and checks. | Not compared with plain Git. One call replaces about three commands before a merge ([trial](Design.md#keep-all-five-deliver-tools)). |
| `deliver_commit` | Both, separate code | Ready | Commits only the named files, signed when Git is set up for it. | Not compared with plain Git. It leaves other files out and says when the signer does not answer. |
| `deliver_push` | Both, separate code | Ready | Pushes the branch and reads the remote back. | Not compared with plain Git. Success means that the commit reached the remote, and it never forces. |
| `deliver_pr` | Both, separate code | Ready | Opens or updates the branch's pull request. | Not compared with plain Git. Title and body need no shell quoting, and no second pull request appears. |
| `deliver_merge` | Both, separate code | Ready | Merges exactly the verified commit and cleans up. | Not compared with plain Git. One call replaces the longest script of a delivery. |
| `worktree_create` | Pantry. LTCook has a recipe and a command | Ready | Creates a branch in its own worktree, at one agreed place and from the newest target branch. | Not compared with plain Git. Git has no agreed place and does not fetch first. |
| `worktree_remove` | Pantry. LTCook has a recipe and a command | Ready | Removes a merged worktree and its branch. | Not compared with plain Git. Git deletes ignored files such as `.env` without a word and does not look for a merge ([decision](Design.md#create-and-remove-worktrees-with-two-tools)). |
| Worktree hook command | Pantry, for Claude Code settings | Ready | Gives Claude Code's own worktrees the rules of the two tools, when the user's settings name it. | Not compared. It is a second way to reach the two tools above. The plugin registers no hook, because a hook replaces Claude Code's way for everybody. |
| `file_inspect` | Pantry. LTCook has `ltcook_explore_file` | Ready | Returns a small JSON, YAML, TOML or Markdown file whole and a large structured one as an overview, then one value, or one section of a long document. | Fewer characters than Read or Grep in 7 of 8 tasks on real files. Its heading map lost to a Grep for the headings and was removed ([decision](Design.md#read-structured-files-and-long-documents-with-file_inspect)). |
| `web_search`, `web_fetch`, `web_content`, `web_verify` | Pantry. LTCook has `ltcook_web_search`, `ltcook_web_fetch`, `ltcook_web_content` | Ready | Search through SearXNG, which the server starts in a container when no address is set, read pages as Markdown, read stored answers in parts or find words in them, and check quotes word for word. | Alone, not compared with Claude Code's WebSearch and WebFetch. Both test questions of issue 15 found pages that answer them ([decision](Design.md#search-the-web-through-a-searxng-container-that-the-server-starts)). |
| `web-researcher` subagent | Pantry, Claude Code only. LTCook has none | Ready | Researches a question with the four web tools and answers with each fact's address and a quote that `web_verify` found in the page. | Answered 9 of 9 questions, as Claude Code's general-purpose subagent with WebFetch did, for 7.5 instead of 17.9 ct on Haiku 5.5, one run each ([results](../evals/RESULTS.md#web-research-subagent-2026-12-15)). |

LTCook has one tool, `ltcook_deliver`, with 16 actions. The pantry's five tools cover
its status, commit, push and pr actions, and, through merge, its integrate, cleanup
and recover actions. The Deliver rows are not compared with plain Git, because the
sandbox of `claude plugin eval` blocks `git`. "Separate texts" and "separate code"
mean that a change in one repository does not reach the other.

## Planned

Each of these is built only when a measurement or a comparison speaks for it. The
linked issue holds the evidence. "To test", "to compare" and "to decide" mean that an
experiment comes before any building. "Deferred" means that the first results spoke
against it.

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| Warning before a new script | Nowhere yet | Planned, [7](https://github.com/markur4/ltcook-pantry/issues/7) | Points an agent to an existing dev routine when it writes a script. | Little room is left: with the list, agents ran the routine in nearly every measured run. |
| Semantic search | LTCook: `ltcook_repo_search` | Deferred, [13](https://github.com/markur4/ltcook-pantry/issues/13) | Finds code by meaning. | Not yet: it found the right file for three of six questions. |
| Output compression | LTCook: `ltcook_original_tool_output` reads the full text back | Planned, [48](https://github.com/markur4/ltcook-pantry/issues/48) | Shortens long command output and keeps the full text readable. | A test hook kept the first and last 10 lines and up to 40 error lines. Claude Haiku 5.5 got 1,201 of 19,469 characters and read the left-out fact from the saved file in 3 of 3 runs ([test](Design.md#shorten-long-shell-output-with-a-hook)). The saving in real work is not measured. |
| Instruction audit | LTCook: `ltcook eval audit` | To test, [19](https://github.com/markur4/ltcook-pantry/issues/19) | Finds contradictions in instruction files. | Left out so far, because Claude Code has an audit. The issue tests what that audit reads. |

## Not planned

| Component | Lives in | State | What it does | When it beats the built-in way |
| --- | --- | --- | --- | --- |
| File outline | LTCook: `ltcook_ried` | Not planned: plain search returns less and adds line numbers | Returns the signatures in a file without the bodies. | In none of seven files ([comparison](Design.md#leave-the-file-outline-and-locate-to-claude-codes-own-search)). |
| Locate | LTCook: `ltcook_repo_locate` | Not planned: for distinctive names, plain search finds the same places | Finds a symbol and labels definitions and references. | Not expected. Its labels come from a text search, which finds mostly wrong places for a common name ([comparison](Design.md#leave-the-file-outline-and-locate-to-claude-codes-own-search)). |
| Trace | LTCook: `ltcook_repo_locate` | Not planned, [11](https://github.com/markur4/ltcook-pantry/issues/11): on the pantry's own code it gave the same answers as plain search, with more turns | Collects the deciding lines for several leads in one call. | Not in six questions on Haiku 5.5 ([decision](Design.md#leave-trace-to-claude-codes-own-search)). |
| BugHunter | LTCook: a background service, not a tool | Not planned: the author dropped it for the pantry | Investigates failures in LTCook and can propose or run repairs. | No evidence. |
| Summarize | LTCook: `ltcook_summarize` | Not planned: slower and no replacement for reading | Summarizes a text with a small local model. | In LTCook's measurement it took about 10 s longer, and a source read was still needed. |
| Session memory summaries | Nowhere: removed in LTCook | Not planned | Summarized a session continuously. LTCook still records the conversation, which the next row searches. | No evidence. |
| Conversation history | LTCook: `ltcook_conversation_history` | Not planned: it needs LTCook's stored conversations | Searches earlier messages of a chat and of its team. | Only inside LTCook. |
| Team, Workflow Documents, Restart | LTCook: `ltcook_team`, `ltcook_workflow_document_write`, `ltcook_restart` | Not planned: they belong to LTCook's managed sessions | Coordinate agents, write LTCook's planning documents, and restart LTCook. | Only inside LTCook. |
| Agent status for evals | LTCook: `ltcook_eval_agent_status` | Not planned: it serves LTCook's own evals | Reads the state of an agent in a team. | Only inside LTCook. |

## Names that mislead

- **`ltcook_worktree`** creates no worktree. It reports the path of one to LTCook's
  interface.
- **`ltcook_workspace`** is no tool. It is the name of an MCP server of LTCook.
- **`ltcook_ried`** is one tool with several sections: inventory, Git details, a
  directory map, a source outline and workflows. Only the outline has a row here. The
  workflows section is what `dev_routines_list` does in the pantry.

_LTCook's tools as of its commit `60ea417`, the open issues as of 2026-12-14._
