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
  '- To check a folder of images, call image_inventory in place of a script with find, sha256sum or PIL, and before you list the folder: `{"folder": "assets/cards", "companions": [".txt"], "exclude": ["drafts"]}`. One call decodes every image and names the damaged ones, also those that a viewer still opens, copies by bytes and by pixels, wrong suffixes, images without their companion file, companions that are empty or have no image, and odd sizes and formats. Its first line says whether everything was examined. It is for many images: the size or the checksum of a single one needs no call of it.',
  '- Before you write a script with PIL or NumPy that compares two images, call image_diff. It reports the changed pixels with their bounds, the largest change, how many changes lie inside and outside an allowed box or mask, and the MAE, RMSE and PSNR.',
  '- To look closely at a region of an image, such as small text or a thin line, or to compare the same region in several images, call image_montage with the region as `box` and a `scale` above 1. One call shows all regions enlarged in one image, so you need no script that crops or enlarges images and no Read of each crop. Its text gives the source and output box of each panel. With two or more panels its text also names a page that flips between them with a click or a tap; when a person wants to compare the images, give them that page, for example by sending the file.',
  '- To look through two versions of a set of images, such as drafts and finals or the output of two models, call image_compare_set first, in place of a script that makes contact sheets or a Read of each image: `{"left": "assets/draft", "right": "assets/final"}`. It reads both folders itself, so you need no listing or check of them before it. It pairs the images by name, names those that only one folder has, and shows a page of pairs side by side, large enough to read a caption. Then ask for all further pages at once with the cursors of the first answer.',
  '- To find the other versions of one image among many, such as copies that were resized, saved again or mirrored, call image_similarity in place of a script that computes hashes: `{"file": "inbox/sign.png", "folder": "assets", "mirror": true}`. It names the files with the same bytes, ranks the others by how little they differ, and shows the closest ones beside the reference in one picture, so you need not open them.',
  '- To find out which image a crop was taken from and where it lies in it, call image_locate_crop in place of a script with template matching: `{"file": "inbox/eye.png", "folder": "assets/sheets"}`. The crop may be resized, saved again or turned by a few degrees. The first line says whether one place fits, several fit equally well or none fits, and each place has its box, scale and angle, measured in every image of the folder. Ask it once for each crop; a second search by script is needed only for a mirrored or stretched one.',
  '- To save regions of images as files of their own, such as the approved parts of a sheet, call image_crop_set in place of a script with PIL: `{"output": "assets/crops", "crops": [{"file": "assets/sheet.png", "box": [120, 80, 520, 380], "name": "coast.png"}]}`. One call writes a new folder of PNG files and a manifest.json with the box and the SHA-256 of each source and crop. It turns photos upright, leaves out their metadata, compares the pixels and names the files, so nothing is left to check or to list. When a box leaves its image, it writes nothing and names every such box.',
  '- To place one image into another, such as an edited crop, a generated patch, a logo or a sticker, also resized or turned, call image_composite instead of writing a script. To move points of an image while others stay fixed, call image_warp, and to copy fine texture from an aligned second image, image_transfer_detail. Each writes a new PNG, never changes an input, keeps pixels outside its region and in `protect` byte-identical, and reports how many pixels changed. Then check the result with image_montage or image_diff.',
].join('\n');
