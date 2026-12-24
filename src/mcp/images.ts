/** The entry point of the `pantry-images` server: the image tools. */
import path from 'node:path';
import { createImageDiffTool } from '../images/diff.js';
import { createPythonEnvironment, dataFolder, findUv } from '../images/environment.js';
import { createImageMontageTool } from '../images/montage.js';
import { createImageWorker } from '../images/worker.js';
import { imageInstructions } from './instructions.js';
import { serve } from './serve.js';

// > Without uv, the image tools would fail in every session.
const uv = findUv();

await serve({
  name: 'pantry-images',
  tools: uv ? imageTools(uv) : [],
  instructions: imageInstructions,
});

function imageTools(uv: string) {
  const data = dataFolder();
  const environment = createPythonEnvironment({ uv, data });
  // > One worker, so that its limit of two image calls at once holds across both tools.
  const worker = createImageWorker({ environment });
  return [
    createImageDiffTool({ worker }),
    createImageMontageTool({ worker, pages: path.join(data, 'pages') }),
  ];
}
