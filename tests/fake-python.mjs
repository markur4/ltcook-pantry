// A stand-in for the Python worker. It reads the request as the protocol says, and the operation
// chooses the answer.
import { setTimeout as sleep } from 'node:timers/promises';

/** The line, and the bytes of the answer images behind it. */
const answer = (line, ...images) => {
  process.stdout.write(Buffer.concat([Buffer.from(JSON.stringify(line) + '\n'), ...images]));
};

const chunks = [];
let header;
for await (const chunk of process.stdin) {
  chunks.push(chunk);
  if (header) continue;
  const head = Buffer.concat(chunks);
  const end = head.indexOf('\n');
  if (end < 0) continue;
  header = JSON.parse(head.subarray(0, end).toString());
  // > Like the real worker with a bad header, this one answers and leaves without reading on.
  if (header.operation === 'early') {
    process.stdout.write(JSON.stringify({ result: { early: true } }) + '\n', () => process.exit(0));
    await new Promise(() => {});
  }
}
const input = Buffer.concat(chunks);
const end = input.indexOf('\n');
const request = header;

// > The images follow the line, one after the other.
let start = end + 1;
const received = request.images.map(({ bytes }) => {
  start += bytes;
  return input.subarray(start - bytes, start).toString();
});

const { options } = request;
switch (request.operation) {
  case 'echo':
    answer({
      result: {
        ...{ request, received, rest: input.length - start },
        ...{ argv: process.argv.slice(2), cwd: process.cwd(), env: Object.keys(process.env) },
      },
    });
    break;
  case 'problem':
    answer({ problem: options.problem, image: options.image });
    break;
  case 'images': {
    // < `skew` makes the listed lengths wrong.
    const bytes = options.images.map(({ text }) => Buffer.from(text));
    const listed = options.images.map(({ mimeType }, index) => ({
      mimeType,
      bytes: bytes[index].length + (options.skew ?? 0),
    }));
    answer({ result: options.result, images: listed }, ...bytes);
    break;
  }
  case 'malformed':
    process.stdout.write('this is no JSON\n');
    break;
  case 'neither':
    answer({ images: [] });
    break;
  case 'sleep': {
    const startedAt = Date.now();
    await sleep(options.milliseconds);
    answer({ result: { startedAt, endedAt: Date.now() } });
    break;
  }
  // < Any other operation ends without an answer.
}
