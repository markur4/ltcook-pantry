/** Words that several tools write in the same way. */

/** "1 file", "2 files", "1,200 files". */
export const plural = (count: number, noun: string) =>
  `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
