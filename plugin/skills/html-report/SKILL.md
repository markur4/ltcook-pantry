---
name: html-report
description: Use whenever you create, update or hand over an HTML report, dashboard or similar page for a person to read. Shows it in the conversation as an interactive preview and links the file. Not when the user wants only the file.
disable-model-invocation: true
---

# HTML report

The ChatGPT app on a phone opens an HTML file as source code. A person who follows the
conversation there cannot read a report that you only link. So deliver an HTML report twice: as the
standalone file, and as an interactive preview in your final message.

This does not cover the pages of a website or app that you develop.

## Choose what to deliver

| Situation | Deliver |
| --- | --- |
| The user wants only the file, or no preview | The file and its link |
| Your list of skills has `visualize` | The file, its link and [the preview](#build-the-preview) |
| It has no `visualize` | The file, its link and [a summary](#write-a-summary) |
| Also, a part of the report works only with a local server, a local file or another program | The same as in the row that applies above, without that part, and [what needs the desktop](#when-a-part-needs-the-desktop) |

Asking for an HTML report, or naming its path, does not mean "only the file". In every other case, a
message that only links the file is not finished.

## Build the preview

1. Write the standalone report first. It stays the complete version.
2. Read the whole `visualize` skill and follow it for the preview. It says that a request for a
   standalone file is no request for a visualization. This skill adds the preview all the same.
3. Write the preview as a file of its own, from the same data, in a folder that `visualize` allows. It
   shows only a fragment without `<html>`, so never point its content reference to the report.
4. Keep what a person does with the report, such as its filters, sorting, tabs and details. Start in
   the same state and show the same numbers.
5. Put all data and scripts into the fragment. It cannot load local files or reach a local server. When
   it would exceed the size limit of `visualize`, shorten the data and say so.
6. Do not copy the report's styles. `visualize` styles controls and tables itself, and rules from both
   make them wider than the screen.
7. Make it fit a width of 320 pixels without scrolling sideways. In a wide table, keep the two or three
   main columns and put the others on one smaller line below them. A line for each column would make a
   long table endless on a phone.
8. Check that the main control really changes what is shown.

## Write the final message

1. One to three sentences with the main results from the data, such as the totals and what stands out.
   They help where the preview does not load. What the report can do is not a result. Add no table,
   because the preview shows the rows.
2. The content reference of the preview, alone on its line.
3. A Markdown link to the standalone report. `visualize` forbids a link to its fragment, and this is a
   different file.
4. What the preview leaves out, if anything.

## When a part needs the desktop

An open report may need a local server, a local file or another program, for example to load its rows or
to save a change. A person on a phone still has to be able to read it:

1. Read the data yourself and put it into the preview or the summary as it is now. Leave out the controls
   that cannot work in the preview.
2. Give the main results in the message here too, as [described above](#write-the-final-message).
3. Name each feature that works only on the desktop, and what has to run for it.

## Write a summary

Without `visualize`, write the report's content into the message so that a person can use it without the
file: the main results, and the most important rows as a short Markdown table.

Also say that a phone may show the source code of the file. It can be read on the desktop, or in the
phone's browser after "Share" in the file viewer. Never write a content reference, because it would
appear as raw text.

## Keep the report private

Do not publish, upload or host the report to make it readable on a phone. Do that only when the user
asks for it.
