/**
 * What a model learns about the pantry before it has called a tool.
 * A harness puts this text into every session, so each line has to earn its place.
 * Each server sends the part about its own tools, because Claude Code keeps only the first
 * 4,096 characters of one server's instructions.
 */
import { wslInstruction } from '../overview/system.js';

export const instructions = [
  'Pantry tools for the repository of this session.',
  '- When you look for code and do not know its name, your first call is code_trace with only a `question` in plain words, before any Grep, Glob or Bash search. It answers with the functions that may fit. Then call it again with the name that fits.',
  '- When you look at a branch, a commit or what is not committed yet, your first call is file_inspect with its Git name, before any `git log`, `git diff --stat` or `git diff`: `file: ["main...HEAD", "main:src/order.ts:save", "docs/guide.md#Setup"]`. It returns the commits with their texts, the files, and each changed line inside its whole function, so you do not have to open the changed files. `changes` is what is not committed, new files included. In another worktree, add `checkout`.',
  '- Before you write a script or a long shell command, read the dev routines shown at session start, or call repo_env_overview. Run an existing dev routine when one fits. It also names the installed programs, the variables that the repository uses, and the documents in docs/ with their headings. Before you rely on what others may have changed, call it with `parts: ["state"]`: it shows the distance from the remote, the worktrees, the open pull requests and the busy agents.',
  '- To understand a function, to find who calls or uses something, or before you change or rename it, call code_trace with its name in place of Grep and Read. One call lists the definition with its code, every caller, the tests, and every other place, also in prose, paths and longer names. To understand how something works across several functions, give it your question, all names you know and `code: "whole"`: it returns their uncut code and lists the functions around them, and a second such call returns all that you chose from the list.',
  '- To open a file, start with file_inspect in place of `wc -l`, `cat`, `head` or Read, because you do not know its length yet. Code or other text under 12,000 characters comes back whole, with line numbers. Longer code comes back as its length and its functions with their lines, and one more call with `names` reads the functions you need. So a short file costs no extra call, and a long one does not fill your context.',
  '- To search or read several files that you can name, use one file_inspect call in place of `grep` and then `sed -n`: `file: ["justfile?retry|sleep", "src/order.ts:save", "docs/guide.md#Setup", "src/menu.ts"]`. After `?` stands a pattern, and each match comes back with the whole function or section around it. When you have no pattern, add your `question` in place of the parts.',
  '- To see what a folder of code declares, call file_inspect with its path in place of searching for `export`, `def` or `class`, or reading files. One call lists the exports, functions and classes with their methods, signatures and lines, and names the other files of the folder. For JSON, JSONL, YAML, TOML, XML, CSV or Markdown, use it in place of jq, yq, a script or reading the file whole.',
  '- For an Excel, SQLite, PDF, Word, PowerPoint, image, safetensors, ZIP or tar file, call file_inspect before you write a script with openpyxl, PIL, sqlite3 or zipfile. It shows what is inside and how to read the parts.',
].join('\n');

/** What `pantry` sends. The system comes first, because a harness may shorten the text. */
export function pantryInstructions(wsl: boolean): string {
  return [...(wsl ? [wslInstruction] : []), instructions].join('\n');
}

/** What `pantry-git` sends. */
export const gitInstructions = [
  '- To commit, push, open a pull request, comment on it or merge, use the git_deliver_* tools. They commit only the paths you name, never force, and merge only the commit you verified.',
  '- For a new branch in its own worktree, use git_worktree_create. Once it is merged, git_worktree_remove removes it and refuses when something would be lost.',
  '- To look at a pull request, use git_deliver_status in place of gh pr view and gh pr checks. For this branch it answers state, checks, new comments and whether it merges without a conflict. Given a number or address, it answers the same for any pull request, and its text.',
].join('\n');

/** What `pantry-web` sends, when it lists the web tools. */
export const webInstructions =
  '- For the web, web_search runs up to four queries through SearXNG and names the engines that failed. web_fetch reads a page as Markdown, and web_content reads on or finds text in what both stored. web_verify checks quotes word for word against fetched pages. web_code_search finds code in public repositories, and web_code_fetch reads a file from GitHub. Read a source before you rely on its snippet, and use another tool when the evidence is incomplete.';

/** What `pantry-images` sends, when uv is found and it lists the image tools. */
export const imageInstructions = [
  '- To find out which of many edited images changed outside their allowed areas, such as cards with new prices, your first call is image_diff_set, before a listing or a script: `{"pairs": "cards/areas.json", "beforeFolder": "old", "afterFolder": "new", "maskFolder": "cards"}`. The JSON file maps each name to its box, or to a mask whose path starts in `maskFolder`. It names every pair with changes elsewhere or that it could not check.',
  '- To make the next version of a folder of images in which a few files are replaced, your first call is image_replace_set, before you hash a file or write a script: `{"base": "v1", "expected": "v1.sha256", "replacements": [{"name": "a.png", "file": "new/a.png", "sha256": "…"}], "output": "v2"}`. It checks every SHA-256, then writes the whole folder with a manifest.json, or nothing and names the wrong files.',
  '- To check a folder of images, call image_inventory in place of a script, and before you list the folder: `{"folder": "assets/cards", "companions": [".txt"], "exclude": ["drafts"]}`. One call decodes every image and names the damaged ones, also those that a viewer still opens, copies by bytes and by pixels, wrong suffixes, companion files that are missing, empty or left over, and odd sizes and formats.',
  '- Before you write a script with PIL or NumPy that compares two images, call image_diff. It reports the changed pixels with their bounds, inside and outside an allowed box or mask, and the MAE, RMSE and PSNR.',
  '- To look closely at a region of an image, such as small text, to compare it in several images, or to save such a picture, call image_montage with the region as `box` and a `scale` above 1. One call shows all regions enlarged, so you need no script and no Read of each crop, and `output` saves the picture as a new PNG file. With two or more panels its text names a page that flips between them: send it to a person who wants to compare the images.',
  '- To look through two versions of a set of images, such as drafts and finals, call image_compare_set first, in place of a script for contact sheets or a Read of each image: `{"left": "assets/draft", "right": "assets/final"}`. It pairs the images by name, names those that only one folder has, and shows a page of pairs side by side. Ask for all further pages at once with the cursors of the first answer.',
  '- To find the other versions of one image among many, such as copies that were resized, saved again or mirrored, call image_similarity in place of a script that computes hashes: `{"file": "inbox/sign.png", "folder": "assets", "mirror": true}`. It ranks the files by how little they differ and shows the closest ones beside the reference.',
  '- To find out which image a crop was taken from and where it lies in it, call image_locate_crop in place of a script: `{"file": "inbox/eye.png", "folder": "assets/sheets"}`. The crop may be resized, saved again or turned by a few degrees. It says when several places fit, or none. Only a mirrored or stretched crop needs a script.',
  '- To save regions of images as files of their own, call image_crop_set in place of a script: `{"output": "assets/crops", "crops": [{"file": "assets/sheet.png", "box": [120, 80, 520, 380], "name": "coast.png"}]}`. One call writes a new folder of upright PNG files and a manifest.json with the box and the SHA-256 of each source and crop, and compares the pixels, so nothing is left to check.',
  '- To place one image into another, such as an edited crop, a logo or a sticker, also resized or turned, call image_composite, not a script. To move points of an image while others stay fixed, call image_warp, and to copy fine texture from an aligned second image, image_transfer_detail. Each writes a new PNG, keeps pixels outside its region and in `protect` byte-identical, and reports how many changed. Then check the result with image_montage or image_diff.',
  '- To make a mask from boxes or polygons, also one that grows, fades in or leaves out an area, call image_mask in place of a script: it writes gray weights for the edit and, with `binaryOutput`, a black-and-white mask of exactly the pixels that may change.',
].join('\n');
