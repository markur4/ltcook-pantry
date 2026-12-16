# Examples

[Documentation](README.md) · [Explanations](Explanations.md) · [How-to user guides](How-To-User-Guides.md) · [References](References.md) · [Development](Development.md) · [Design](Design.md)

- [Claude Code settings for everyday use](#claude-code-settings-for-everyday-use)
- [A change from worktree to merge](#a-change-from-worktree-to-merge)
- [Instructions that use the work terms](#instructions-that-use-the-work-terms)
- [The dev routine list without Claude Code](#the-dev-routine-list-without-claude-code)
- [The repository state at session start](#the-repository-state-at-session-start)

Each example is complete and says when to choose it. The results were recorded with the
server of this repository in a small scratch repository; long commit IDs and temporary
folders are shortened.

<br>

# Claude Code settings for everyday use

Choose this setup when an agent should deliver approved work without a prompt for each
step, and when Claude Code's own worktrees should follow the pantry's rules. This is a
complete `~/.claude/settings.json`. If you already have one, merge the entries into it:

```json
{
  "extraKnownMarketplaces": {
    "ltcook-pantry": {
      "source": { "source": "github", "repo": "markur4/ltcook-pantry" }
    }
  },
  "enabledPlugins": {
    "pantry@ltcook-pantry": true
  },
  "permissions": {
    "allow": [
      "mcp__plugin_pantry_pantry__git_deliver_status",
      "mcp__plugin_pantry_pantry__git_deliver_commit",
      "mcp__plugin_pantry_pantry__git_deliver_push",
      "mcp__plugin_pantry_pantry__git_deliver_pr",
      "mcp__plugin_pantry_pantry__git_deliver_comment",
      "mcp__plugin_pantry_pantry__git_worktree_create",
      "mcp__plugin_pantry_pantry__dev_routines_list",
      "mcp__plugin_pantry_pantry__file_inspect",
      "mcp__plugin_pantry_pantry__web_search",
      "mcp__plugin_pantry_pantry__web_fetch",
      "mcp__plugin_pantry_pantry__web_content",
      "mcp__plugin_pantry_pantry__web_verify",
      "mcp__plugin_pantry_pantry__web_code_search",
      "mcp__plugin_pantry_pantry__web_code_fetch"
    ]
  },
  "hooks": {
    "WorktreeCreate": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/plugins/marketplaces/ltcook-pantry/plugin/server/pantry.mjs\" worktree-hook create",
            "timeout": 300
          }
        ]
      }
    ],
    "WorktreeRemove": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "node \"$HOME/.claude/plugins/marketplaces/ltcook-pantry/plugin/server/pantry.mjs\" worktree-hook remove",
            "timeout": 300
          }
        ]
      }
    ]
  }
}
```

- The first two entries are what `claude plugin marketplace add` and
  `claude plugin install` write. The install commands also download the plugin, so run
  them as [described](How-To-User-Guides.md#install-it-in-claude-code) and leave these
  entries to them.
- `git_deliver_merge` and `git_worktree_remove` are left out on purpose, so Claude Code
  still asks before a merge and before a removal. Add them when your own instructions
  already say when a merge is approved.
- The hooks replace Claude Code's way to create worktrees completely. Read the
  [warning about `.worktreeinclude`](How-To-User-Guides.md#give-claude-codes-own-worktrees-the-same-rules)
  first.

This file was checked as JSON. Its parts were tested one by one and not together in one
fresh installation.

<br>

# A change from worktree to merge

Choose this order when a change should leave your current checkout alone. The scratch
repository has a justfile, a branch `main` and no remote. An agent makes these calls; you
do not type them.

**1. Create the branch in its own folder.**

```text
git_worktree_create { "branch": "feat/add-pepper" }
→ success: checkout ~/_WORKTREES/kitchen/feat/add-pepper, base main, commit 3408a8d
```

**2. Change the files there, then commit only the ones that belong to the change.** The
folder also contains a file `notes.txt`, which stays out.

```text
git_deliver_commit { "checkout": "…/feat/add-pepper", "paths": ["justfile"], "message": "feat: add a pepper recipe" }
→ success: commit 76937e7, signed false
```

**3. Look at the state before the merge.** The branch is one commit ahead, and `notes.txt`
shows up as untracked.

```text
git_deliver_status { "checkout": "…/feat/add-pepper" }
→ success: head 76937e7, target main ahead 1 behind 0, changes ["?? notes.txt"]
```

**4. Merge exactly the commit that was checked.** With a remote, `git_deliver_push` and
`git_deliver_pr` come before this step, and the merge goes through the pull request.
`head` takes the full commit ID.

```text
git_deliver_merge { "checkout": "…/feat/add-pepper", "head": "76937e7…", "message": "Merge feat/add-pepper" }
→ success: commit f407d74 on main, branch kept in its worktree
  next: Once no session works in that worktree, remove it and its branch with `git_worktree_remove`.
```

**5. Remove the worktree.** The first attempt is refused, because `notes.txt` would be
lost. After the file is moved away, the second one succeeds.

```text
git_worktree_remove { "checkout": "…/feat/add-pepper" }
→ blocked: UNCOMMITTED_CHANGES, notes.txt. Commit or move them first.

git_worktree_remove { "checkout": "…/feat/add-pepper" }
→ success: branch feat/add-pepper removed, merged in main, empty folder feat/ removed too
```

The [Deliver](Explanations.md#deliver) and [worktree](Explanations.md#worktrees)
explanations say which rule stands behind each answer.

<br>

# Instructions that use the work terms

Choose this text when your own `AGENTS.md` or `CLAUDE.md` speaks of Passes and Tasks. It
replaces a table of your own:

```markdown
## Work terms

Design, Plan, Pass-Preparation, Pass, Task, Step and Action have fixed meanings. The
`pantry:glossary` skill defines them, and no other file does. Read it before you plan,
assign, review or report work. In Pi the skill is called `glossary`.
```

The [guide](How-To-User-Guides.md#use-the-work-terms-in-your-own-instructions) explains
what an agent sees and when.

<br>

# The dev routine list without Claude Code

Choose this when a harness has no session-start hook for the pantry, or to see what an
agent gets. The scratch repository contains this `justfile`:

```just
# Cook the soup
cook:
    echo "soup is ready" > soup.txt

[group('Checks')]
taste:
    grep -q ready soup.txt
```

It also has a `package.json` with one script and an executable `agents/dev/weigh.sh`:

```json
{ "scripts": { "serve": "node serve.js" } }
```

```shell
#!/bin/sh
# Weigh every ingredient
wc -c *
```

Run the server's `session-start` command in that folder, with the path of your own
checkout of the pantry:

```shell
node ~/ltcook-pantry/plugin/server/pantry.mjs session-start < /dev/null
```

```text
Dev routines in this repository. Check here before you write a script.
justfile, run with: just <recipe>
    cook  # Cook the soup
    [Checks]
    taste
package.json, run with: npm run <script>
    serve
agents/dev/, run with: agents/dev/<file>
    weigh.sh  # Weigh every ingredient
Refresh or filter this list with the dev_routines_list tool.
```

The comment above a recipe or at the top of a script becomes its description. The folder
is no Git checkout, so nothing follows. In a checkout, the next example comes after the list.

<br>

# The repository state at session start

Choose this to see what a Claude Code session learns about other work. The names are
invented, and the form is that of the server. The session was started on `main`, another
agent works in the worktree `feat/pie`, and somebody merged three commits in the meantime:

```text
State of this repository at 16:41. Others may be working in it too, so check again before you rely on it.
main is 3 commits behind origin/main.
Worktrees, the most recently changed first:
- feat/pie: last commit 4 min ago, 2 uncommitted files, last changed less than a minute ago. /home/cook/_WORKTREES/menu/feat/pie
- main (this session): last commit 20 h ago. /home/cook/menu
Open pull requests, the 3 most recently updated:
- #12 (draft): feat/pie, "feat: 🥧 add a pie", updated 3 min ago
- #11: from outside the repository, title not shown, updated 2 days ago
Other Claude Code sessions that are busy now. Each may work outside the folder it was started in:
- "Pie recipe", busy for 9 min, started in /home/cook/menu
```

Print it for a checkout of your own with the command of the example above.
