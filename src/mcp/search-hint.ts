/**
 * The program that answers the PostToolUse hook after a search or a read. The agent waits for it each time, so
 * it has nothing of the rest of the server.
 */
import { printSearchHint } from './hooks.js';

await printSearchHint();
