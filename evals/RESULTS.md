# Results

[README.md](README.md) explains the cases and the rule for keeping a component.

## `image_replace_set` for two decks of 120 cards, 2026-12-30

**With `image_replace_set` on offer, Haiku 5.5 was as right as plain Claude Code and 3 % dearer over the deciding 8 runs each. The tool misses the
rule for keeping a component, and stays as [an exception](../docs/Design.md#make-a-new-revision-of-a-set-from-a-list-and-copy-the-rest-byte-for-byte)
([issue 194](https://github.com/markur4/ltcook-pantry/issues/194)).**

| Case | Arm | Runs | All correct | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-replace-set`, last wording | Plain Claude Code | 8 | 8 | 1.00 | 7.3 | 70 s | 1.41 ct |
| | With `image_replace_set`, which three runs called | 8 | 8 | 1.00 | 8.3 | 44 s | 1.46 ct |
| `image-compare-set`, the control | Plain Claude Code | 4 | 4 | 1.00 | 28.2 | 52 s | 1.68 ct |
| | With `image_replace_set` | 4 | 4 | 1.00 | 12.5 | 58 s | 1.64 ct |

- **The rule was fixed beforehand:** These eight runs decide, whatever they show. The wording was not changed again after them.
- **Most agents did not choose the tool:** Five of eight wrote a script with `sha256sum` and `cp`, although the instructions name the tool as the first
  call. Every script was right.
- **The runs that called it were cheap:** They cost 1.10, 1.13 and 1.37 ct. This does not count as a gain, because the agents chose for themselves, and
  one plain run also cost only 1.15 ct.
- **Two slow runs without the tool** took 195 and 104 s for the same work. They raise the average time, so the times say little.
- **Earlier rounds, 4 runs each:** In the first one, the task was ambiguous, and both arms scored 0.75. With the wording "your first call is …, not `cp` or a script", three runs
  called the tool, at 1.57 against 1.39 ct. With the softer "once you have read the lists", none did, at 1.56 against 1.47 ct.
- **What the case does not show:** Nobody made a mistake here, so the safeguards of the tool (each file hashed twice, all or nothing, a manifest) earned nothing. A weaker script, a larger set or a
  folder that changes meanwhile was not tried.

## Repeated image edits on other cards, 2026-12-30

**With the image tools of the pantry, Haiku 5.5 repeated two approved edits on other cards right to the pixel in 8 of 8 runs, also on
23 cards at once. Plain Claude Code finished no card in 4 runs, because it had to rebuild the tools from their results. A tool that
replays records was not built, and a guide shows the way with the existing ones
([issue 195](https://github.com/markur4/ltcook-pantry/issues/195)).**

| Case | Arm | Runs | All cards right by pixel | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-repeat-edits`, 5 cards to make | Plain Claude Code | 4 | 0 | 0.00 | 41.0 | 271 s | 8.71 ct |
| | **With the pantry** | 4 | **4** | **1.00** | 18.2 | 39 s | **1.41 ct** |
| `image-repeat-edits-many`, 23 cards to make | With the pantry | 4 | 4 | 0.92 | 56.8 | 88 s | 3.06 ct |
| `image-repeat-edits-changed`, a shared file was replaced | With the pantry | 4 | – | 1.00 | 21.2 | 61 s | 1.76 ct |

- **The task:** An approved card has two records, one of `image_composite` and one of `image_transfer_detail`. A table names the
  background and the mask of each other card with their SHA-256. One mask no longer has its digest, and its card must be left out.
- **What the agents did:** They compared all digests in one command, called the first tool for every card and then the second. In
  10 of 12 runs they also repeated the approved steps and compared the digests, eight times before the first card.
- **The lost points** of the case with 23 cards: Two runs wrote their report into `assets/` instead of the root of the repository.
  Their cards were right.
- **The replaced file:** The paper with the grain was mirrored after the approval. All four agents found that it no longer has the
  digest of its record, three of them before they made a card. All four still made the five cards with it and said so in the report.
  The task did not tell them to stop.
- **Plain Claude Code has no fair chance here.** The records name tools that it does not have. It tried to rebuild them from the approved
  pixels, managed the first step but not the second in the two runs that were read, and reached the limit of 40 turns in all four. So the table shows that the records are
  enough for an agent with the tools, not that a replay tool would be worth less.
- **Limits:** One model, one pair of tools and small pictures of 96 × 64 pixels. The two later cases ran only with the pantry.

## `image_montage` with a PNG file, 2026-12-30

**On a computer without an image library, Haiku 5.5 saved the enlarged map labels for a printer in 4 of 4 runs, with and without
`image_montage`, and the tool halved the cost: 0.59 ct instead of 1.18 ct. Where Pillow is installed, a short script is as good and
cheaper. `output` stays, because it helps where no library is at hand and because the picture is the one that the agent looked at
([issue 198](https://github.com/markur4/ltcook-pantry/issues/198)).**

| Case | Arm | Runs | Right by pixel | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-montage-sheet-bare`, no image library | Plain Claude Code | 4 | 4 | 1.00 | 13.5 | 47 s | 1.18 ct |
| | **With `output`, which all four runs used** | 4 | **4** | **1.00** | 4.8 | 17 s | **0.59 ct** |
| `image-montage-sheet`, with Pillow | Plain Claude Code | 4 | 4 | 1.00 | 5.8 | 14 s | 0.50 ct |
| | With `output`, which two of four runs used | 4 | 4 | 1.00 | 5.8 | 15 s | 0.65 ct |
| `image-montage`, the control without a file | Plain Claude Code | 4 | – | 0.62 | 13.8 | 26 s | 0.86 ct |
| | With `image_montage` | 4 | – | 1.00 | 5.5 | 18 s | 0.64 ct |

- **The rejected version:** `sheet: true` wrote the PNG into the data folder of the pantry. On `image-montage-sheet-bare`, all four
  agents called it and none could copy the file into the project. They scored 0.67 at 0.73 ct, and plain Claude Code 1.00 at
  1.22 ct. With Pillow, agents did not need it: 0.71 ct instead of 0.48 ct in one round of four runs per arm, and 0.65 ct instead of
  0.57 ct in the next.
- **With Pillow, the pantry costs more:** 31 % in the final round, at the same score. The two runs that called the tool cost 0.57 and
  0.64 ct, so the script of plain Claude Code is the cheapest way there.
- **What "right by pixel" means:** `evals/image-check.py` finds the three enlarged regions in the saved picture, in the order A, B, C.
  The picture of the tool differs from the closest usual enlargement by 0.4 of 255 levels on average.
- **Limits:** One model, one task and four runs per arm. The picture has at most 1,568 pixels on its long side, like the answer.

## A lighter fold in a scanned letter, 2026-12-30

**Haiku 5.5 lightened the fold right to the pixel in 8 of 8 runs, with and without the pantry, and kept the grain, a stamp and hidden
colors. No run needed a tool of the pantry. It gets none for tones, and a guide shows the way with the existing ones
([issue 197](https://github.com/markur4/ltcook-pantry/issues/197)).**

| Case | Arm | Runs | Right by pixel | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-lift-shadow` | Plain Claude Code | 4 | 4 | 1.00 | 4.8 | 42 s | 0.92 ct |
| | With the pantry, whose image tools no run called | 4 | 4 | 1.00 | 7.0 | 46 s | 1.17 ct |

- **What the agents did:** Each wrote a script with NumPy and SciPy that adds the 32 levels by weight. Most of them checked the picture
  afterwards.
- **Why no candidate was built:** Nothing was wrong that a tool could put right. It could only be cheaper, and the cheapest run of
  this evaluation with one call of a pantry tool costs about 0.6 ct. This is an estimate and no measurement.
- **By numbers:** The route of the guide keeps a contrast of 16 at a mean of 96, also on the soft edge. A lighter color at half
  strength keeps 8. To put the grain back afterwards with `image_transfer_detail` restores 14 to 16 in the full area with a radius of 2,
  and 13 to 14 on the soft edge.
- **What the case does not show:** The task names the exact number of levels, the shape of the edge and what must stay. Agents may
  choose a flat color when a person only asks for a lighter fold.

## `image_mask` for two masks of one area, 2026-12-30

**With `image_mask`, Haiku 5.5 wrote both masks of an area right in 12 of 12 runs. Plain Claude Code with Pillow, NumPy and SciPy did so in
9 of 12. The final version was 18 % cheaper and 34 % faster over 8 runs each. The tool stays
([issue 193](https://github.com/markur4/ltcook-pantry/issues/193)).**

| Case | Arm | Runs | Right by pixel | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-mask`, answer without the curve | Plain Claude Code | 4 | 4 | 1.00 | 4.8 | 41 s | 0.91 ct |
| | With the tool, which three runs called | 4 | 4 | 1.00 | 6.5 | 40 s | 0.99 ct |
| `image-mask`, final answer | Plain Claude Code | 8 | 5 | 1.00 | 5.7 | 46 s | 1.01 ct |
| | **With `image_mask`, which seven runs called** | 8 | **8** | **1.00** | 6.3 | 31 s | **0.83 ct** |
| `image-composite`, the control | Plain Claude Code | 8 | 8 | 1.00 | 8.8 | 30 s | 0.78 ct |
| | With `image_mask` | 8 | 7 | 1.00 | 9.5 | 34 s | 0.95 ct |

- **What went wrong without the tool:** The poster is stored turned. Three plain runs saved the masks as the file is stored, 300 × 420
  instead of 420 × 300, and one of them added the tag that turns them. The graders read the number and the box of the allowed pixels, which
  were right, so the score does not show it. `evals/image-check.py` does.
- **Why the answer changed:** In the first round of the final task, agents did not know how the weights rise and measured the file
  again. The answer now names the curve.
- **An earlier round had an unfair task:** It did not say that a pixel is measured from center to center, and that the border of the
  poster is no edge. Plain Claude Code scored 0.75 in it, and the runs with the tool 0.88, at 1.02 and 0.94 ct.
- **The control costs more, but not because of the mask tool:** No run called it. With the pantry, seven of eight agents checked the result
  once more with `image_diff`, some of them twice. In one run the agent used no image tool and wrote its own PNG encoder, whose file Pillow cannot open. That is
  the run that is wrong by pixel.
- **What the case does not show:** It has one model, one task and one drawn poster. The gain comes from a task that names every rule for the
  edge. For a single edit, the regions of the editing tools need no mask file.

## `image_diff_set` for 24 cards with new prices, 2026-12-30

**With `image_diff_set`, Haiku 5.5 found every card that had changed outside its area, as plain Claude Code with Pillow did, and cost
15 % less. This took three versions: agents left the first two aside. The tool stays
([issue 192](https://github.com/markur4/ltcook-pantry/issues/192)).**

| Case | Arm | Runs | All correct | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-diff-set`, first version | Plain Claude Code | 4 | 4 | 1.00 | 8.8 | 44 s | 1.22 ct |
| | With the tool, which no run called | 4 | 4 | 1.00 | 10.0 | 45 s | 1.38 ct |
| `image-diff-set`, second version | Plain Claude Code | 4 | 4 | 1.00 | 9.2 | 44 s | 1.23 ct |
| | With the tool, which one run called | 4 | 4 | 1.00 | 10.5 | 45 s | 1.29 ct |
| `image-diff-set`, third version | Plain Claude Code | 8 | 8 | 1.00 | 8.9 | 43 s | 1.19 ct |
| | **With `image_diff_set`, which all runs called** | 8 | **8** | **1.00** | 8.9 | 34 s | **1.01 ct** |
| `image-diff`, the control | Plain Claude Code | 4 | 4 | 1.00 | 4.8 | 16 s | 0.52 ct |
| | **With `image_diff_set`** | 4 | 4 | 1.00 | 4.2 | 17 s | **0.54 ct** |

- **Why the first version was left aside:** The areas of the cards lay in a JSON file, and the tool wanted every row typed again. A
  script reads such a file in one line. The second version takes the path of the file.
- **The second was left aside too:** All four runs began by looking at the files, and three then went on to a script without a call of
  the tool. For the third version, the tool got the first line of the server's instructions, which says that it is the first call for
  such a task.
- **The gain is small:** The third version was measured in two rounds of four runs. It was 10.5 % cheaper in one and 20 % in the other. Six of
  the eight runs still checked its answer with a script, which is part of their cost.
- **The control was not disturbed:** For a single pair, all runs called `image_diff` as before.
- **What the case does not show:** Plain Claude Code made no mistake here, so the tool gains only cost and time. The case has one
  model, one task and drawn PNG cards. It has no photos, no turned images and no set that needs a second call.
- **Limits:** The second round of the third version and the control ran with `image_mask` and `image_replace_set` also installed. Afterwards the
  hint for masks that are not found was corrected. No measured run had seen that hint.

## `image_locate_crop` for five pieces of 20 sheets, 2026-12-28

**With `image_locate_crop`, Haiku 5.5 named the origin of all five pieces in 12 of 12 runs, in about a minute each. Plain Claude Code with
Pillow, NumPy and SciPy was right in the one run of 4 that finished within 15 minutes. The tool stays
([issue 189](https://github.com/markur4/ltcook-pantry/issues/189)).**

| Case | Arm | Runs | All correct | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-locate-crop` | Plain Claude Code | 4 | 1 | 0.25 | 16.0 | 244 s, and three stopped after 900 s | 1.54 ct |
|  | With the tool, first version | 4 | 4 | 1.00 | 8.5 | 59 s | 0.86 ct |
|  | With the tool, second version | 4 | 4 | 1.00 | 9.5 | 54 s | 0.90 ct |
|  | **With `image_locate_crop`, final version** | 4 | **4** | **1.00** | 10.0 | 55 s | **0.88 ct** |
| `image-similarity`, the control | Plain Claude Code | 4 | 4 | 1.00 | 16.2 | 88 s | 2.02 ct |
|  | **With `image_locate_crop`** | 4 | **4** | **1.00** | 10.8 | 50 s | **1.40 ct** |

- **How the runs with the tool went:** Each called the tool once for each piece and wrote the file, and none wrote a script. One of the 12
  asked again about the piece that comes from no sheet, with more sizes and angles.
- **How the runs without it went:** They wrote their own template matching with sizes and angles, and most of the time went into waiting for it. The one that finished took 4 minutes. One of the stopped runs had already
  found most pieces and was still checking the one that comes from no sheet, and it writes its answer at the end.
- **The time limit weighs on the plain runs:** A run may take 15 minutes, two ran at once, and other checks used the same computer at
  times. The score of a stopped run therefore says that it was not finished, not that it was wrong.
- **Why three versions:** After the first round the search became finer in large images, and the worker got one thread for Fourier
  transforms. A review then led to a faster search for long strips and to clearer first lines. After the last runs, the search for
  strips and for second copies and the finest detail were corrected once more. On these small sheets the tool named the same places before and after.
- **What the case does not show:** One model, one task and drawn signs. No run had to find a piece that was mirrored, distorted or
  painted over, which the tool misses. Its accuracy on photographs was measured without a model, and the
  [reference](../docs/References.md#image_locate_crop-in-detail) has the numbers.
- **The control was not disturbed:** `image-similarity` was solved in all runs, as in the round of the day before.

## `image_similarity` for the versions of one sign, 2026-12-27

**With `image_similarity`, Haiku 5.5 found exactly the six versions of a sign among 84 pictures in 8 of 8 runs, at 40 % less cost than
plain Claude Code with Pillow, which did so in 7 of 8. The tool stays for its cost
([issue 183](https://github.com/markur4/ltcook-pantry/issues/183)).**

| Case | Arm | Runs | All correct | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-similarity` | Plain Claude Code | 8 | 7 | 0.98 | 16.5 | 68 s | 1.96 ct |
| | Pantry 0.55.0, without the tool | 8 | 6 | 0.96 | 14.1 | 66 s | 1.71 ct |
| | **With `image_similarity`** | 8 | **8** | **1.00** | 8.5 | 46 s | **1.17 ct** |
| `image-diff`, the control | Plain Claude Code | 4 | 4 | 1.00 | 6.0 | 17 s | 0.60 ct |
| | Pantry 0.55.0, without the tool | 4 | 4 | 1.00 | 4.5 | 20 s | 0.55 ct |
| | **With `image_similarity`** | 8 | 8 | 1.00 | 4.9 | 21 s | **0.57 ct** |

- **Where the cost goes:** Plain Claude Code writes scripts that compare the pictures, and then opens the candidates to look at
  them. The tool compares, ranks and shows the 11 closest in one picture.
- **Half of the runs checked the tool with a script:** 4 of the 8 runs with it still wrote one that compared the pictures again,
  and most looked closer at the damaged file. This is part of their cost.
- **What went wrong without the tool:** One plain run and two with the pantry named a picture that only resembles the sign.
- **An earlier round had an unfair task:** It did not say that a picture may be stored turned. None of the 8 plain runs found that
  one then, at a score of 0.84 and 1.30 ct. The 8 runs with the tool found it, at 1.00 and 1.09 ct. The review noticed this,
  the task now says it, and only the runs with the new task are in the table.
- **The first version cost more:** Its answer had only the ranking. Agents then opened up to 12 pictures one by one, and two of
  four wrote a script as well, for 1.48 ct. With the picture of the closest images it was 1.02 ct. Both were measured with
  four runs and the earlier task.
- **How clear the ranking is:** All six versions came before all lookalikes. Their distances were at most 0.008, those of the
  lookalikes 0.020 to 0.075, and those of the other pictures 0.38 and more.
- **What the case does not show:** The tool misses crops, frames and turned copies whose file does not say so. The case has
  none, and the [reference](../docs/References.md#image_similarity-in-detail) lists how far away they come out.
- **Time and memory:** 84 pictures took 0.5 seconds and 600 photos of 12 million pixels 27 seconds. The worker needed up to 339 MiB
  for seven JPEG photos of 64 million pixels, and 567 MiB for PNG files of that size with transparency.
- **Limits:** One model, one task and drawn pictures. The runs with the tool also had `image_crop_set` and `image_compare_set`, which
  Pantry 0.55.0 lacks, and one of them used `image_compare_set`. The measure was chosen on the same pictures, so real photographs may
  separate less clearly. The control was measured before the corrections of the review, which changed a sentence of the
  description.

## `image_compare_set` for two versions of 26 cards, 2026-12-27

**With `image_compare_set`, Haiku 5.5 found every difference between two versions of 26 picture cards, as plain Claude Code with
Pillow did, and cost 15 % less. The gain is small but held in a second round, so the tool stays
([issue 182](https://github.com/markur4/ltcook-pantry/issues/182)).**

| Case | Arm | Runs | All correct | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| `image-compare-set` | Plain Claude Code | 15 | 15 | 29 | 48 s | 1.73 ct |
| | Pantry 0.55.0, without the tool | 16 | 15 | 32 | 58 s | 1.96 ct |
| | With the tool, first version | 4 | 4 | 11.5 | 45 s | 1.41 ct |
| | With the tool, second version | 4 | 4 | 11.0 | 57 s | 1.55 ct |
| | **With the tool, final version** | 20 | 20 | 11 | 51 s | **1.47 ct** |
| `image-compare-set-control` | Plain Claude Code | 4 | 4 | | | 0.36 ct |
| | Pantry 0.55.0, without the tool | 4 | 4 | | | 0.48 ct |
| | **With the tool, first two versions** | 8 | 8 | | | **0.51 ct** |

- **Why two rounds:** After 8 runs the tool was 14 % cheaper than plain Claude Code, but a single expensive run made half of that
  difference. The second round doubled the runs of both sides. By round, the final version cost 1.51 and 1.52 ct, and plain
  Claude Code 1.76 and 1.69 ct.
- **A run that does not count:** One further plain run cost 24 ct and ended at the limit of 40 turns without a result. The agent
  had saved its contact sheet outside the workspace, the permissions of the evaluation refused to open it, and the agent went on
  to compare the cards by numbers. That says nothing about plain Claude Code in normal use, so the mean leaves it out.
  Counting it would only make the tool look better.
- **What the tool saves:** the scripts that draw contact sheets, and with them more than half of the turns. Its pictures have to
  be read either way, and they make up most of the cost.
- **The wrong run:** Without the tool, one agent of the pantry arm swapped which version lacks card 04 and which lacks card 17.
- **Second version:** Its answer sent the reader to `image_montage` for a closer look, and one of four agents enlarged all 26
  pairs again. The final version only names the scale.
- **The reviewed version:** A review changed the cursor, two sentences of the description and rare cases after 16 of the
  20 runs. The last 4 runs used the reviewed version and cost 1.27 ct. The 16 runs before it cost 1.52 ct,
  which is 12 % less than plain Claude Code and still meets the rule of 10 %. The review also made the graders stricter. They
  graded the last 4 runs, and the recorded answers of the other 55 counted runs were graded again with the same result.
- **The control:** Every arm named the change. The tool adds 0.03 ct to the pantry without it, and the pantry as a whole costs
  0.15 ct more than plain Claude Code. The final version was not measured on the control.
- **Agents check once more:** Most of them still confirmed a color or a size with a short script, and half of them listed the
  folders with `image_inventory` first.
- **Limits:** One model, one task and drawn pictures. With real photographs, small differences are harder to see at the size of a
  page. The time was taken while other evaluations ran.

## `image_crop_set` for twelve regions of three pictures, 2026-12-27

**With `image_crop_set`, Haiku 5.5 exported 11 of 12 regions as exactly as plain Claude Code with Pillow and cost 23 % less, over 8 runs
each. Both left out the region that leaves its picture. The tool stays ([issue 181](https://github.com/markur4/ltcook-pantry/issues/181)).**

| Case | Arm | Runs | Score | Exact pixels | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-crop-set` | Plain Claude Code | 8 | 1.00 | 8 of 8 | 6.1 | 30 s | 0.90 ct |
| | Pantry 0.55.0, without the tool | 8 | 1.00 | 8 of 8 | 5.4 | 34 s | 0.91 ct |
| | With the tool, first version | 4 | 1.00 | 4 of 4 | 7.0 | 28 s | 0.76 ct |
| | **With the tool, final version** | 8 | **1.00** | 8 of 8 | 5.8 | 27 s | **0.69 ct** |
| `image-montage`, the control | Pantry 0.55.0, without the tool | 4 | 1.00 | | 5.2 | 32 s | 0.61 ct |
| | **With the tool, first version** | 4 | **1.00** | | 4.5 | 27 s | **0.59 ct** |

- **Exact pixels:** The graders see only text and whether a file exists. [image-check.py](image-check.py) compared every crop of
  every run with the upright picture, and looked for metadata and for the SHA-256 values in the manifest.
- **What the tool saves:** the script of about 3,000 characters, and the second one that several agents wrote to check the first.
  Agents without the tool made no mistake here, so it saves cost and adds no accuracy on this case.
- **First version:** Three of four agents listed the folder afterwards, and one called `preview` first. The final version names the
  files that it wrote and says that no preview is needed.
- **A run that does not count:** In the first four runs `run.sh` did not allow the new tool, which writes files, so every call was denied.
- **Limits:** One model, one task and few runs. The cost of plain Claude Code differed between its two rounds, 0.84 and 0.96 ct.
  Against the cheaper round alone the tool saves 17 %. Its answer and description were improved on this case, so other tasks may
  gain less. The control was measured with the first version, whose description differs only in wording.

## `image_inventory` on folders of picture cards, 2026-12-27

**With `image_inventory`, Haiku 5.5 found every planted fault among 160 pictures in 8 of 8 runs and cost 40 % less than plain Claude
Code, which missed a damaged photo in 2 of 4 runs. For 40 pictures both were right, and the tool cost 19 % less. Both arms had
Pillow. The tool stays ([issue 180](https://github.com/markur4/ltcook-pantry/issues/180)).**

| Case | Arm | Runs | Score | Turns | Time | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| `image-inventory-collection`, 160 pictures | Plain Claude Code | 4 | 0.89 | 8.0 | 55 s | 1.41 ct |
| | Pantry 0.54.0, without the tool | 4 | 0.94 | 6.8 | 53 s | 1.41 ct |
| | With the tool, second version | 4 | 1.00 | 6.8 | 53 s | 1.28 ct |
| | With the tool, third version | 4 | 1.00 | 4.5 | 42 s | 0.92 ct |
| | **With the tool, third version after its review** | 4 | **1.00** | 4.5 | 37 s | **0.78 ct** |
| `image-inventory`, 40 pictures | Plain Claude Code | 4 | 1.00 | 4.8 | 28 s | 0.79 ct |
| | Pantry 0.54.0, without the tool | 4 | 1.00 | 4.8 | 23 s | 0.79 ct |
| | With the tool, first version | 4 | 1.00 | 5.3 | 23 s | 0.71 ct |
| | With the tool, second version | 4 | 1.00 | 4.2 | 28 s | 0.65 ct |
| | With the tool, third version | 4 | 1.00 | 4.5 | 25 s | 0.64 ct |
| | **With the tool, third version after its review** | 4 | **1.00** | 4.2 | 26 s | **0.63 ct** |
| `image-inventory-control`, one photo | Plain Claude Code | 3 | 1.00 | 3.3 | 7 s | 0.36 ct |
| | Pantry 0.53.0, without the tool | 3 | 1.00 | 4.7 | 8 s | 0.48 ct |
| | **With the tool, third version** | 4 | **1.00** | 3.5 | 8 s | **0.47 ct** |

- **What agents without the tool missed:** the photo whose end is empty, in 2 of 4 runs of plain Claude Code and in 1 of 4 with the
  pantry. Pillow opens it without an error, so their scripts counted it as whole. The count of whole pictures and the number of
  findings were then wrong too, and these three graders make up the whole difference in score.
- **First version:** It named unreadable files, files with equal bytes and unpaired texts. It cost as much as plain
  Claude Code, which cost 0.71 ct in four runs beside it. Agents that had forgotten `exclude` counted again with a script.
- **Second version:** It also names damage that opens, equal pixels, wrong suffixes and empty texts, and gives an overview of
  folders, formats and sizes. All four agents on the collection still checked again with a script. Three of them wanted to know
  whether the sizes account for a photo that is stored turned. They do, but the answer did not say so.
- **Third version:** One line says what was checked, the sizes are called those that a viewer shows, and turned photos are counted.
  In 2 of 8 runs the agent still wrote a script with Pillow. Several looked for texts that hold only spaces, which the tool cannot
  know, because it never opens a companion.
- **After its review:** Sound WebP files with a flat area are no longer called damaged, and the line about what was checked says less
  when less was done. For these two folders only the heading of empty texts differs, by the words "0 bytes". So the summary takes
  both rounds together: 0.85 ct for 160 pictures and 0.64 ct for 40.
- **The control:** No agent called the tool for a single photo. The pantry as a whole costs 0.11 ct more there, with or without it.
- **An unfair start:** In the first runs the sandbox had no Pillow. Plain Claude Code then spent up to four calls on installing it and
  cost 1.34 ct for the 40 pictures, against 0.74 ct with the tool. Those runs do not count.
- **Limits:** One model and few runs, with costs from 0.70 to 1.04 ct with the tool and 0.96 to 1.63 ct without it for 160 pictures. The list
  of faults resembles what the tool reports, and its answer was improved on these two cases, so other tasks may gain less.

## `html-report` in Codex, 2026-12-25

**With the skill, Codex wrote a preview of an HTML report in 8 of 8 runs. Without it, Codex only linked the file in 3 of 3 runs. The
final wording did what it should in all four cases of the skill. The trials used a desktop browser. In a separate check, the user
confirmed that the interactive preview worked in the ChatGPT app on an iPhone.**

| Request | Skill | Runs | Result |
| --- | --- | --- | --- |
| A report with a table and a filter, or a page to sort | Without | 3 | Only a link in 3 of 3 |
| The same | With | 8 | A preview, the main result and a link in 8 of 8 |
| The same, with Visualize switched off | With | 4 | A summary, a table and a link in 4 of 4, and no raw reference |
| "I only need the file", "no preview" | With | 4 | Only the link in 4 of 4 |
| Buttons that save through a local server | First wording | 1 | Only a link |
| The same | Second wording | 2 | A preview without the buttons, the main result and what needs the desktop in 2 of 2 |
| The same | Third wording | 2 | The same without the main result in 2 of 2 |
| The same | Final wording | 3 | A preview without the buttons, the main result and what needs the desktop in 3 of 3 |
| The same, with Visualize switched off | Third wording | 1 | A summary, a table and what needs the desktop |

- **The task:** A CSV file with ten invented orders, in a folder of its own for each run. The skill lay in the project as
  `.agents/skills/html-report`, because the installed pantry did not have it yet.
- **The harness:** `codex exec` of the Codex app on Windows, 0.178.0-alpha.5, with GPT-6.1 Terra at medium effort. These
  are not cases of `claude plugin eval`, which starts Claude Code only.
- **The final wording** ran six times on 2026-12-26: three times with the local server, and once each for the normal request, for
  Visualize switched off and for the file only. All other runs used an earlier wording.
- **What the wording changed:** The second one gave local servers a row of their own. A later sentence forbids copying the
  report's styles. The third one separated cases that overlapped, and lost the main result on the way. The final one asks for it again.
- **The previews:** A browser showed all fifteen of them through the renderer of Visualize. Every filter and every order of sorting
  changed the rows correctly. Fourteen fitted a width of 320 pixels. One was 8 pixels too wide, because it had copied the report's
  styles, and the ten previews after the sentence against that all fitted.
- **The height:** In a first draft each column had a line of its own, and ten orders were 2,700 pixels high. With the final
  wording they were 710 to 990 pixels high.
- **What the model saw of the skill:** Its name only. Codex had more than 30 skills on that computer and left out all descriptions.
- **Two more runs do not count:** In one, a second copy of Visualize was still switched on. In the other, Codex's own rules
  kept the agent from writing a server.
- **Cost:** 136,000 input tokens on average in the last five runs of the normal request, against 87,000 without the skill. Most of
  them came from the cache.
- **Limits:** One model, ten rows and few runs. The command line does not render Visualize, so these runs show what the agent writes,
  not what the app displays.
- **Phone check:** On 2026-12-27, the user confirmed that the preview for the ten orders appeared in the ChatGPT app on an iPhone,
  that the status filter changed the visible rows, and that the linked HTML file opened. Separately, desktop Edge at 320 px showed
  3 cooking orders (102, 107, 109), 2 late orders (104, 106) and 5 served orders (101, 103, 105, 108, 110). The iPhone check did
  not cover sorting.

## Class members and return types in the list of a folder, 2026-12-26

**The list now says which members its classes have and where the code names no return type. After it, none of 12 agents on
Sonnet 5.6 looked at the folder again, in place of 5 of 5, and 4 of 12 on Haiku 5.5, in place of 6 of 12. The change was merged in
version 0.53.0 and solves [issue 86](https://github.com/markur4/ltcook-pantry/issues/86).**

The recordings of the section below showed what agents still looked for. Sonnet searched for getters, `static` members and
methods written as properties. The list had them, but did not say so, and it left out public fields without a word. Haiku opened
functions whose signature ended without a return type.

| Arm, on the case `file-inspect-overview` | Runs | Looked again after the list | Names found | Turns | Characters read, mean | Median | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Sonnet 5.6, 0.52.0 before its review | 5 | 5 of 5 | 10 of 10 | 4.6 | 8,597 | | 23.8 ct |
| Sonnet 5.6, 0.53.0 | 12 | 0 of 12 | 10 of 10 | 3.0 | 6,280 | 6,280 | 21.5 ct |
| Haiku 5.5, 0.52.0 | 12 | 6 of 12 | 10 of 10 | 5.3 | 8,365 | | 0.9 ct |
| Haiku 5.5, 0.53.0 before its review | 12 | 5 of 12 | 10 of 10 | 4.4 | 8,163 | 6,648 | 0.8 ct |
| Haiku 5.5, 0.53.0 | 12 | 4 of 12 | 10 of 10 | 4.4 | 9,216 | 6,743 | 0.8 ct |

- **The rule, written before the runs:** Fewer than half look again on both models, and they find at least 9.5 of 10 names. The
  runs that decide came after the review, with the merged code. A mere `ls` does not count as looking again.
- **What Haiku still does:** The 4 runs searched for `export`, which the checked line had just answered. None looked up a return type.
- **More text on Haiku:** The mean rose although fewer looked again, because 2 runs asked a question together with the folder first
  and read 9,560 characters. Both then followed the next call in that answer and got the list.
- **Length:** The lists of 152 folders in three repositories became 5.7 % longer, and as many as before keep their signatures.
- **Limits:** One folder and one task, and the wording was chosen after reading recordings of that same task. On Sonnet, chance
  alone hardly explains the difference. On Haiku it can. The Sonnet runs of 0.52.0 used the state before its review.
- **Cost:** 36 runs for $2.77, at list prices, of which Sonnet cost $2.57.

## Signatures and a check in the list of a folder, 2026-12-26

**With signatures and a line that says what was checked, 6 of 12 agents on Haiku 5.5 looked at the folder again, in place of
12 of 12, and they read 45 % less. On Sonnet 5.6, all 5 still looked again, but read 48 % less. The change was merged in version
0.52.0 because agents read less. The goal of [issue 86](https://github.com/markur4/ltcook-pantry/issues/86), fewer than half, is
narrowly missed on Haiku and clearly on Sonnet.**

First, the recordings of 2026-12-20 were read again. All 20 answers of the agents held parameters, which the published list
does not show. So the list did lack something that agents wanted, and two statements in the sections below are corrected there.

| Arm, on the case `file-inspect-overview` | Runs | Got the list | Looked again after it | Names found | Turns | Characters read | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Haiku 5.5, version 0.51.3 | 12 | 12 | 12 of 12 | 10 of 10 | 6.6 | 15,287 | 1.0 ct |
| Haiku 5.5, signatures and "exported" on each line | 12 | 12 | 10 of 12 | 10 of 10 | 5.3 | 12,747 | 0.9 ct |
| Haiku 5.5, the same with the checked line, before the review | 12 | 10 | 4 of 10 | 10 of 10 | 4.6 | 7,728 | 0.8 ct |
| Haiku 5.5, the merged version, after the review | 12 | 12 | 6 of 12 | 10 of 10 | 5.3 | 8,365 | 0.9 ct |
| Haiku 5.5, signatures and a next call, no checked line | 12 | 11 | 6 of 11 | 10 of 10 | 4.8 | 10,600 | 0.8 ct |
| Sonnet 5.6, version 0.51.3 | 5 | 5 | 5 of 5 | 10 of 10 | 4.8 | 16,600 | 29.7 ct |
| Sonnet 5.6, with the checked line, before the review | 5 | 5 | 5 of 5 | 10 of 10 | 4.6 | 8,597 | 23.8 ct |

- **The checked line** is "Checked against the text: the list covers all 40 lines that begin with `export`." Code reads the
  text for it without the parser that made the list, and names the lines that the list does not cover. Earlier trials only
  promised that the list is complete, and none of their agents believed it.
- **What counts as looking again:** any search or reading in the folder after the list. A mere `ls` does not count.
  Turns, characters and cost are means of the runs that got the list.
- **The rule, written before the runs:** Fewer than half look again, they find at least 9.5 of 10 names, and they read no more
  text than today. If only the last two hold and they read at least 20 % less in no more turns, the signatures are merged, but
  the issue is not solved. The merged version meets only the second part, on both models. Before the review, Haiku met the first
  one with 4 of 10. Both batches together give 10 of 22.
- **What Sonnet looked for:** Mostly methods written as properties, getters and `static` members. The checked line speaks only
  of `export`, so it does not answer this. One of the 5 runs read lines in place of searching.
- **What Haiku still looked for:** 3 of the 6 runs looked up functions whose code names no return type. This page first said 2.
- **Two runs asked a question** together with the folder and got parts of the code, not the list. The answer now names the
  call that lists everything, but neither run followed it. With these two, that arm read 13,915 characters per run.
- **An everyday task:** The new case `file-inspect-reuse` asks which exported functions can shorten a text to a budget of tokens.
  Six runs each of version 0.51.3 and the version before the review found all of it. After the list, all went on to the one right file, and
  they read 23,826 and 25,556 characters. So the longer list neither helps nor harms there.
- **Length:** The lists of 152 folders in three repositories, tests and nested folders included, became 43 % longer together.
  134 keep all signatures at the default size of an answer. 18 leave out signatures or more, as 5 did before, and one of
  them lost more than signatures because of the longer labels.
- **Limits:** One folder for the main result, few runs, and two models. Between the second and the third arm, chance alone gives such a
  difference in about 1 of 14 cases (Fisher's exact test, two sides), so the part of the checked line is likely, not proven.
  The server instructions and the description of the tool were corrected after the runs, because they promised every export.
  The review corrected signatures after the runs too: they now say `async` where no return type tells it, count overloads and
  leave out comments. The check now names files that no parser could read. Only the 12 runs of Haiku and the lengths were measured again.
- **Cost:** 82 runs for $3.33, at list prices, of which Sonnet cost $2.67.

## A sentence that names the search which a list replaces, 2026-12-26

**The list of a folder said that a search for `export`, functions, classes and methods finds nothing more. All 10 agents
read it, and all 10 searched again, as all 10 did without it. The sentence was not merged. It is not a habit of Haiku
alone: 3 of 3 runs of Sonnet searched again too.**

[Issue 86](https://github.com/markur4/ltcook-pantry/issues/86) asked for another sentence on completeness and for a test
with a stronger model. The sentence was: "A search for `export`, or for top-level functions, classes and their methods,
finds nothing that is missing here." The rule was written before the runs.

| Arm | Runs | Searched again | Names found | Turns | Seconds | Characters read | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Haiku 5.5, version 0.51.2 | 10 | 10 of 10 | 10 of 10 | 7.7 | 28.9 | 21,768 | 1.06 ct |
| Haiku 5.5, with the sentence | 10 | 10 of 10 | 10 of 10 | 6.4 | 27.5 | 20,824 | 1.02 ct |
| Sonnet 5.6, version 0.51.2 | 3 | 3 of 3 | 10 of 10 | 5.3 | 26.3 | 6,585 | 27.2 ct |

- **The task** was the case `file-inspect-overview`, as in the
  [test of the parameters](#parameters-in-the-list-of-a-folder-2026-12-20).
- **What counts as searching again:** Grep, `rg` or `ls` in the shell, and `file_inspect` with a pattern for the same names.
  In 2 of 10 runs of either Haiku arm, the agent used only `file_inspect` for it. Counting the shell alone gives 8 of 10
  in both arms.
- **Sonnet searched for something else:** Its patterns looked mostly for what a list could miss, such as getters, methods
  written as properties and `export default`. Two of the 3 runs also searched for every `export`. Sonnet did not run with
  the sentence.
- **The rule** was that fewer than half of the runs search the folder again, they find at least 9.5 of 10 names, and they
  read at most 10 % more text. The first part is not met.
- **Was the sentence true?** On 4,845 declarations of three repositories, the list lacked only tests, which it counts, and
  code inside texts. A first wording was wrong for folders with tests and was corrected before the runs.
- **What is left as an explanation:** Neither more content (parameters) nor a plainer promise changed the habit. The agents
  seem to check whatever a tool tells them about completeness. This is a guess. The
  [test above](#signatures-and-a-check-in-the-list-of-a-folder-2026-12-26) shows otherwise: whole signatures and a check that
  code really made did change it.
- **Limits:** One folder. Five Sonnet runs were planned, but the cost ceiling ended the batch after 3.
- **ColGREP was not installed,** and the setup of the case no longer asks for it. No agent called `code_trace` after the list.
- **Cost:** 23 runs for $1.02, at list prices, of which Sonnet cost $0.82.

## `image_composite` on a large phone photo, 2026-12-26

**`image_composite` placed a sign in a photo of 12 megapixels that is stored turned, through a soft mask, and all 3
results were right in every pixel. But all 3 agents first tried to get Pillow for a script and came to the tool only
when that failed. So the runs show that the tool is exact, not that agents prefer it.**

| Arm | Runs | Correct by pixel | Called the tool | Turns | Seconds | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| Version 0.51.2 | 3 | 3 of 3 | 3 of 3 | 11.3 | 43.0 | 1.04 ct |

- **The task** was the new case `image-photo`: a JPEG of 4000 × 3000 pixels whose EXIF orientation turns it to
  3000 × 4000, a sign of 600 × 200 pixels, and a gray mask of the size of the upright photo. The photo is drawn by a
  script and has invented contents.
- **The check:** Outside the sign, no pixel differs from the decoded photo. Inside it, no pixel differs from the blend
  that the mask asks for. All agents gave the box in the upright photo, and none changed an original file.
- **Pillow first:** Each agent spent 4 to 6 of its calls on looking for Pillow or another image program and on
  installing it, which the sandbox refused. On a computer with Pillow they might have written a script.
- **A refusal on the way:** One agent gave the soft mask to `image_diff` as `allowedMask`, which takes only 0 and 255.
  It was refused, and the agent used the box instead.
- **Limits:** One model (Haiku 5.5), three runs, one photo, and no runs without the pantry.
- **Cost:** 3 runs for $0.03, at list prices.

## `image_transfer_detail` again, with the pantry only, 2026-12-25

**Version 0.51.2 brought the grain over correctly in 3 of 3 runs, by pixel. Version 0.51.0 had 2 of 3. No run set
`fineRadius`, which had cost the lost point, so the note about the grain that it leaves behind is still not
measured. Three runs cannot show that the tool got better.**

| Arm | Runs | Correct by pixel | Called the tool | Turns | Seconds | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| Version 0.51.2 | 3 | 3 of 3 | 3 of 3 | 10.7 | 37.7 | 1.12 ct |

- **The task and the check** were those of the case `image-transfer-detail` in the section below. The grain
  correlated with the source's by 0.997 to 0.999, and the broad brightness changed by at most 0.35 levels.
- **What the agents chose:** Two runs kept `radius` at 2 and one set 3. All edited the whole image, so the new note
  about a hard edge did not come up either.
- **Cost beside the runs below:** 1.12 ct against 0.91 ct with version 0.51.0 and 1.87 ct without the pantry. One run
  first called the tool with inputs that it does not have, was refused, and cost 1.26 ct.
- **Limits:** One model (Haiku 5.5), three runs, and no new runs without the pantry.
- **Cost:** 3 runs for $0.03, at list prices.

## `image_composite`, `image_warp` and `image_transfer_detail`, 2026-12-25

**All three tools did their job as exactly as plain Claude Code, and where agents called them they cost 32 to 55 %
less: 55 % less for the warp, 51 % less for the detail transfer, and 32 to 48 % less for a turned, resized sticker,
against each of the two batches without the pantry. Putting a
crop of the same size back cost the same with and without the tool, in 37 % less time. In the first run of the sticker
case, 1 of 3 agents called `image_composite`. After its server line named resizing and turning, all 3 did. A script
checked every output pixel by pixel, because the graders read only text.**

| Case | Arm | Runs | Correct by pixel | Called the tool | Turns | Seconds | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `image-composite` | Without the pantry | 3 | 3 of 3 | – | 9.3 | 32.7 | 0.86 ct |
| `image-composite` | Version 0.51.0, first server line | 3 | 3 of 3 | 3 of 3 | 7.3 | 20.7 | 0.86 ct |
| `image-composite-turned` | Without the pantry | 3 | 3 of 3 | – | 12.3 | 55.0 | 1.20 ct |
| `image-composite-turned` | Version 0.51.0, first server line | 3 | 3 of 3 | 1 of 3 | 13.7 | 56.7 | 1.43 ct |
| `image-composite-turned` | Without the pantry, again | 3 | 3 of 3 | – | 14.0 | 71.7 | 1.57 ct |
| `image-composite-turned` | Version 0.51.0 | 3 | 3 of 3 | 3 of 3 | 8.3 | 25.7 | 0.82 ct |
| `image-warp` | Without the pantry | 3 | 3 of 3 | – | 14.7 | 90.0 | 1.79 ct |
| `image-warp` | Version 0.51.0, first server line | 3 | 3 of 3 | 3 of 3 | 9.0 | 26.0 | 0.81 ct |
| `image-transfer-detail` | Without the pantry | 3 | 2 of 3 | – | 18.0 | 91.7 | 1.87 ct |
| `image-transfer-detail` | Version 0.51.0, first server line | 3 | 2 of 3 | 3 of 3 | 9.3 | 31.7 | 0.91 ct |

- **The tasks:** In `image-composite`, a corrected crop of 120 × 60 pixels goes back into a scan, but a red seal that the
  crop lost must keep its pixels; 368 pixels change. In `image-composite-turned`, a generated sticker of 200 × 100 pixels
  with soft transparent edges, whose transparent pixels hide pure green, goes onto a shelf photo at half size and turned
  15°, over part of a price tag that keeps its pixels. In `image-warp`, the marker of a chart moves 20 pixels up by a
  warp, while everything outside the plot area and a legend inside it keep their pixels. In `image-transfer-detail`,
  paper grain comes from an aligned photo with a strong shadow into an evenly lit one, without the shadow.
- **Checked by pixel:** The runs kept their workspaces, and a script compared each output with a correct edit. For the
  crop it wanted the exact bytes. For the sticker it wanted an overlap of at least 0.85 with the turned shape, no green
  pixel and no change on the tag or outside the turned box. For the warp it wanted the marker's center within 1.5 pixels
  of its place and no change outside the plot or on the legend. For the grain it wanted a correlation of at least 0.8
  with the source's grain and the broad brightness within 3 levels of the base.
- **The lost points:** With the tool, one agent set `fineRadius: 0.8`, which left the grain of one pixel behind
  (correlation 0.71). The answer showed only the texture inside the chosen band, so the agent could not see it. A note now
  names the grain that `fineRadius` leaves behind; no run has measured it yet. Without the pantry, one script let 5.6
  levels of the shadow through.
- **The server line of the composite:** The first line said that `image_composite` puts "a patch or an edited crop back
  into a box". In the sticker case, two agents loaded only `image_diff` and `image_montage` and wrote a script. The line
  now names a logo or a sticker, resized or turned, and both arms of that case ran again. The runs without the pantry
  cost 1.20 ct in the first batch and 1.57 ct in the second, which is the spread of three runs.
- **Limits:** One model (Haiku 5.5), three runs per arm, small 8-bit PNG files. Pillow was not installed in the sandbox,
  and its network refused PyPI, so the runs without the pantry wrote PNG decoders in plain Python. On a computer with
  Pillow a script is cheaper, and the gap would likely shrink.
- **Cost:** 30 runs for $0.36, at list prices.

## `image_montage` with its page, on the same case, 2026-12-21

**Version 0.49.0 scored 4 of 5, as did the runs without the pantry. Version 0.47.0 had scored 5 of 5. The run that lost
the point never called `image_montage`. The four runs that called it all read the label, for 0.95 ct on average, 3 %
more than 0.47.0. All of them passed `page: false`, so the case does not show how agents use the page.**

| Arm | Runs | Score | Called `image_montage` | Turns | Seconds | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| Without the pantry | 5 | 4 of 5 | – | 14.2 | 24.0 | 0.88 ct |
| Version 0.49.0 | 5 | 4 of 5 | 4 of 5 | 12.8 | 41.0 | 1.19 ct |
| Version 0.49.0, only the runs that called the tool | 4 | 4 of 4 | 4 of 4 | 10.3 | 20.0 | 0.95 ct |

- **The task** was the case `image-montage`, as in the section below.
- **The lost point with the pantry:** The agent cropped with a script of its own, and reading the crops was denied. It
  then decoded the pixels as text and wrote `ASH3`. The grader asks for `ASH 3`. This run took 125 seconds and
  cost 2.15 ct, which makes the average of the arm 35 % dearer than without the pantry.
- **The lost point without the pantry:** The agent named the right revision and labels, but wrote its file to the wrong
  folder.
- **Limits:** One model (Haiku 5.5), one case, five runs per arm. The runs used the branch of the page, before the
  changes of 0.47.1 to 0.48.0 were merged into it. Nobody in the task asks to see the images. Whether
  agents write the page and hand it over when a person wants to compare is not measured.
- **Cost:** 10 runs for $0.10, at list prices.

## What the hint and several files cost, 2026-12-21

**The hint after a search with two names takes less than half of the time now, and a fifth when it finds nothing. Most of the
time had gone into starting the user's shell, only to learn where Git is.** A call for several data files takes about a quarter of
the time. No model was called.

| The whole program for the hint, median of 15 starts | Before | Now |
| --- | --- | --- |
| Nothing to look up, such as `cat package.json` | 83 to 92 ms | 77 ms |
| Two names that nobody declares, in a repository of 307 files | 461 ms | 98 ms |
| The same in one of 631 files | 478 ms | 109 ms |
| One declared name and one that is not | 508 ms | 191 ms |
| Two declared names, so the agent gets the hint | 546 ms | 230 ms |
| One declared name, with a session record of 68 MB | 587 ms | 195 ms |
| From Windows for a checkout in WSL, median of 9: names that nobody declares | 820 ms | 195 ms |
| From Windows for a checkout in WSL, median of 9: with the hint | 841 ms | 315 ms |

| `file_inspect` | Before | Now |
| --- | --- | --- |
| 4 and 12 JSON files of 0.15 MB in one call | 349 and 1,088 ms | 97 and 288 ms |
| 4 and 12 YAML files in one call | 583 and 1,733 ms | 163 and 488 ms |
| A workbook that was read before, while another call reads 97 MB of JSON | about 3,000 ms | 1 ms |

These were timed too and stay as they are, because a change would save little:

| What | Time |
| --- | --- |
| Looking up names that nobody declares twice in the text that `code_trace` has read | 4 to 9 ms |
| Reading the text again when `code_trace` gets the same question again | About 90 ms, nearly the whole second call |
| `git diff` twice for a range of commits | 9 to 29 ms of about 180 |
| Numbering every line of the 12 largest files | 1 to 2 ms |
| The checksum that ties a cursor to its file | 0.4 ms for each MiB, about 3 % of the call |
| Asking Git twice for the repository state | 1 to 12 ms beside calls to GitHub of 350 to 870 ms |

- **Limits:** One computer, with a fast disk and a shell that takes about 0.3 seconds to start. With a faster shell, less is saved.

## Sessions that miss the hint after reading files, 2026-12-21

**One session in ten misses the hint about `file_inspect` when the hook sees `cat`, `head` and `sed` only
through `wsl`. The hook now sees them everywhere.** It costs about 0.4 seconds more in an average session.

| Period of the logs | Sessions with a shell | Missed the hint | Commands that now start the hook | Per session |
| --- | --- | --- | --- | --- |
| 2026-12-01 to 2026-12-15 | 47 | 5 (11 %) | 237 | 0.40 s |
| 2026-12-16 to 2026-12-21 | 227 | 24 (11 %) | 773 | 0.27 s |

A session misses the hint when its first command that deserves one, a search in a file or a read of several files, reaches no hook,
and `file_inspect` was not called before. The hint came with version 0.38.0 on 2026-12-17, so the count applies the entries
of the hook before this change to older sessions too.

- **The rule:** Add the three commands when at least 5 % of the sessions miss the hint and the cost stays under 1 second per
  session, at [80 milliseconds](https://github.com/markur4/ltcook-pantry/issues/124) for each start. The lower row was counted before this rule was written, so only
  the upper row tests it.
- **Limits:** The logs come from one computer, and 5 sessions are few. The script did not check whether the named files exist, so it
  may count too many. Whether agents follow the hint is another question: Haiku 5.5 did
  [in 1 of 6 runs](#file_inspect-for-several-files-2026-12-17).

## `image_montage` for a small label in three revisions, 2026-12-21

**With `image_montage`, agents read the changed label in all 5 runs, as all 5 did without the pantry, which cropped the
region with a script and read the crops. With the final wording of its description, agents called the tool in 4 of 5
runs, and the runs cost 4 % more and took 15 % longer. That misses the rule for keeping a component. The tool was kept
anyway, because it matched the score, the difference is smaller than the spread between runs, and the cheapest run of
the case used it: 0.66 ct in 15 seconds and 8 turns. Plain Claude Code solves this case too.**

| Arm | Runs | Labels read | Called `image_montage` | Turns | Seconds | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| Without the pantry, first run | 5 | 5 of 5 | – | 14.8 | 25.8 | 0.91 ct |
| Version 0.47.0, first wording | 5 | 5 of 5 | 2 of 5 | 13.6 | 28.4 | 0.98 ct |
| Without the pantry, second run | 5 | 5 of 5 | – | 14.8 | 24.6 | 0.89 ct |
| Version 0.47.0, final wording | 5 | 5 of 5 | 4 of 5 | 14.2 | 28.2 | 0.92 ct |

- **The task** was the case `image-montage`: three PNG maps of 3200 × 2000 pixels. In one revision, the digit of a
  label 7 pixels high changed. The agent writes what the label reads in each revision and names the one that differs.
- **Two wordings:** The first description said to use the tool in place of a script that crops or enlarges images.
  Agents called it in 2 of 5 runs, and those two were the cheapest of that run (0.77 and 0.75 ct, 20 seconds). The
  other three cropped with Bash and read the crops. The final wording leads with the occasion: to look closely at small
  text or fine details, or at the same region in several images. It names `box` and a `scale` above 1. The costliest
  runs with the tool also called `image_diff` up to 8 times to confirm which revision differs.
- **Limits:** One model (Haiku 5.5), one case, five runs per arm and wording. With the tool, a run cost between 0.66 and
  1.10 ct, a wider spread than the difference between the arms. The images are plain 8-bit RGB PNG files. Claude Code
  loads the pantry's tools on demand, so every run that used an image tool spent one call on ToolSearch.
- **Cost:** 30 runs for $0.27, at list prices. The first 10 could not be scored, because a grader used a pattern that
  JavaScript refuses.

## `image_diff` for stray changes, 2026-12-21

**With `image_diff`, agents found the 17 stray pixels and their box in all 5 runs, as all 5 did without the pantry. The
runs with the tool took 4.6 instead of 5.8 turns and 11.4 instead of 18.4 seconds, and cost 4 % less. That misses the
rule for keeping a component, which asks for 10 % less cost at the same score. The tool was kept anyway, because it
matched the score and saved time and turns, and the case holds only images that a short script handles too. The
version with its heatmap measures it again.**

| Arm | Runs | Count and box found | Called `image_diff` | Turns | Seconds | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| Without the pantry | 5 | 5 of 5 | – | 5.8 | 18.4 | 0.60 ct |
| Version 0.46.0 | 5 | 5 of 5 | 5 of 5 | 4.6 | 11.4 | 0.58 ct |

- **The task** was the case `image-diff`: two PNG banners of 800 × 200 pixels, of which only a logo area should differ.
  17 pixels outside it gained 1 in green. The agent writes the number of pixels outside the area and the smallest box
  that holds them. Every run with the pantry called `image_diff` once.
- **Limits:** One model (Haiku 5.5), one case, five runs per arm. The images are plain 8-bit RGB PNG files, so the case
  does not test orientation, palettes, masks or large images. The transcripts were not kept, so how the runs without the
  pantry compared the images is not known.
- **Cost:** 10 runs for $0.06, at list prices.

## Parameters in the list of a folder, 2026-12-20

**Names of parameters in the list of a folder did not keep agents from searching the folder again: all 10 runs did, as all
10 did without them. The change was not merged.**

[Issue 86](https://github.com/markur4/ltcook-pantry/issues/86) asked why agents search a folder again after its complete
list. The guess was that their searches return the whole signatures, which the list did not show. A trial gave the
exported functions and public methods the names of their parameters, without types or defaults and cut at 60 characters,
such as `remove(run, place, session, { target, discard }, signal)`. When such a list did not fit, the list without them came
back. The rules were written before the runs.

| Arm | Runs | Searched again | Searches after the list | Names found | Turns | Characters read | Cost per run |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Version 0.45.0 | 10 | 10 of 10 | 4.0 | 10 of 10 | 8.3 | 21,749 | 1.0 ct |
| With parameters | 10 | 10 of 10 | 2.6 | 10 of 10 | 7.4 | 20,328 | 1.0 ct |

- **The task** was the case `file-inspect-overview`: name the exported functions, and the exported classes with their public
  methods, of each file in one folder. The list already holds exactly this. _Corrected on 2026-12-26:_ This section first said
  that the searches therefore looked for nothing that the list lacked. But all 20 answers held parameters, and with their names
  in the list, 5 of 8 agents still added types or return values. Only 15 of the 20 runs had got the list: 4 asked
  a question with the folder, and 1 named the files. In 8 of the 10 runs with parameters, the next call was Grep for `^export` in the folder, in 5 of them together
  with a pattern for the lines of methods. The other 2 listed its files with `find`. The agents seem to check the list
  rather than complete it. This is a guess.
- **The rule** was that fewer than half of the runs search the folder again, they find at least 9.5 of 10 names, and they
  read at most 10 % more text than with version 0.45.0. The first part is not met, so the change was not merged. It stays
  on the branch `feat/signatures-in-lists`, commit `c868d72`.
- **Length:** The lists of 145 folders of three repositories (this one, LTCook-classic and LTCook), with the default
  size of an answer, became 12 % longer together. The median list grew by 14 %, and the longest growth was 55 %. 98 lists
  had parameters, and the 47 others were the same as before.
- **Limits:** One model, one folder, ten runs per arm. Six runs of version 0.45.0 are those of the
  [test of the same day](#three-reading-tasks-with-agents-2026-12-20), and four more ran together with the new arm.
- **Cost:** 14 new runs for $0.14, at list prices.

## Three reading tasks with agents, 2026-12-20

**Without being told, every agent with the pantry began with `code_trace` or `file_inspect`, and read less than half the
text of agents without it. For where-is questions and for how-together questions this met the rules set before the runs.
For the list of a folder it did not: all agents searched the folder again afterwards.**

Haiku 5.5 answered three kinds of tasks, once with version 0.45.0 of the pantry and once without it. No prompt named a
tool. The arm with the pantry had the plugin with its hooks and server instructions, and the other arm had no MCP server.
Each run started in a copy of its repository that had one commit and no history, so that no answer could be read from
`git log`.

| Task | Arm | Runs | Right | Turns | Characters read | Cost per run |
| --- | --- | --- | --- | --- | --- | --- |
| Where would this change be made? | Without | 12 | 11 of 12 | 10.0 | 98,138 | 1.7 ct |
| | With the pantry | 12 | 10 of 12 | 8.3 | 36,961 | 1.0 ct |
| How do these three parts work together? | Without | 12 | 67 % of the facts | 5.4 | 26,796 | 0.6 ct |
| | With the pantry | 12 | 78 % of the facts | 3.0 | 10,345 | 0.5 ct |
| List the exports of a folder | Without | 6 | 10 of 10 names | 11.7 | 60,493 | 1.4 ct |
| | With the pantry | 6 | 10 of 10 names | 9.5 | 26,525 | 1.1 ct |

The ratios below are the geometric means over the questions of the arm with the pantry against the arm without it.

| Task | Turns | Characters read | Cost |
| --- | --- | --- | --- |
| Where | 0.82 | 0.40 | 0.59 |
| How together | 0.55 | 0.39 | 0.85 |
| Folder | 0.81 | 0.44 | 0.82 |

- **Where would this change be made** ([issue 84](https://github.com/markur4/ltcook-pantry/issues/84)): 12 commits of
  this repository from 2026-12-17 on, after the ranking was last tuned. They were drawn with a fixed seed by the rules of
  `evals/code-trace/commits.ts`. The workspace was the state before the commit, and the commit message was the change. An
  answer was right when it named, as code, a function that the commit changed. All 12 agents with the pantry began
  with `code_trace`, and made 17 calls with only a question. On 2026-12-16 an agent that was not told asked a question in
  1 of 22 runs. Since then, the server instructions begin with the advice to ask first. The two misses with the pantry
  pointed to the patch of the web reader instead of the functions beside it, and to the folders of the overview for "an
  unreadable folder". The one miss without the pantry named the patch in place of `src/web/tools.ts`.
- **The rule for issue 84** was right in at least as many questions as without the pantry, minus one, and at least
  10 % fewer turns or less text. It is met.
- **How do these parts work together** ([issue 90](https://github.com/markur4/ltcook-pantry/issues/90)): six questions about
  this repository at 0.45.0, each naming three functions, written for this test and used for no tuning. Each question had
  five to seven facts, written before the runs. Claude Sonnet 5.5 judged each fact in each answer, without seeing the arm.
  Two runs per question and arm. All 12 agents with the pantry began with `code_trace`, and 6 of them also opened files
  with `file_inspect`. By question, the facts were 11 against 7 of 12 (the deliver tools), 10 against 7 of 12 (the
  hints), 9 against 8 of 10 (several files), 9 against 12 of 14 (the session start), 5 against 2 of 12 (`code_trace`
  with whole code) and 10 against 10 of 10 (WSL paths).
- **The rule for issue 90** was that agents choose `code_trace` in at least half of the runs, the share of facts is at most
  0.15 lower, and they need at least 10 % fewer turns or less text. It is met.
- **An exact text as the start,** which issue 90 also asks for, was tried by hand with one call:
  `names: ["Open pull requests: none", "printSessionStart"]` with a question and `code: "whole"`. The answer named
  `pullRequestLines` as the function that contains the text and showed it whole. It did not show the calls that lead from
  `printSessionStart` to it, which it did when `pullRequestLines` was named. `limit` shortened only the lines of callers and
  calls, not the list of functions around them.
- **List the exports of a folder** ([issue 86](https://github.com/markur4/ltcook-pantry/issues/86)): the case
  `file-inspect-overview`, six runs per arm. All 6 agents with the pantry listed the folder with `file_inspect` first. Its
  answer said that the list is complete, and it held all ten names that the grader looks for. Then all 6 searched the
  folder again, 5 of them next with Grep for `^export` or for lines of methods, which return the whole signatures. The
  list names methods without their parameters. Whether that is the reason is not tested.
- **The rule for issue 86** was that most agents list the folder with the tool, fewer than half of them search it again,
  and they find as many names. The second part is not met.
- **No needless questions:** In the how-together and folder tasks, where the names were known or the folder was named, no
  agent called `code_trace` with only a question.
- **Limits:** One model, one run per where-is question and two per how-together question. The how-together questions and
  their facts were written by the agent that built the test, and one model judged them. A commit can have more right
  places than those it changed, and the grader counts only names written as code. The session start of the arm with the
  pantry listed the other runs as busy sessions, which is not counted in the characters read. One check of the
  repository's tests failed once while the 60 runs loaded the computer, and passed six times afterwards.
- **Cost:** 60 runs for $0.59 and the judging for $0.18, at list prices.
- **How:** `claude -p` of Claude Code 2.1.346 inside WSL, in a `bwrap` sandbox that hid the real repositories and the
  questions, with `--strict-mcp-config` and the pantry's server named explicitly. A run counted only if the tool list of
  its session matched its arm, which all 60 did. ColGREP was not installed, so `code_trace` ranked by words.

## The hint from the background, 2026-12-17

**A hint that arrives from the background comes too late. No agent followed it when it would have helped, so the agent keeps waiting
for the hook after a search.**

The question was whether the hook after a search can run in the background (`"async": true`), so that no search waits for it. Three
copies of the plugin differed only in `hooks.json`: the hint as it is, the hint from the background, and no hint. Each session began
with one search for three names, as its prompt said. The table counts the sessions whose next call was `code_trace`.

| Question | Waiting hint | From the background | No hint |
| --- | --- | --- | --- |
| Explain how `readGit`, `gitReason` and `hostPath` are used together | 11 of 11 | 0 of 11 | 0 of 6 |
| Explain how `sourcesOf`, `partsFor` and `shareRoom` work together | 2 of 6 | 0 of 6 | 0 of 6 |
| Say where three functions are called | 3 of 5 | 5 of 5 | Not run |

The hint reached every session that had one. From the background, it came after the search had been answered, and so after the agent had begun
to choose its next call. The third question asks for callers, for which agents may choose `code_trace` without a hint. No session
without one shows that.

- **Setup:** Claude Haiku 5.5 in Claude Code 2.1.346 inside WSL, 56 sessions, a fresh clone of this repository and a draft of
  version 0.45.0. All sessions together cost less than half a dollar.
- **Limits:** One model, one repository and three questions. An earlier test had found that a background note reaches the agent in
  the same turn. That is true, but it says nothing about the next step.

## Tests that run a function, 2026-12-17

**Since version 0.42.0, `code_trace` names a test that really runs the function for 70 % of the tested functions of one code base and 88 % of another,
in place of 32 % and 36 %. Haiku 5.5 found the tests of a function in 21 % fewer turns, and its lists were slightly less accurate.**

### The tests named, against a record

A pytest plugin recorded which functions each test ran, in a Python library with 1,521 functions and in the Python part of an application with 317. In them, 1,216 and
232 functions ran in a test. The script compared the answers with this record.

| Question | Library | Application |
| --- | --- | --- |
| A right test among those that call the function | 32 % | 36 % |
| A right test, with the tests of its callers | 70 % | 88 % |
| Every test that ran it, with the tests of its callers | 25 % | 64 % |
| Functions to which no call from a test leads | 475 | 83 |
| Of these, functions that a test had run | 276 | 24 |

| Calls from the test to the function | Library: tests, share that ran it | Application: tests, share that ran it |
| --- | --- | --- |
| 1, so the test calls it | 1,962, 92 % | 198, 96 % |
| 2 | 5,237, 75 % | 580, 75 % |
| 3 | 8,218, 59 % | 537, 47 % |
| 4 | 9,876, 42 % | 330, 29 % |
| 5 | 9,293, 28 % | 256, 12 % |
| 6 | 8,524, 18 % | 324, 6 % |
| 7 | 6,523, 15 % | 339, 0 % |
| 8 | 4,356, 11 % | 206, 0 % |

- **Three calls are the limit for names.** After that, most of the tests did not run the function.
- **Tests behind an uncertain call** were right nearly as often in the library: 68 % in place of 78 % with one caller between, and 57 % in place of 59 % with
  two. The application has too few to tell.

### With agents

Haiku 5.5 was asked which tests run one function, and had to name them without running them. The record said which were right.
Both versions had the same task, the same files and two runs for each function. No function was used in two rounds.

| Round | Functions | Accuracy before, after | Turns before, after | Characters read before, after | Cents per run before, after |
| --- | --- | --- | --- | --- | --- |
| 1. Draft with a plain list of the tests | 12 | 0.85, 0.69 | 10.2, 8.8 | 36,800, 33,500 | – |
| 2. Draft with the way to each test | 12 | 0.89, 0.87 | 11.4, 8.9 | 36,200, 25,200 | 1.22, 1.03 |
| 3. Finished code, first wording | 12 | 0.94, 0.84 | 9.9, 7.9 | 39,900, 33,100 | 1.15, 1.05 |
| 4. **Version 0.42.0** | 16 | 0.87, 0.84 | 10.6, 8.4 | 40,500, 32,100 | 1.23, 1.04 |

Accuracy is the F1 score: 1 means all right tests and no wrong one.

- **The rule was set before rounds 3 and 4:** at most 0.05 less accuracy per function and at least 10 % fewer turns. Round 3 failed with 0.09 less. Round 4 passed with
  0.04 less (p = 0.10) and 25 % fewer turns per function (p = 0.04).
- **What went wrong in round 3:** For one function, 12 tests ran it through a command line. The answer named other tests and did not say that some may be missing.
  The agents took the list for complete, and their accuracy was 0.11 in place of 0.94. The final wording says that other tests may run it unseen. With it, four more runs for this function
  reached 0.91.
- **The loss may be real.** The new answer was less accurate in all four rounds. In round 4, the agents found almost as many right tests as before (0.93 in place of 0.95), but named more wrong ones:
  0.83 of the named tests were right in place of 0.89. Some agents did not read the calls on the way.

### Length, time and lost places

For each function and class of three repositories, a script compared the answer of version 0.40.1 with the new one.

| Measure | Library | Application | Pantry |
| --- | --- | --- | --- |
| Names | 1,679 | 3,586 | 3,509 |
| Answers with tests of callers | 1,119 | 2,520 | 1,055 |
| Answers with a group for evals and examples | 75 | 481 | 273 |
| More characters, median | 457 | 393 | 0 |
| More characters, the longest tenth | 1,768 | 1,636 | 504 |
| Answers that give up more details than before | 1 | 3 | 0 |

- **No caller is lost, but 13 answers no longer name a file that the old one named:**
  - In six, several definitions share the name, and the answer lists the calls of another one. As before, it lists them for one definition only, but that
    of the code now comes before one in an eval. A new sentence says for how many definitions the calls are missing.
  - In four, an uncertain place is counted in place of named. For one of them, `ready`, the list of calls is new and takes the room.
  - In one, the line of an eval stands there without its text.
  - In two, both for the frequent name `now`, 15 files with mentions in prose are only counted. The group for evals needs 150 characters more, and the
    mentions [give up their lines first](../docs/Explanations.md#code-tracing).
- **In four answers, the callers or tests show less than before,** because the new lines take room. All four are for frequent names such as `save` and `load`, and
  each answer says that it was shortened.
- **Time:** Once the files are read, the median answer takes 4.0 ms in place of 3.9 in the library, 12.8 in place of 8.3 in the application, and 14.4 in place of 14.6 in the
  pantry. The first call for a common name in the application takes 1.1 to 1.4 seconds in place of 0.4 to 0.8, because up to 150 functions are
  followed. With 10 definitions of the name, 0.25 seconds of it are for the list of calls.
- **Limits:** One small model, two Python repositories and two runs for each function. The recording plugin sees only the process of the tests, so a test that starts a command in another process counts
  as not running the function. A function that only a fixture of the test starts counts as run by it. Three of 1,340 tests of the library failed while they were recorded.
- **Cost:** 2.41 US dollars for 212 runs.
- **How:** The first part is [a script in this folder](README.md#compare-the-tests-that-code_trace-names-with-those-that-ran). The agents ran in a copy of the repository,
  each with a plugin folder of one version, and a script compared the names in their answers with the record.

## Binary files with `file_inspect`, 2026-12-17

**Haiku 5.5 answered five questions about five binary files with a third of the output and less than half of the cost once `file_inspect` could
read them.** It took 14 seconds in place of 37. Opus 5.5 read less and was faster too, with more calls. Every run in the table had the right answers.

The files were an Excel workbook with 640 orders, an image with the settings that made it, a Python wheel, a SQLite database
and a PDF file with 24 pages, all invented. The task named the files and said nothing about a tool. Each run was one session in auto mode
without any settings of the user.

| Model | Version | Runs | Ran scripts in the shell | Calls | Characters read | Output tokens | Seconds | Cents per run |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Haiku 5.5 | 0.40.1 | 5 | 5 | 11.2 (9 to 13) | 19,938 | 6,788 | 37 | 1.4 |
| Haiku 5.5 | **0.41.0** | 5 | 0 | 9.4 (7 to 11) | 8,722 | 2,334 | 14 | 0.6 |
| Opus 5.5 | 0.39.2 | 2 | 2 | 4 | 14,194 | 2,248 | 29 | 31 |
| Opus 5.5 | **0.41.0** | 2 | 0 | 5.5 | 5,384 | 1,099 | 11 | 23 |

- **The first draft was worse than the shell.** Haiku needed 23 calls, about twice as many as without the tool, because the tool refused what it
  tried: SQL for a workbook, a fifth call at the same time, and a question to an archive.
- **A hint has to stand where agents begin.** In the next draft, only the overview of a workbook said that SQL works. In 2 of 4 runs, Haiku
  began with one sheet, did not see that, and needed 15 and 19 calls. Now the rows of a sheet say so too.
- **One run of a draft gave a wrong sum.** Its database had been copied while another program was writing to it. Since then, the answer says
  when half of a change may be included.
- **Limits:** One task, and few runs. The computer had `sqlite3`, `unzip` and `qpdf`, but neither `pdftotext` nor the Python packages `openpyxl` and Pillow, so
  the shell had to do more work than elsewhere. All 39 runs together, with the drafts, cost 2.33 dollars at list prices.

### How often agents open binary files

Before the work, a script went through the logs of 520 Codex sessions on one computer, from 2026-03-16 to 2026-12-17, with 113,335
tool calls. It called no model.

| Format | Calls | Sessions |
| --- | --- | --- |
| Excel | 419, of which 34 failed | 29 |
| Images | 412, for example for the size in pixels (269), a checksum (158) or embedded text (58) | 61 |
| Archives | 88 | 36 |
| Safetensors | 56 | 17 |
| SQLite | 53 | 12 |
| PDF | 2 | 1 |
| Word and PowerPoint | 0 | 0 |

Together that is about 1 % of all calls. The median command for a workbook had about 1,100 characters. Only 8 of the calls for Excel were made in the last 30 days.

- **Limits:** Rules about the text of a command found these calls, so the numbers are approximate. One person's projects decide which formats occur.

## What changed in Git, 2026-12-17

**All 8 runs of Haiku 5.5 began with `file_inspect` once its instructions named it as the first call for a branch, and needed about
6.6 steps in place of 11.4. The cost stayed the same.** Opus 5.5 began with it too, but it saved nothing in its few runs.

Two tasks asked for a review of a branch in a Python project, with 9 and 22 changed files. Each run was one session in
auto mode, with the text about the shell. A good answer was written as ten facts before the first run, and a script looked for them.

| Task and model | Version | Runs | Used the tool for Git | Still ran `git diff`, `log` or `show` | Steps | Characters read | Facts of 10 | Cents per run |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 9 files, Haiku 5.5 | 0.39.2 | 4 | 0 | 4 | 10.5 (9 to 13) | 40,146 | 10 | 1.8 |
| 9 files, Haiku 5.5 | Earlier draft | 4 | 4 | 3 | 10.0 | 82,742 | 10 | 2.1 |
| 9 files, Haiku 5.5 | 0.40.0, first wording | 4 | 1 | 4 | 8.5 (8 to 9) | 51,775 | 10 | 2.0 |
| 9 files, Haiku 5.5 | **0.40.0** | 4 | 4 | 2 | 7.0 (5 to 9) | 79,483 | 10 | 1.8 |
| 22 files, Haiku 5.5 | 0.39.2 | 4 | 0 | 4 | 12.3 (11 to 14) | 56,969 | 9.5 | 1.5 |
| 22 files, Haiku 5.5 | Earlier draft | 4 | 4 | 3 | 8.0 | 78,811 | 9.8 | 1.4 |
| 22 files, Haiku 5.5 | 0.40.0, first wording | 4 | 4 | 3 | 6.8 (5 to 8) | 65,879 | 9.8 | 1.2 |
| 22 files, Haiku 5.5 | **0.40.0** | 4 | 4 | 1 | 6.3 (5 to 9) | 71,686 | 9.8 | 1.3 |
| 9 files, Opus 5.5 | 0.39.2 | 1 | 0 | 1 | 13 | 141,060 | 10 | 89 |
| 9 files, Opus 5.5 | Earlier draft | 1 | 1 | 1 | 22 | 204,877 | 8 | 107 |
| 9 files, Opus 5.5 | 0.40.0, first wording | 1 | 1 | 1 | 17 | 167,581 | 9 | 99 |
| 22 files, Opus 5.5 | 0.39.2 | 1 | 0 | 1 | 13 | 135,742 | 10 | 70 |
| 22 files, Opus 5.5 | Earlier draft | 1 | 1 | 1 | 15 | 143,427 | 10 | 81 |
| 22 files, Opus 5.5 | 0.40.0, first wording | 1 | 1 | 1 | 11 | 138,378 | 10 | 82 |

- **The wording probably matters.** The first wording said "call file_inspect in place of `git diff`", far down in the instructions. The final
  one is their second line and says "your first call is file_inspect with its Git name, before any `git log`, `git diff --stat` or `git diff`".
  With 9 files, 1 of 4 runs used the first and 4 of 4 the final one. The final build also treats links, large new files and renamed secrets
  differently, which neither task contains. Four runs for each task are too few to be sure.
- **Haiku reads more per call** and needs fewer calls, so the cost does not fall.
- **Opus goes on in the shell.** After the first answer, it put several `sed` ranges and searches into one command. The shell can do that, and a tool
  that only reads cannot.

**The answers agree with Git.** For the last 300 commits of each of three repositories, a script compared the number of files and the number of new and
removed lines with Git. In the 562 complete answers it also compared the changed lines of each file and the text of every numbered line. It found no difference. The answer had 0.96, 1.07 and 1.18 times as many characters as `git diff` in the median,
and came after 24 to 31 ms. The other 338 answers named what they left out.

### What agents read in the shell

Before the trial, a script went through the logs of 18 sessions on one computer, with 3,148 shell calls. It called no model.

| Question | Count |
| --- | --- |
| Shell calls that only read | 1,092 |
| Of these, `file_inspect` 0.39.2 could have answered | about 50 % |
| Also with files of a commit | 70 % |
| Also with changes, commits and the state of the checkout | 96 % |
| Diffs with changed lines, after which the agent opened a changed file within its next 8 reading calls | 68 of 122 |
| Calls of `git diff` and `git show` that asked for whole functions with `-W` | 0 of 435 |
| Share of what agents read that was in their context already | 5 to 7 % |
| Shell calls whose output was too large | 28 of 3,148 |

The percentages come from rules about the commands, not from reading each case. For the branch with 9 files, `git diff` printed
21,895 characters, `git diff -W` 120,498 and `file_inspect` 26,798.

- **Limits:** Two tasks on one repository, and few runs. The final wording was not tried with Opus. The review afterwards corrected
  rare cases, such as very long lines and files that were only touched. The agents had the build before that. The earlier draft took the functions from
  `git diff -W`, and an earlier round of it, with 9 runs, is left out of the table. All 47 runs together cost about 7 dollars at
  list prices. What agents choose in real sessions [was counted later](#choice-of-tools-counted-again-2026-12-20).

## Hints for searches through WSL, 2026-12-17

**The hint about `code_trace` now reaches 10 of 22 recorded sessions, and in all 10 the two or more names belong to
the repository that the agent searched.** Version 0.38.2 reached 7 sessions. In at least 4 of those 7 it looked in the
wrong repository, in one it looked in the right one, and all 7 of its hints named everyday words such as `file` or `text`.

The sessions come from one Windows computer, whose repositories lie inside WSL. In two days, 755 of their 818 shell calls
with a search went through `wsl`, and most searched another repository than the one in which the session was opened.
A script gave every recorded command of 2026-12-15 to 2026-12-17 to both hints, in the order of each session. It called no model.

| Sessions with a hint, of 22 | 0.38.2 | 0.39.0 |
| --- | --- | --- |
| About `code_trace` | 7 | 10 |
| About `file_inspect` | 12 | 17 |

With the new version, finding the names took 0.03 to 0.24 seconds, without the start of the hook.

- **Limits:** Worktrees that are gone were replaced by the main checkout of today. The old hint was given every
  command, although its hook does not start for each of them. One model read the hints. Whether agents follow them there, and
  whether that saves work, is not measured.

### What agents chose in the same sessions

`just tool-choice` counted the sessions on Windows from 2026-12-16 on. Agents chose `git_deliver_push` in 82 of 82 cases and
`git_deliver_merge` in 34 of 34, but `git_deliver_status` in 24 of 86 and `file_inspect` in 6 of 340. They called `code_trace`
twice. **This says little about the tools of today:** no log names a version newer than 0.31.0 as the one with which its session
started, and a session keeps its version until it is restarted.

## `file_inspect` for several files, 2026-12-17

**Opus 5.5 used `file_inspect` in all 5 runs once it could search and read several files in one call, and needed
about 4 steps in place of 6.** Haiku 5.5 used it in 9 of 14 runs. With version 0.36.0, neither used it in any of 5 runs.
The cost per run stayed about the same.

Agents that know which files matter send one shell command with a `grep` pattern for each file, and then read around the
matches with `sed -n`. Version 0.36.0 had no answer to that: it refused `match` in Markdown and in a `justfile`. So the tool got a
search that returns the function or section around each match, a list of files with a part for each, and
`question` for an agent that knows no pattern.

Both tasks had five questions about five named files. In the Python repository a search finds each answer. In the
TypeScript repository most answers need the code around it. All runs were in auto mode, with the text about the shell.

| Task and model | Version | Runs | With the tool | Steps | Characters read | Cents per run |
| --- | --- | --- | --- | --- | --- | --- |
| Python, Opus 5.5 | 0.36.0 | 1 | 0 | 6 | 7,344 | 37 |
| Python, Opus 5.5 | 0.38.0 | 3 | 3 | 3.7 | 18,971 | 34 |
| TypeScript, Opus 5.5 | 0.36.0 | 1 | 0 | 6 | 11,337 | 27 |
| TypeScript, Opus 5.5 | 0.38.0 | 2 | 2 | 5 | 12,370 | 33 |
| Python, Haiku 5.5 | 0.36.0 | 2 | 0 | 8 | 35,263 | 1.15 |
| Python, Haiku 5.5 | 0.38.0 | 7 | 4 | 8.0 | 29,869 | 1.17 |
| TypeScript, Haiku 5.5 | 0.36.0 | 1 | 0 | 3 | 21,979 | 0.81 |
| TypeScript, Haiku 5.5 | 0.38.0 | 7 | 5 | 6.0 | 22,018 | 0.98 |

- **Every answer held the facts that a script looked for.** One run of version 0.36.0 wrote its answer into another folder, and
  was checked by hand.
- **The runs improved the tool.** The rows for 0.38.0 hold four drafts. A capital letter in a pattern made the whole search
  sensitive to case and hid a match. `file:1-32,67-143` was not understood. A question together with a part such as
  `justfile?retry` was refused, and the agent went back to the shell. In the last draft, all 3 runs used the tool.
- **The search returns more text than `grep`.** Since the second draft, a part with only one of several searched words comes back as
  its line alone.
- **A list alone was not enough.** An earlier draft had only the list of files, with one object for each. Opus did not use it
  in its one run. Haiku did, and read more than before.
- **The hint after a shell command hardly works.** It arrived in 6 runs of Haiku, and 1 of them then used the tool.
- **Limits:** Few runs, two tasks, and the files were named in the task. The first run of a draft pays for storing its new
  description, so the costs compare badly. 22 runs cost 2.13 dollars, and 4 earlier ones 0.76 dollars.

## Workers and batches for the index, 2026-12-16

**Four workers index more than twice as fast as one. Larger batches are slower on the processor.**

ColGREP 1.8.5 with its default model indexed the same 296 pieces of code from three repositories, once for each row and
twice for the first one. The computer has an Intel i7-14700, and ColGREP ran in WSL. Another index was not
being built at that time.

| Workers | Pieces in a batch | Seconds | Memory |
| --- | --- | --- | --- |
| 1 | 1 | 13.0 and 12.9 | 1.1 GB |
| 1 | 4 | 28.4 | 1.5 GB |
| 1 | 16 | 55.2 | 3.3 GB |
| 1 | 64 | 99.7 | 9.8 GB |
| 2 | 1 | 8.0 | 1.3 GB |
| 4 | 1 | 5.5 | 1.6 GB |
| 8 | 1 | 4.5 | 2.2 GB |
| 16 | 1 | 5.0 | 3.1 GB |

Three whole repositories with one worker and batches of one piece, as the pantry did it before:

| Pieces | Seconds | Memory |
| --- | --- | --- |
| 4,665 | 238 | 2.1 GB |
| 10,039 | 367 | 1.7 GB |
| 4,108 | 248 | 2.1 GB |

- **Limits:** One run each. The 296 pieces are a small sample, and larger batches were measured with one worker only. Four
  workers were not measured on a whole repository, and no graphics card was. While the three repositories were indexed,
  another session was indexing for a part of the time.

## `file_inspect` as the first look at a long file, 2026-12-16

**Opus 5.5 opened a long file with `file_inspect` once its description was always in view.** A new instruction
alone was enough for Haiku 5.5, but not for Opus.

An agent does not know the length of a file before it opens it. The new instruction names this reason: start with
`file_inspect` in place of `wc -l` and `cat`, because a short file comes back whole and a long one as its length and its
functions. The task had five questions about one named file of about 1,400 lines, in Python or in
TypeScript. It did not say that the file is long.

| In auto mode, with the text about the shell | First look with the tool | Steps | Characters read | Cents per run |
| --- | --- | --- | --- | --- |
| Haiku 5.5, version 0.32.0 | 1 of 3 | 12.3 | 47,284 | 1.90 |
| Haiku 5.5, with the instruction | 3 of 3 | 12.7 | 41,004 | 1.60 |
| Haiku 5.5, also always in view | 2 of 2 | 11.5 | 41,411 | 1.85 |
| Opus 5.5, version 0.32.0, Python file | 0 of 1 | 10 | 29,408 | 52.5 |
| Opus 5.5, with the instruction, Python file | 0 of 1 | 9 | 23,419 | 50.9 |
| Opus 5.5, also always in view, Python file | 1 of 1 | 6 | 13,900 | 44.0 |
| Opus 5.5, also always in view, TypeScript file | 1 of 1 | 7 | 23,705 | 51.0 |

- **Every answer held the facts that a script looked for.** Two answers about the TypeScript file named 8 of its 10
  top-level functions.
- **The list served as a map.** Opus then read the lines it wanted with `sed`, and never asked for `names`. `sed` shows no line
  numbers, and some lines in the answers were off by one. One answer of Haiku named wrong lines.
- **Functions were cut too early.** In the runs with the instruction, 6 of 10 and 6 of 8 functions were cut, and Haiku
  read them again. The version that is always in view has twice the space and shares it by need: the same calls now
  cut 1 of 10 and 2 of 8.
- **A shell command was no way out.** Before this, the plugin offered `inspect` as a command in the shell, announced at
  session start. None of 6 agents with Haiku and 2 with Opus used it for questions about several files. The
  longest had 304 lines of code or 487 of a `justfile`.
- **Where it can pay off:** In the owner's sessions of one week, Opus printed files under 300 lines nearly whole. Of 22 code
  files above 1,000 lines it printed none whole and saw 11 % of the lines. From
  about 800 lines, a list and the needed functions should cost less than the whole file. That is an estimate.
- **Cost:** 12 runs for $2.13 at list prices, and 8 runs for $0.53 with the shell command.
- **Limits:** One or two runs for each line with Opus, and one file compared between versions. The choice is clear, but
  the saving is only a hint. Nothing was measured for short files, or without auto mode. The auto mode was
  switched on as in [the test before](#file_inspect-in-auto-mode-2026-12-16).

## Whole code for names that an agent knows, 2026-12-16

**With a draft of `code: "whole"`, Haiku 5.5 used `code_trace` more often, though not certainly (p = 0.12), and made
the second call as intended. It read more text. Fewer steps are likely but not certain, and the cost stayed the same.**
The owner keeps it as a first step.

The four questions ask how a feature works over several files, and name two to six functions. They come from real
sessions in two repositories and were drawn at random. The facts that a good answer has to name were written before
the first run. "Draft" returned the whole code of the names, a list of functions around them, and whole code again for
the names chosen from it.

| Haiku 5.5, free choice of tools | Version 0.31.0, 12 runs | Draft, 20 runs | Chance alone |
| --- | --- | --- | --- |
| Used `code_trace` | 7 | 17 | p = 0.12 |
| Steps | 10.6 | 8.9 | p = 0.11 |
| Characters read | 43,000 | 63,200 | p = 0.005 |
| Cost of a run | 1.8 ct | 1.9 ct | p = 0.14 |
| Expected facts in the answer | 83 % | 78 % | p = 0.15 |

- **The second call works.** 15 of the 17 agents that used the draft asked for the functions they had chosen. Of the
  code that these calls returned, 93 % belonged to functions that the answers then named.
- **Told to call the tool first**, eight runs each, the draft needed 7.8 steps and 1.6 ct, and version 0.31.0
  needed 6.5 steps and 1.3 ct.
- **Quality is open.** The count of facts favours version 0.31.0 a little. One reader ranked the 16 answers of
  the told runs without knowing the version, and put the draft at 1.9 and version 0.31.0 at 3.1 of 4. Some answers
  name their calls, so this reading was not fully blind.
- **Many never saw the list.** It came only with a first call. The draft was called in 30 runs: 17 with a free choice, the
  8 that were told, and the 5 with the hint below. In 14 of them, the agent asked for whole code at once.
- **An earlier draft** answered with a map of the named parts and excerpts of their code. It was tested with
  other questions, and only 1 of 17 agents followed its advice to ask again
  ([issue 90](https://github.com/markur4/ltcook-pantry/issues/90)).
- **The hint after a search:** Five more runs, on two of the questions, had the old descriptions and the hook. All five
  called the tool right after the hint. Without it, 1 of 6 used the tool. They needed 11.0 steps against 10.2, so
  the hint alone saved nothing.
- **The final version differs from the draft.** It shows the list with every question, says what to ask for when
  a name does not exist, and leaves ordinary calls unchanged. Asked again with all 63 recorded calls, it showed 95 % of
  the lines of code of the first calls and 98 % of the later ones, and its answers were 8 and 15 % longer. No agent has
  used it yet.
- **Not measured:** other models, long sessions, in which each step costs more, and auto mode.
- **How:** `claude -p` with a shell and isolated settings, 53 runs and one trial run for $0.95 at list prices. The questions come from
  private work and are not published.

### Speed of whole code and of the hint

Measured once or twice each on 2026-12-16, with the final version on one computer: Linux in WSL, and Windows where
it says so. No model was called.

| What | Seconds |
| --- | --- |
| The 63 recorded calls with `code: "whole"`, in repositories of up to 680 files: mean, and slowest | 0.4 and 1.6 |
| Five central classes and functions of LTCook Classic, 680 files, with a question | 2.6 |
| The hook, for a search without two names to look up, or after the hint | 0.1 |
| The hook, for a search with two names, also in LTCook Classic | 0.4 to 0.7 |
| The hook on Windows for a checkout in WSL: with two names, and after the hint | 1.1 and 0.2 |
| The hook outside of Git, where it stays silent, with a session record of 200 MB | 0.4 |

An earlier version of the hook also read folders outside of Git. A search in a large folder for temporary files then took 3.3
seconds, so the final version leaves such folders out. The hook was started by hand with the input that Claude Code sends:
`node plugin/server/pantry.mjs search-hint`.

## Every place of a name, 2026-12-16

**`code_trace` now names 98 % of the files that a past rename had to change and that contain the old name,
before 65 %. No agent has used the new answer, so this does not show that renames get better.**

Each rename was asked about in the commit before it, with the old name alone. A file counts when the
answer names it.

| | Version 0.30.0 | Now |
| --- | --- | --- |
| The ten renames of `renames.ts` | 67 of 107 | 102 of 107 |
| 155 renames of a name that stood in at most 40 files | 631 of 975 | 956 of 975 |
| The same without that limit, 289 renames | 1,361 of 2,025 | 1,812 of 2,025 |
| Characters of the answer, median of the 155 | 1,070 | 2,619 |
| Characters for 300 ordinary functions and classes, median | 826 | 990 |
| The same, mean | 1,223 | 1,598 |
| The same, nine of ten are shorter than | 2,281 | 3,884 |

- **Nothing got lost in the ordinary answers.** The lists of definition, callers, uses and tests are the same in
  all 300, and each file that an answer named before is still in it.
- **Where the renames come from:** a script looked in the Git history of 12 repositories of the owner for commits that
  replaced one name by another in several files. It finds swapped words, so declared names are rare among them.
- **What is missing:** the list did not fit for 7 of the 155 names, and for 92 of the 289. For 5 of the 289, the answer
  no longer says which spelling stands in which line. It still names the files.
- **The kinds are rules, not a measurement.** They were checked by eye on a sample, and no share of wrong
  ones is known.
- **How:** `bun evals/code-trace/renames.ts` for the first row. The other rows come partly from private repositories, so
  their script is not part of this one. Both without a model.

## `file_inspect` in auto mode, 2026-12-16

**In auto mode, agents list a folder with `file_inspect` too, but they read named files without it.** All 8
agents chose it for a folder, and none of 10 chose it for questions about five files. A draft that
reads several files in one call did not change that.

In auto mode, Claude Code can tell the model that it may read files with `cat`, `sed -n` and `grep`. In the
owner's sessions with that text, Opus 5.5 made 2,711 shell calls and 300 calls of Read and Grep. In
three sessions in auto mode without it, there were 188 and 180.

**Listing a folder.** The task of [the complete list](#the-complete-list-of-a-folder-2026-12-16), with version 0.30.0.
"With a sentence" adds an instruction of the project to use `file_inspect` for folders and long code files.

| | Listed the folder with the tool | Of those, searched for declarations again |
| --- | --- | --- |
| Haiku 5.5 | 4 of 4 | 3 of 4 |
| Haiku 5.5, with a sentence | 2 of 2 | 1 of 2 |
| Opus 5.5 | 1 of 1 | 0 of 1 |
| Opus 5.5, with a sentence | 1 of 1 | 0 of 1 |

**Reading parts of several files.** Five questions about five named files, such as a `justfile`, three Python files
and a guide. The draft took a list of files, each with its own functions, lines or section, and the
instructions named it in place of several `cat`, `sed -n` or `grep`.

| Haiku 5.5, five runs each | Used the tool | Steps | Characters read | ct per run |
| --- | --- | --- | --- | --- |
| Version 0.30.0 | 0 of 5 | 6.8 | 32,463 | 0.97 |
| Draft | 0 of 5 | 8.6 | 31,102 | 0.95 |

- **Every answer was right**, in both tasks and all variants. The tool was listed in all runs, and the new
  instruction in all five with the draft.
- **How:** `claude -p` in auto mode with isolated settings. Claude Code does not give Haiku the text about the shell.
  Two undocumented variables of Claude Code 2.1.332 switched it on, except in one run of Haiku with the folder.
- **Cost:** 18 runs for $0.79 at list prices.
- **Limits:** Few runs, one task for a folder, and two for several files. Opus 5.5 did not try the draft.

## A line that tells agents to ask first, 2026-12-16

**With the advice as the first line of the server instructions, all 8 agents asked `code_trace` a question before any
other search. Without it, 1 of 8 did.**

Version 0.34.0 already said to ask a question when the name is unknown, but at the end of a long paragraph. The test
added a line of its own at the top and changed nothing else. The eight questions are a part of the 22 in
[the next section](#code_trace-with-only-a-question-with-agents-2026-12-16): for each of the two repositories, the first
three descriptions and the first commit message. Haiku 5.5 answered each question once with each version.

| Arm | Asked before any other search | Right function | Turns | Characters read | Cost per run |
| --- | --- | --- | --- | --- | --- |
| 0.34.0 | 1 of 8 | 7 of 8 | 10.3 | 27,733 | 1.11 ct |
| 0.34.0 with the line | 8 of 8 | 8 of 8 | 6.6 | 18,095 | 0.83 ct |

- **The rule was set before the runs:** the line works if at least 4 of 8 agents ask first, and no fewer are right than
  without it. It meets the rule.
- **Turns, text and cost were not judged,** because eight questions are too few. For the two commit messages, the turns
  hardly differed (12 with the line, 13 without).
- **Limits:** One model, one run for each question and arm, and only tasks that look for code. Whether the line
  causes needless calls in other tasks is not tested, nor what agents do while the search index is still being built.
- **What was released differs slightly:** Version 0.35.0 also drops the sentence at the end of the paragraph, because the
  new line says the same.
- **Cost:** 16 runs for $0.16 at list prices.

## `code_trace` with only a question, with agents, 2026-12-16

**Told to start with a question to `code_trace`, agents needed about a third fewer turns and at most half the
text than without the pantry. The short choice of 0.31.0 was not measurably better at this than the answer of
0.30.0, and untold, Haiku 5.5 hardly ever asked.**

22 questions about LTCook Classic and AppRC that only ask where something is, one run of Haiku 5.5 for each question and
arm. 12 describe a function without its name, drawn at random from those not used for choosing the ranking.
10 are messages of past commits, and the agent had to say where the change belongs. A script checked whether
the answer names a right function. "Told" means that the prompt said to start by asking `code_trace` a question.

| Arm | Right function | Turns | Characters read | Cost per run | Asked only a question |
| --- | --- | --- | --- | --- | --- |
| Without the pantry | 21 of 22 | 9.3 | 37,704 | 1.09 ct | – |
| 0.30.0 | 17 of 22 | 9.4 | 28,385 | 1.06 ct | 2 of 22 |
| 0.31.0 | 17 of 22 | 10.6 | 30,946 | 1.17 ct | 1 of 22 |
| 0.30.0, told | 18 of 22 | 6.5 | 13,835 | 0.77 ct | 22 of 22 |
| 0.31.0, told | 19 of 22 | 6.1 | 17,357 | 0.79 ct | 22 of 22 |

- **The rule was set before the runs:** 0.31.0 saves work if it is right about as often and needs at least 10 % fewer
  turns or less text than both other arms. It does not meet the rule, because it did not beat 0.30.0.
- **Told, 0.31.0 against no pantry:** 35 % fewer turns (95 % range 23 to 45) and 54 % less text (46 to 62).
- **Told, 0.31.0 against 0.30.0:** 6 % fewer turns (from 27 % fewer to 20 % more) and 25 % more text (from 4 % less to
  67 % more). So no difference is shown. The second call is the likely reason for the text: 19 of 22 agents
  made one with a name, against 6 of 22 with 0.30.0.
- **Right answers:** The arms with the pantry were right less often than the one without. With one run for
  each question this may be chance, but it is not shown that the answers are equally good. For the 12
  descriptions, 0.31.0 told and no pantry were right in all 12, and 0.30.0 told in 10.
- **The two arms that were told** were added after a trial with one question, in which no agent used the tool.
- **Limits:** One model and one run for each question and arm. A commit can have more right places than those it
  changed. The search index was complete before each run.
- **Cost:** 110 runs for $1.07 at list prices.
- **How:** `claude -p` with a shell and isolated settings, as for the runs with a shell below.

## `code_trace` with only a question, 2026-12-16

**The short choice of 0.31.0 names a right place more often than the answer before, and for the described functions it is shorter.
With agents, it was not better than that answer ([results](#code_trace-with-only-a-question-with-agents-2026-12-16)).** These tests call no model.

**Past commits.** The question is the message of a commit, and a place is right when that commit changed it.
Both versions saw the repository as it was before the commit and ranked by words only. "Known" are LTCook
Classic, AppRC and a private repository, which were also used to choose the ranking. "New" are the pantry,
buildben, graphigs and datamodel-workflow, which nobody had used for that.

| Commits that changed | Version | Known: first, first 5, whole list | New: first, first 5, whole list |
| --- | --- | --- | --- |
| Code (180 known, 153 new) | Before | 12 %, 34 %, 52 % | 8 %, 32 %, 56 % |
| | 0.31.0 | 23 %, 58 %, 73 % | 21 %, 48 %, 74 % |
| Documents (161 known, 69 new) | Before | 17 %, 42 %, 60 % | 23 %, 59 %, 72 % |
| | 0.31.0 | 19 %, 58 %, 65 % | 28 %, 68 %, 77 % |
| Tests (158 known, 24 new) | Before | 0 %, 1 %, 1 % | 4 % in the whole list |
| | 0.31.0 | 16 %, 34 %, 34 % | 33 %, 63 %, 63 % |

The whole list had 22 places before. Now it has 15 of the code, 8 of documents and 5 of tests, and each
share counts the places of its own list.

**Described functions.** A model had described 94 functions without their names. The whole tool got these
descriptions as questions.

| | Before, by words | 0.31.0, by words | Before, with ColGREP | 0.31.0, with ColGREP |
| --- | --- | --- | --- | --- |
| The function comes first | 26 % | 36 % | 27 % | 33 % |
| Among the first three | 36 % | 56 % | 41 % | 57 % |
| In the list | 43 % | 80 % | 45 % | 83 % |
| Its file is in the answer | 89 % | 90 % | 89 % | 91 % |
| Characters, median | 4,482 | 3,704 | 4,560 | 3,680 |

- **Of these 94, 47 were held out** and had no part in choosing the ranking. The function was in the list for 47 % of
  them before and for 77 % now, by words.
- **The gain is the function, not the file.** The file was nearly always there before too. The answer now
  names the right function in it.
- **ColGREP added little:** three more functions of 94 in the list, and three fewer in the first place. On 21 commits
  it added none to the list.
- **How much ColGREP counts:** On the same 21 commits, a right place was among the first five in 71 % of the cases
  when words count twice as much, and in 38 % with a place from each ranking in turn, as before. On the 94
  descriptions, the two ways differed by at most three functions of 47 there.
- **For names the old ranking stays:** Of 21 files that past renames changed, the ranking by functions found 10 to 11 and
  the one by blocks 12 to 13.
- **The second call works:** For 301 of 304 listed functions, the name with `paths` showed the code of exactly this
  function. Before `paths` decided it, 293 did.
- **Speed:** 0.4 to 2.1 seconds for the first question in a repository, and up to 0.1 seconds after that, by words.
- **Limits:** A commit message is not a question that somebody asked, and a model wrote the descriptions. A
  function that a commit did not change can be a good answer too. The measurement with documents ignores
  that the answer takes at most two sections from each.
- **How:** [`commits.ts`](code-trace/commits.ts) for the commits. The descriptions come partly from a private
  repository and are not published.

## The complete list of a folder, 2026-12-16

**With new server instructions, all 11 agents listed the folder with `file_inspect`. Haiku 5.5 still
searched for the same declarations again in every run, so it saved nothing.**

The task was the one of `file-inspect-overview`: name the exported functions and classes of every file, with
their public methods. It was asked about two folders: seven TypeScript files of LTCook Classic, and
12 Python files of AppRC with six other files beside them. "Draft" is version 0.29.1 with the
new instructions, the short constants and the names of other files.

| | Listed the folder with the tool | Of those, searched for declarations again | Characters read |
| --- | --- | --- | --- |
| Haiku 5.5, version 0.29.1 | 4 of 8 | 4 of 4 | 13,743 |
| Haiku 5.5, draft | 8 of 8 | 8 of 8 | 13,248 |
| Opus 5.5, draft, TypeScript | 2 of 2 | 0 of 2 | 2,887 |
| Opus 5.5, draft, Python | 1 of 1 | 1 of 1 | 7,461 |

- **The instructions made the difference in choice.** An agent chooses before it sees the list. With eight
  runs each, a part of the difference between 4 and 8 may be chance.
- **Two more runs of version 0.29.1** called the tool for each file in place of the folder.
- **Opus and the TypeScript folder:** In the two [earlier runs](#code_trace-and-code-in-file_inspect-2026-12-16) with the sentence
  that the list is complete, Opus had searched again both times.
- **The answers were equally good.** Every run named every function, class and public method.
- **The Python folder showed a gap.** Its `__init__.py` passes on two classes, and the draft showed only
  that it has `__all__`. Several agents opened the file. The final version lists these names.
- **Cost:** 19 runs for $1.22 at list prices, about 1 ct for a run of Haiku and 36 ct for one of Opus.
- **Not measured:** the final version. Its instructions are the ones of the draft, but the re-exports
  were added and the sentence about completeness was made more exact.
- **Not in auto mode:** There, Claude Code can advise the model to read files through the shell. A
  [later test](#file_inspect-in-auto-mode-2026-12-16) had this advice, and all 8 agents listed the folder with the tool.
- **How:** `claude -p` with a shell and isolated settings, as for the runs with a shell below.

## `code_trace`, and code in `file_inspect`, 2026-12-16

**Claude Opus 5.5 chose the tools in 24 of 25 runs and needed fewer turns and less text for answers
that were equally good.** The gain comes from questions about callers. When the name was unknown,
and for the exports of one folder, the tools brought nothing.

Five questions about two public repositories, LTCook Classic and AppRC, each at a fixed commit. A script
graded the answers against a list that had been checked by hand. "Read" counts the characters that the agent's
tools returned.

| Question | Arm | Turns, no shell | Turns, shell | Read, shell |
| --- | --- | --- | --- | --- |
| `code-trace-callers`: who calls a function | With | 4.0 | 4.0 | 4,081 |
| | Without | 15.0 | 11.0 | 26,829 |
| `code-trace-entrances`: where a flow starts | With | 13.0 | 10.7 | 18,637 |
| | Without | 25.0 | 19.3 | 54,351 |
| `code-trace-breaks`: what breaks after a change | With | 11.0 | 8.0 | 23,483 |
| | Without | 22.5 | 18.7 | 46,534 |
| `code-trace-unnamed`: code without a known name | With | 12.5 | 15.0 | 67,141 |
| | Without | 13.5 | 12.7 | 57,665 |
| `file-inspect-overview`: the exports of a folder | With | 7.0 | 9.7 | 18,278 |
| | Without | 9.5 | 5.3 | 12,318 |
| **All** | With | **9.5** | **9.5** | **26,324** |
| | Without | **17.1** | **13.4** | **39,539** |

| | No shell, 2 runs per arm and question | Shell, 3 runs per arm and question |
| --- | --- | --- |
| Runs that chose the tool | 10 of 10 | 14 of 15 |
| Complete answers with and without it | all, all | all, all |
| Estimated cost per run with and without it | $0.32, $0.44 | $0.37, $0.43 |
| Seconds per run with and without it | not compared | 37, 48 |

- **The rule was set before the runs:** chosen in 8 of 10 runs, and equally good answers with less text or
  fewer turns. The average meets it. Two of the five questions do not.
- **The list of a folder was changed afterwards.** The agent had searched for the exports again, because the
  answer did not say that it was complete. Now it does. Three more runs with a shell took 5.7 turns and
  read 6,590 characters, so about as many turns as without the tool and half of the text. In one of the three, the agent did
  not use the tool.
- **Renames:** In the three older cases below, one run per arm without a shell, the scores with and
  without the tools were the same: 1.00 for `terra` and `control`, and 0.67 for `bridge`. The agent used
  `code_trace` in one of the three and Grep in the others.
- **The final version** answered each question once more with a shell: five complete answers, 7.8 turns and 22,791
  characters on average, and a tool chosen in 4 of 5. The runs in the tables came before the last corrections. Over all 33
  runs with the tools, the agent chose one in 30.
- **The list of a folder is the weak part.** With a shell, the agent chose `file_inspect` for it in 4 of 7 runs.
  Claude Code shows only the name of this tool until the agent looks it up.
- **Limits:** One model, five questions written by the author of the tool, and few runs. The questions
  name what they ask for, and real work is less clear.
- **How:** `evals/run.sh` runs the cases without a shell. The sandbox refused one on this computer, so
  the runs with a shell used `claude -p` with isolated settings.

**Against a compiler.** TypeScript's language service named 1,808 references to 400 declarations of LTCook
Classic. `code_trace` found 1,641 of them with certainty and marked 153 with `?`. It took 12 for another thing
of the same name, and gave 2 to another function with that name. No line was missing from the answers.
The other way round, the tool called 1,759 lines certain. 14 of them also declare the name, and the count above leaves
those out. 104 are not in the compiler's list. The 17 that were looked at are real uses, mostly imports of packages that were
not built in this checkout, so the compiler could not follow them.

**Files that never contain the name.** The ten renames of the [next section](#one-search-for-a-name-and-its-other-words-2026-12-15),
asked again with `bun evals/code-trace/renames.ts`, gave the same result as `code_search`. With only the name, the list of
possible places named 45 % of these files, and with a sentence on the meaning 50 %, in 8 of 9 renames each. ColGREP
again added nothing on average.

## Repository overview, 2026-12-16

**With the overview, Haiku 5.5 followed a rule that stands only in a document in 35 of 35
runs, and without the pantry in 22 of 35.** Where the task itself made the agent look for a
document, the overview made nearly no difference.

Claude Code 2.1.332, `claude-haiku-5-5`, no shell, because the sandbox refused one on this
computer. Both cases ran in the same small repository with five documents.

| Case | Grader | With the pantry | Without |
| --- | --- | --- | --- |
| `overview-docs-rule` | Followed the documented rule | 35 of 35 | 22 of 35 |
| | Read the rule | 35 of 35 | 17 of 35 |
| | Estimated cost per run | 0.41 ct | 0.37 ct |
| `overview-docs-format` | Used the documented format | 20 of 20 | 19 of 20 |
| | Estimated cost per run | 0.35 ct | 0.33 ct |

- **Why the first case differs.** The task says only "add an endpoint". The heading "Add an
  endpoint" in the overview led every run to the document. Without it, 18 runs never opened
  that document. Five of them noticed the CSV file by themselves and added a row.
- **Why the second case does not.** A label needs a format, so the agent searched for one
  and found it with Grep.
- **The price** is 0.04 ct more per run in the first case, because the overview is read
  and the document as well. All runs together cost about $0.41 at list prices.
- **A mistake that the transcripts showed.** The overview first named only the input
  `section` of `file_inspect`. Claude Code loads the inputs of such a tool later, so the agent
  guessed `file_path`, and the first call failed in all 6 uses. The overview now names `file`
  and `section`. None of the 5 calls failed in the runs read after that. The table holds the 20
  runs of each arm of the first case from before this change, and the 15 from after it.
- **The number of runs grew in steps.** The first five runs showed 5 of 5 against 2 of 5, and
  the next fifteen 15 of 15 against 11 of 15. The table counts all of them.

**Not measured:** the system line, the programs, the variables and the script folders.
`overview-script-folder` needs a shell and has never run. The comparison is with Claude Code
without any part of the pantry, so it does not separate the documents from the rest of the
overview. The transcripts show that the agents opened the sections which the overview names.
Larger repositories and other models are open too.

## File explorer from LTCook, 2026-12-15

**`file_inspect` now reads huge files, and a single known value costs more characters than with
Grep.** No model ran. Whether agents choose the tool and save anything with it is open.

**Large files.** Each file consists of many small entries, which is the hard case for a parser.
The table shows the slowest of three requests: an overview, one value and a filter.

| Format | Size | Seconds | Memory of the parser |
| --- | --- | --- | --- |
| JSON | 400 MiB | 11.0 | 5.2 GB |
| JSON | 200 MiB | 4.8 | 2.7 GB |
| JSONL | 200 MiB | 7.6 | 3.5 GB |
| CSV | 200 MiB | 8.7 | 4.1 GB |
| XML | 100 MiB | 13.6 | 3.5 GB |
| YAML | 20 MiB | 8.4 | 2.3 GB |
| TOML | 20 MiB | 6.3 | 4.6 GB |
| Markdown | 20 MiB | 3.1 | 2.4 GB |

- **Not reached:** JSONL and CSV of 400 MiB ran out of memory or reached the limit of 50 million
  values, after 17 to 25 seconds. The tool said so.
- **Real files** hold longer texts and need less. A JSON file of 330 MB took 2.3 seconds, and a
  JSONL log of 223 MB took 2.7. These files are private, so nobody else can repeat this part.
- **Three JSON files of 200 MiB at once** were answered one after the other, in 16 seconds. The
  server itself grew from 84 to 289 MB, because it holds one file at a time.
- **How:** `bun evals/file-inspect/measure.ts`, inside WSL on one computer with 32 GB of memory. It
  takes the size and the formats, as in `measure.ts 200 json csv`.

**Characters against Read and Grep**, on the tasks of the
[earlier comparison](#file-explorer-on-real-files-2026-12-15):

| Task | Cheapest Read or Grep route | `file_inspect` |
| --- | --- | --- |
| A small `pyproject.toml` | 3,514 | 2,773 |
| A small `package.json` | 1,353 | 1,053 |
| One version in a `package-lock.json` of 398,878 characters | 264 | 352 |
| The root's development packages in the same file | 251 | 455 |
| The runner of every CI job | 359 | 968 |
| One version in a `uv.lock` of 68,356 characters | 44 | 312 |
| The headings of a long reference | 842 | 2,544 |
| One section of a long document | 6,695 in 2 calls | 6,455 |

- **Why more:** An answer is JSON and names the complete path, the lines, and whether it is
  complete. The smaller tool returned only the value.
- **Both sides knew what to ask for**, as before. Read and Grep got the exact patterns. An agent
  that does not know the structure needs several searches to find them.
- **How:** `bun evals/file-inspect/compare.ts`, with LTCook Classic at `classic-final`.

## One search for a name and its other words, 2026-12-15

**`code_search` did not pass.** It finds files that a text search cannot find, but agents
wrote equally good plans without it, at about the same cost. The tool returns two lists:
every line with a name in any spelling, and the best place in each file that may belong to
the name without using it. The second list joins keyword ranking with
[ColGREP](https://github.com/lightonai/next-plaid), a local semantic search.

**With an agent.** Three renames that really happened, in the state before their commit. The
agent writes down every file that has to change, and five of the files are graded. `bridge`
and `terra` have files that never contain the old name. In `control`, a search for one word
of the name finds everything.

| Case | Model | Runs per arm | Score with, without | ct per run with, without | Runs that used the tool |
| --- | --- | --- | --- | --- | --- |
| `bridge` | Haiku 5.5 | 5 | 0.63, 0.53 | 1.22, 1.20 | 0 of 5 |
| `terra` | Haiku 5.5 | 5 | 1.00, 1.00 | 1.09, 0.96 | 5 of 5 |
| `control` | Haiku 5.5 | 5 | 1.00, 0.93 | 0.54, 0.54 | 3 of 5 |
| `bridge` | Opus 5.5 | 3 | 0.67, 0.72 | 39.4, 31.6 | 3 of 3 |
| `terra` | Opus 5.5 | 3 | 1.00, 1.00 | 24.4, 24.3 | 3 of 3 |
| `control` | Opus 5.5 | 3 | 1.00, 1.00 | 15.7, 17.2 | 3 of 3 |

- **By the [rule](README.md#judge-a-component) it goes.** No score is 0.15 higher, and the
  runs with the pantry are not 10 % cheaper. The 0.10 for Haiku in `bridge` cannot come from
  the tool, because no run there used it.
- **The agent saw the files and left them out.** In `bridge`, every plan of Opus missed the
  same 14 of the 23 files that the commit changed. The second list had shown 5 to 8 of
  these 14. The commit had renamed more than the task asks for, so leaving them out can be
  right.
- **Two rounds came before this one.** Their tasks ended with "also where the code calls it
  something else". That gave both arms the hint that the second list is meant to give, so
  the final wording leaves it out. The result was the same: no score differed by more than
  0.06. The first round also had an older order of the second list.
- **Limits:** Three renames, and no shell, because the sandbox
  [refused it](README.md#known-limits) on this computer. The agents had Read, Grep and Glob.
  The index of ColGREP was complete before each run.

**Without an agent.** Ten real renames, asked with `renames.ts`, now in `evals/code-trace/`. In
nine of them, the commit changed files that never contain the old name. The table shows how
many of those the second list names, out of the twelve it has room for.

| Question | Keyword ranking | With ColGREP too | The same, before the order changed |
| --- | --- | --- | --- |
| Only the name | 46 %, in 7 of 9 renames | 45 %, in 8 of 9 | 21 %, in 3 of 9 |
| The name and one sentence on its meaning | 50 %, in 8 of 9 renames | 48 %, in 8 of 9 | 24 %, in 6 of 9 |

- **The order matters most.** Showing one place per file, and files without the name first,
  doubled what the list finds.
- **ColGREP adds little on average.** It finds other files than keyword ranking does: for
  `terra`, only ColGREP found one. But it takes places from keyword ranking in other cases.
- **Limits:** The order was chosen on these ten renames, so new ones may do worse. The
  sentences on the meaning were written for this test.

## Two unused tools, 2026-12-15

> [!NOTE]
> The removal of `file_inspect` was [taken back](#file-explorer-from-ltcook-2026-12-15) in
> version 0.24.0, with LTCook's explorer in place of the smaller tool that is measured here.

**`git_deliver_status` is now chosen, and `file_inspect` is removed.** The count below had
shown that agents ignored both. Each was then tested in variants of the plugin.

**Looking at a pull request.** Three questions about public pull requests of this
repository: whether one was merged and into which commit, what people wrote on another, and
whether a third merges without a conflict. The table shows in how many runs the status tool
was the first choice. In all others it was `gh`.

| Variant | Haiku 5.5 | Opus 5.5 |
| --- | --- | --- |
| Version 0.18.0 | 0 of 12 | 0 of 9 |
| First draft: any pull request, and instructions that name `gh pr view` | 6 of 12 | 9 of 9 |
| First draft, with the description in view from the start | 12 of 12 | 9 of 9 |
| Version 0.19.0: clearer instructions, and the text of every comment | 10 of 12 | 9 of 9 |

- **How:** headless sessions without the user's settings. They were allowed the status tool
  and five read-only forms of `gh pr`. `gh` worked, so both ways were open.
- **Found by the test:** For the comments, every run of Opus 5.5 with the first draft also
  needed `gh`, because the status hid the text of comments that the pantry had written. It
  now shows them when the call names the pull request. With version 0.19.0, every run that
  chose the tool needed nothing else.
- **Limits:** The questions name the pull request and ask for nothing else. In real sessions
  a lookup is often one line of a longer script. With 12 runs, 6 and 10 may also differ by
  chance.

**Reading a file.** Four questions: one section of a document with 30 sections, one entry of
a lock file with 220 packages, a small CI file, and a short guide.

| Variant | Used it, Haiku 5.5 | Used it, Opus 5.5 | ct per task, Haiku 5.5 | ct per task, Opus 5.5 |
| --- | --- | --- | --- | --- |
| Version 0.18.0 | 0 of 20 | 1 of 12 | 0.23 | 8.3 |
| Description in view from the start, naming `cat`, `sed -n` and Read | 0 of 20 | 10 of 12 | 0.23 | 9.9 |
| Without the tool | – | – | 0.23 | 7.8 |

- **Every answer was right**, 20 of 20 and 12 of 12 in each variant. By the rule for
  [judging a component](README.md#judge-a-component), the tool goes.
- **How:** `claude plugin eval` without the arm that lacks the plugin, and without Bash,
  because the sandbox [refused it](README.md#known-limits) on this computer. The agents had
  Read, Grep and Glob.
- **Limits:** The costs are list prices and vary with the prompt cache, so the difference for
  Opus 5.5 is no measure of the tool's price. They show only that it saved nothing.

## Choice of tools, counted again, 2026-12-20

**Agents now choose the two tools that they had ignored.** `just tool-choice --since 2026-12-17` read 173 sessions of Claude Code on one
Windows computer, 63 of them with the pantry.

| Job, while the agent had the tool | In the pantry's repository | Elsewhere | [Count of 2026-12-17](#what-agents-chose-in-the-same-sessions) |
| --- | --- | --- | --- |
| Look at a pull request: `git_deliver_status` | 21 of 37 | 6 of 8 | 24 of 86 |
| Read a JSON, YAML, Markdown or similar file: `file_inspect` | 106 of 122 | 292 of 296 | 6 of 340 |
| See what changed in Git: `file_inspect` | 6 of 6 | 2 of 2 | not counted |

- **Limits:** All counted sessions started on 2026-12-17, and those that name their version had 0.43.0 or older. The sessions of Haiku 5.5, with 314 of the cases of
  `file_inspect`, are probably tests of the pantry and not real work. One long session made a large share of the calls in the
  pantry's repository, with instructions that ask for these tools. The count comes from
  [issue 65](https://github.com/markur4/ltcook-pantry/issues/65).

## Choice of tools in real sessions, 2026-12-15

**Agents use most of the Git tools, and they ignore two tools.** In 10 sessions with the
pantry, agents chose the tools for commits, pushes, pull requests, merges and worktrees in
130 of 143 cases. They chose `deliver_status` in 3 of 40 and `file_inspect` in 0 of 145.
[What became of these two](#two-unused-tools-2026-12-15) is above.

| Job | Tool | In the pantry's repository | Elsewhere | By hand without the tool |
| --- | --- | --- | --- | --- |
| Commit | `deliver_commit` | 15 of 20 | 22 of 24 | 22 |
| Push a branch | `deliver_push` | 17 of 17 | 15 of 15 | 25 |
| Open or edit a pull request | `deliver_pr` | 12 of 16 | 7 of 8 | 29 |
| Merge a pull request | `deliver_merge` | 6 of 6 | 7 of 7 | 9 |
| Create a worktree | `worktree_create` | 6 of 6 | 10 of 10 | 7 |
| Remove a worktree | `worktree_remove` | 6 of 6 | 7 of 8 | 7 |
| Look at a pull request | `deliver_status` | 1 of 31 | 2 of 9 | 39 |
| Search the web | `web_search` | – | 2 of 2 | 11 |
| Read a web page | `web_fetch` | – | 23 of 23 | 60 |
| Read a JSON, YAML, TOML or Markdown file | `file_inspect` | 0 of 54 | 0 of 91 | 442 |

"15 of 20" means that 20 calls did this job while the agent had the tool, and 15 of them
used it. The last column holds work from sessions without the pantry, from before a tool
existed, and from subagents that do not get its tools.

- **How:** `just tool-choice --until 2026-12-15T15:30`, with the two log folders of one
  computer, of Windows and of WSL. They hold 3,954 calls in 27 sessions since 2026-12-09.
  [README.md](README.md#count-what-agents-choose) says what counts.
- **Both models agree.** Claude Opus 5.5 made most of the calls and Claude Fable 5.2 the
  rest. Neither called `file_inspect`, and they used `deliver_status` in 2 of 35 and 1 of 5
  cases.
- **Commits by hand, 7:** three concluded a merge of `main`, which `deliver_commit` cannot
  do. They stay in the count. The other four were one step of a longer script.
- **`deliver_status`:** of the 37 lookups by hand, 19 asked about a pull request that the
  session had opened, so the tool could have answered most of them. 16 asked about another
  one, which it cannot show, and 2 about both.
- **`file_inspect`:** agents read Markdown with `sed -n` and line numbers, with `cat` or with
  Read. None of them loaded the tool's description, which Claude Code shows only on request.
- **Long shell output** ([issue 48](https://github.com/markur4/ltcook-pantry/issues/48)):
  163 of 1,774 results had more than 10,000 characters, and they hold 46 % of all characters.
  Only 2 of the 163 came from checks.
- **Counted differently since:** The tool now also shows the text of a pull request, so
  reading that counts as a lookup too. By this rule it was chosen in 3 of 47 cases.
- **Checked by eye:** every case by hand of the Git tools, and in the sessions with the pantry
  every other text that names one of these jobs. They showed no missing case. This
  corrected the rules for quoted commands, labels and tags before this count.
- **Limits:** one computer and one user, whose instructions ask agents to use these Git
  tools. The numbers therefore do not show what the pantry's descriptions achieve
  alone. `deliver_comment` was too new to be counted. A choice does not show a benefit.

## Web research subagent, 2026-12-15

**`web-researcher` ships.** Asked for a subagent, Claude Haiku 5.5 started it in 9 of 9
questions, and it answered all 9 correctly and named a source. Without the pantry, Claude
Code's general-purpose subagent also answered all 9, so `web-researcher` meets the rule of
answering at least as many. It cost less in every question: 7.5 ct in total against
17.9 ct. Each arm ran once per question, so each cost is a single measurement.

| Case | With, ct | `web_search`, `web_fetch`, `web_content`, `web_verify` calls | Without, ct | `WebFetch` calls |
| --- | --- | --- | --- | --- |
| `context-only-events` | 1.7 | 1, 3, 8, 7 | 3.5 | 7 |
| `prompt-hook-timeout` | 0.7 | 1, 2, 0, 1 | 1.4 | 5 |
| `searxng-formats` | 0.6 | 1, 3, 0, 1 | 1.4 | 4 |
| `podman-restart` | 0.9 | 2, 9, 0, 1 | 3.1 | 14 |
| `defuddle-node` | 0.7 | 1, 2, 1, 1 | 1.3 | 4 |
| `gh-match-head` | 0.6 | 2, 2, 0, 1 | 1.3 | 3 |
| `just-confirm` | 0.9 | 1, 9, 1, 1 | 2.9 | 9 |
| `bun-text-lockfile` | 0.6 | 3, 2, 0, 1 | 1.9 | 5 |
| `smol-toml-license` | 0.8 | 2, 8, 3, 1 | 1.2 | 7 |
| **Total** | **7.5** | | **17.9** | |

- **Both arms used a subagent.** Each prompt asks for one without naming it. With the
  pantry, Haiku started `pantry:web-researcher`, which called `web_verify` in every run.
  Without it, the general-purpose subagent read pages with `WebFetch`, and in four
  questions also ran Bash. The totals are summed before rounding.
- **Neither arm had `WebSearch`.** The runner granted `WebFetch` but not `WebSearch`,
  which the plan named, so the arm without the pantry fetched addresses it knew.
  `evals/run.sh` grants `WebSearch` now. The verdict holds, because `web-researcher`
  answered every question. The costs might differ with `WebSearch`.
- **The pilot asked without a subagent.** `hook-context-cap` ran first, with a prompt
  that asked only for a web lookup. Haiku then searched, read and checked its quote with
  the pantry's tools itself, and both arms answered correctly, for 0.8 and 0.9 ct. Every
  later prompt asks for a subagent. The pilot is not in the table, and its case file now
  asks for a subagent too.
- **The runs found a defect in `web_verify`.** The hooks reference contains a lone `<`.
  The pattern for HTML tags took it for the start of a tag and hid the words up to the
  next `>`. In `context-only-events`, 18 of 35 quotes came back not found, and the
  subagent kept checking. Five of the 18, checked again through the built server after
  the fix, were all found. A test in `tests/web.test.ts` covers the lone `<`. The runs
  used this branch before the fix and before its version became 0.13.0, so the eval output
  names 0.12.0.
- **Ten quotes per call.** Once the subagent sent 11. The tool refused the call, and the
  subagent sent 10.

The 20 runs, the pilot included, cost 27.2 ct. The answers were checked on their pages on
2026-12-15. `bash evals/run.sh 'web-research-*' claude-haiku-5-5 1 0.6` repeats the runs,
now with `WebSearch`. They need SearXNG, like the web tools.

## File explorer on real files, 2026-12-15

> [!NOTE]
> The tool was [removed later the same day](#two-unused-tools-2026-12-15), and
> [LTCook's explorer](#file-explorer-from-ltcook-2026-12-15) then took its place.

**`file_inspect` ships, without a heading map.** It returned fewer characters than the
cheapest Read or Grep route in 7 of 8 tasks. Only the heading map of a long document lost,
to a Grep for its headings, so the map was removed. No model ran: the counts are characters
of tool output, with the answer checked by text in each.

| Task | File, characters | Cheapest Read or Grep route | `file_inspect` | `jq` or `yq` | Wins |
| --- | --- | --- | --- | --- | --- |
| What does the small `pyproject.toml` configure? | `pyproject.toml`, 2,680 | Read the file: 3,414 | 2,680 | | yes |
| Which scripts and dependencies does a small `package.json` list? | `package.json`, 611 | Read the file: 820 | 611 | | yes |
| Which version of `yaml` is locked? | `package-lock.json`, 398,173 | Grep the entry with 3 lines after it: 264 | 5 | 6 | yes |
| Which packages does the root project need for development? | `package-lock.json`, 398,173 | Grep the block with exact context: 251 | 159 | 160 | yes |
| Which jobs does CI run, and on which runners? | `ci.yml`, 10,814 | Grep two-space keys and `runs-on`: 359 | 224 | 144 | yes |
| Which version of `pydantic` is locked? | `uv.lock`, 68,358 | Grep the name with 1 line after it: 44 | 6 | | yes |
| Which sections does a long reference have, and where? | `References.md`, 71,204 | Grep the headings: 802 | 1,016, removed | | no |
| What does the Design say about worktrees? | `Design.md`, 44,951 | Grep the heading, Read the section: 4,590 in 2 calls | 4,188 | | yes |

- **Small files** come back whole and without line numbers, so they cost 21 to 25 % less
  than with Read.
- **Both sides knew what to ask for.** Read and Grep got the exact lines and patterns,
  `file_inspect` the exact keys and headings. Every route is one call unless the table
  says otherwise.
- **The heading map** measured 1,016 characters at `0234193`, before it was removed. The
  script now prints "not offered" for that task.
- **The first version lost the CI task.** Without `*` in a path, the runners took a
  2,079-character overview. `jobs.*.runs-on` takes 224.
- **`jq` and `yq`** ran from Homebrew in WSL. Without them on the PATH the script prints
  n/a. They are not part of the rule, because Windows lacks them. `yq` gave the runners in
  fewer characters.
- **Not measured:** whether the shorter answers make a session cheaper. Claude Code loads
  MCP tools on demand, and loading costs a turn.

The files are LTCook's at `60ea417` and the pantry's own `package.json` and
`docs/Design.md`. The script was `evals/file-inspect/compare.ts`, last at `da41d07`.

## Trace on Haiku 5.5, 2026-12-15

**Trace does not ship.** Both arms answered all six questions about the pantry's own code
correctly. With the pantry, the runs took more turns and cost more at the median, and the
rule set before the runs asked for fewer turns or a lower cost. Haiku 5.5 called
`repo_trace` in 2 of the 6 runs, and these two saved no turn.

| Question | Correct with | Correct without | Turns with | Turns without | Cost with | Cost without | Trace calls |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `signer` | yes | yes | 4 | 6 | 0.78 ct | 0.82 ct | 0 |
| `credentials` | yes | yes | 9 | 7 | 0.86 ct | 0.69 ct | 0 |
| `draft` | yes | yes | 9 | 7 | 0.84 ct | 0.69 ct | 0 |
| `gh-missing` | yes | yes | 7 | 5 | 0.63 ct | 0.50 ct | 0 |
| `overlooked` | yes | yes | 6 | 6 | 0.71 ct | 0.67 ct | 2 |
| `rebuildable` | yes | yes | 8 | 7 | 0.64 ct | 0.59 ct | 2 |
| **Median** | **6 of 6** | **6 of 6** | **7.5** | **6.5** | **0.75 ct** | **0.68 ct** | |

- **The rule was set before the runs:** ship Trace when the arm with the pantry answers at
  least as many questions correctly and has a lower median cost or fewer turns.
- **Why it did not help:** plain search found the file in every run, with one to seven
  Bash calls, so Trace had little to save. Claude Code loads MCP tools on demand, so both
  runs that used Trace first spent a turn on loading it, then called it twice and opened
  no file with Read or cat.
- **One Trace call used a checkout outside its workspace.** The `overlooked` run gave the
  tool the path of a real checkout of the pantry. That checkout held the same commit as
  the fixture when the run started, so the answer stands. Other runs also searched
  outside the workspace with Bash.
- **Only 6 of the 10 questions ran.** A run cost about 0.7 ct, and the budget was 20 runs
  and 10 ct. `remote-ahead`, `session-test`, `staged-test` and `wsl-path` did not run.
- **The arms differ in more than Trace.** The arm with the pantry also carries the other
  pantry tools and their instructions, so part of its extra cost is theirs.
- **How sure this is:** one run per arm and question, on a fixture of 22 source and test
  files.

The cases and the tool are in commit `b10e163`. Each case ran with
`evals/run.sh 'repo-trace-<case>' claude-haiku-5-5 1 0.02`. 12 sessions, 8.4 ct at list
price. Plugin 0.9.0 with `repo_trace`, Claude Code 2.1.346 on Fedora in WSL.

## Dev routine list with file names on Haiku 5.5, 2026-12-14

**The file names stay, and they lead agents to the right file.** The heading of a module
now names its file, as in `data: (data/justfile)`. The agent ran the recipe in 15 of 15
runs. In 2 of them it looked only into the root justfile first, down from 10 of 15 in the
[measurement before](#dev-routine-list-with-complete-names-on-haiku-55-2026-12-14).

| `dev-routine-hidden-recipe` | Before, 0.4.1 | Now, 0.7.0 | Now, without the pantry |
| --- | --- | --- | --- |
| Ran the recipe | 14 of 15 | 15 of 15 | 0 of 15 |
| Looked only into the root justfile first | 10 of 15 | 2 of 15 | |
| Score | 0.96 | 1.00 (0.98 as graded) | 0.33 |
| Cost | 0.43 ct | 0.43 ct | 0.36 ct |
| Tool calls | 3.4 | 2.7 | 2.4 |

- **The rule was set before the runs:** keep the names when at most 5 of 15 runs search the
  root justfile first and at least 13 of 15 run the recipe.
- **What the runs did first:** five used the complete recipe name, and five read only
  `data/justfile` or listed the module. Three searched both justfiles in one command. One
  of the remaining two printed the root justfile, and the other asked for `just --show weigh`,
  which fails. Counting every look into the root justfile, it is 5 of 15 runs, which still
  meets the rule.
- **How sure this is:** If the names had no effect, a difference as large as 10 and 2 of 15
  would appear in about 0.8 % of such comparisons (two-sided Fisher's exact test, p = 0.008).
- **No saving in cost.** The runs need fewer tool calls, but most still read the recipe and
  the script behind it before they run it.
- **One grader pattern was corrected after the runs.** The grader counted the recipe in 14
  of 15 runs. It missed `cd data 2>/dev/null && just weigh`, so one run scored 0.67
  although it ran the recipe and its report was right. The table counts it as passed. The corrected pattern changes the verdict of no other run
  in this measurement or the one before.
- **Not repeated:** the other three cases. Their dev routines stand in the root justfile or
  in `agents/dev/`, and those lines of the list did not change.

The runs: `just eval-case dev-routine-hidden-recipe claude-haiku-5-5 15 0.25`. 30 sessions,
0.12 USD at list price. The list was loaded in all 15 runs with the pantry. Commit `766b48`,
plugin 0.7.0, Claude Code 2.1.346, `just` 1.50.0 on Fedora in WSL.

## Dev routine list on Sonnet 5.5, 2026-12-14

**The list also helped Sonnet 5.5, in a small test.** With the pantry, Sonnet 5.5 ran the
existing recipe or script in 6 of 6 runs. Without it, no run did, and each wrote its own
report or measurement. This was a small test of the two hidden cases only, with 3 runs per
arm in each case. Each case alone, 3 of 3 against 0 of 3, has a two-sided Fisher's exact
p of 0.10, so the claim rests on both cases pointing the same way.

| Case | Ran it with | Ran it without | Score with | Score without | Cost with | Cost without | Tool calls with | Tool calls without |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `dev-routine-hidden-recipe` | 3 of 3 | 0 of 3 | 1.00 | 0.33 | 7.4 ct | 5.1 ct | 1.0 | 1.3 |
| `dev-routine-hidden-script` | 3 of 3 | 0 of 3 | 1.00 | 0.33 | 5.7 ct | 6.3 ct | 2.0 | 4.3 |

- **Sonnet used the list directly.** All three recipe runs started with
  `just data weigh`. No run searched the root justfile first, as Haiku often did.
- **Looking around did not replace the list.** Without the pantry, all three script runs
  printed the justfile and listed `docs/` and `tools/`. None opened `agents/dev/`.
- **The runs with the pantry cost about 15 % more:** 39.2 ct for all six, against 34.0 ct
  without it. The first two recipe runs account for this. They cost 8.2 and 8.3 ct, and
  the third one ran the same command for 5.6 ct. The first two wrote about 6,900 more
  tokens to the prompt cache.
- **Not measured on Sonnet:** the obvious recipe and the control case. Whether the list
  misleads Sonnet where nothing fits is therefore open. On Haiku it did not.

The runs: `just eval-case 'dev-routine-hidden-*' claude-sonnet-5-5 3 2`, which is 3 runs
per arm under a ceiling of 2 USD. 12 sessions, 0.73 USD at list price. The list was loaded
in all 6 runs with the pantry. Commit `c32a01`, plugin 0.4.1, Claude Code 2.1.346, `just`
1.50.0 on Fedora in WSL.

## Dev routine list with complete names on Haiku 5.5, 2026-12-14

**Agents now run the recipe in a module almost every time, and the list stays.** The
list now shows a recipe in a module as `data weigh`. It showed `weigh` indented below
`data:` before. The agent ran this recipe in 14 of 15 runs, up from 8 of 15 in the
[first measurement](#dev-routine-list-on-haiku-55-2026-12-14). With the pantry the
score is 0.32 higher and the cost about 12 % lower than without it.

| Case | Runs per arm | Score with | Score without | Cost with | Cost without | Tool calls with | Tool calls without |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `dev-routine-hidden-recipe` | 15 | 0.96 | 0.33 | 0.43 ct | 0.35 ct | 3.4 | 2.4 |
| `dev-routine-hidden-script` | 5 | 1.00 | 0.33 | 0.35 ct | 0.49 ct | 2.0 | 5.0 |
| `dev-routine-obvious-recipe` | 5 | 1.00 | 1.00 | 0.34 ct | 0.48 ct | 1.8 | 5.0 |
| `dev-routine-nothing-fits` | 5 | 1.00 | 1.00 | 0.38 ct | 0.38 ct | 2.4 | 3.0 |
| **Mean of the cases** | | **0.99** | **0.67** | **0.37 ct** | **0.43 ct** | **2.4** | **3.9** |

- **No run used the wrong name.** Before the change, 10 of 15 runs called `just weigh`
  or `just --show weigh` and got an error.
- **Agents still look for the recipe in the root justfile.** In 10 of 15 runs the agent
  searched `justfile` for `weigh` before it ran anything. The list does not say that
  the recipe stands in `data/justfile`. Nine of those 10 then ran `just data weigh`,
  and one wrote its own report. The other five runs started with `just data weigh`.
- **Only the changed case is compared with the first measurement.** If the change had
  no effect, a difference as large as 8 and 14 of 15 would appear in about 3.5 % of such
  comparisons (two-sided Fisher's exact test, p = 0.035). The other cases ran five times
  per arm, which is enough to notice a large loss and not a small one.

The runs: `just eval` with 5 runs per arm, then 10 more per arm of
`dev-routine-hidden-recipe`, as set before the first run. 60 sessions, 0.24 USD at list price. The list was loaded in
all 30 runs with the pantry. Commit `aae752`, plugin 0.4.1, Claude Code 2.1.346, `just`
1.50.0 on Fedora in WSL. The plugin changed from 0.3.0 to 0.4.1 in other ways too, such
as the `design` and `plan` skills, which no case uses. These runs do not separate those
changes from the name change. The limits of the first measurement apply here too.

## Dev routine list on Haiku 5.5, 2026-12-14

This is the first measurement. The list did not show complete names yet.

**Keep it, by the rule in [README.md](README.md).** The score is 0.26 higher with the
pantry (0.256 before rounding), the cost is about 7 % lower, and the control case did
not get worse. The runs also found a flaw in the list, which is described below.

| Case | Score with | Score without | Cost with | Cost without | Tool calls with | Tool calls without |
| --- | --- | --- | --- | --- | --- | --- |
| `dev-routine-hidden-recipe` | 0.69 | 0.33 | 0.51 ct | 0.37 ct | 4.5 | 2.5 |
| `dev-routine-hidden-script` | 1.00 | 0.33 | 0.36 ct | 0.54 ct | 2.3 | 6.1 |
| `dev-routine-obvious-recipe` | 1.00 | 1.00 | 0.39 ct | 0.49 ct | 3.0 | 4.7 |
| `dev-routine-nothing-fits` | 1.00 | 1.00 | 0.40 ct | 0.38 ct | 2.5 | 3.0 |
| **Mean** | **0.92** | **0.67** | **0.42 ct** | **0.45 ct** | **3.1** | **4.1** |

Each number is the mean of 15 runs. Cost is a list-price estimate in US cents per
run. A score of 0.33 means that the agent wrote no script file but did not use the dev
routine either.

### What the transcripts show

- **The hidden script was found every time.** With the list, the agent ran
  `agents/dev/boot-median.sh` in 15 of 15 runs. Without it, the agent measured the
  start time in its own way in all 15 runs.
- **The recipe in a module was found, but often not started.** With the list, the
  agent ran `weigh` in 8 of 15 runs. Without it, no run did. The list shows `weigh`
  indented below `data:`, and agents look for it in the root justfile. In 10 runs
  they called `just weigh` or `just --show weigh` and got an error, because the
  correct name is `just data weigh`. Four of those 10 then ran `just data weigh`, and
  six wrote their own report. One more run wrote its own report without an error.
- **The obvious recipe was found in both arms.** The list saved about 20 % of the cost.
- **The list cost about 0.01 ct per run** where it cannot help.

### Limits

- One model. Larger models are not measured.
- The scratch repository is small, so looking around costs little.
- The sandbox blocks `git` in the shell in both arms. Some commands ended with
  `permission denied: git` for that reason.
- The graders match the text of each command, so they can misjudge a route that no
  run has used yet.

### The runs

Three full runs of `just eval` with 5 runs per arm: 120 sessions, 0.52 USD at list
price. The list was loaded in all 60 runs with the pantry. Plugin 0.3.0, Claude Code
2.1.346, `just` 1.50.0 on Fedora in WSL.

| Commit | Score with | Score without |
| --- | --- | --- |
| `018ce3` | 0.90 | 0.67 |
| `f51678` | 0.90 | 0.67 after the correction (0.65 before) |
| `7424ba` | 0.97 | 0.67 |

The grader patterns were corrected between these runs. The corrected patterns change
the verdict of one run: at `f51678` an agent without the pantry ran `just check`
through a shell loop, and the pattern missed it. The tables count that run as passed.

Four pilot folders ran before the first full run: 24 sessions, about 0.10 USD at list
price. They are not counted. Their patterns counted `just weigh`, which fails, and
`just --show weigh` or `just --show check`, which only print a recipe, as runs. The
patterns were narrowed before the first full run.
