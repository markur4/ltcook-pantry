/** What the parser and the tool in front of it must agree on. The tool must not load the parser for it. */
export const MAX_INSPECT_DEPTH = 6;
export const MAX_INSPECT_PAGE = 100;
/** The end of a message about a long text. The tool removes it where Read would find other lines. */
export const READ_LINES = ', or read its lines with Read';
