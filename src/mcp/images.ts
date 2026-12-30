/** The entry point of the `pantry-images` server: the image tools. */
import path from 'node:path';
import { createImageCompareSetTool } from '../images/compare.js';
import { createImageCompositeTool } from '../images/composite.js';
import { createImageCropSetTool } from '../images/crops.js';
import { createImageTransferDetailTool } from '../images/detail.js';
import { createImageDiffTool } from '../images/diff.js';
import { createImageDiffSetTool } from '../images/diff-set.js';
import { createPythonEnvironment, dataFolder, findUv } from '../images/environment.js';
import { createImageInventoryTool } from '../images/inventory.js';
import { createImageLocateCropTool } from '../images/locate.js';
import { createImageMaskTool } from '../images/mask.js';
import { createImageMontageTool } from '../images/montage.js';
import { createImageReplaceSetTool } from '../images/replace-set.js';
import { createImageSimilarityTool } from '../images/similarity.js';
import { createImageWarpTool } from '../images/warp.js';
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
  // > One worker, so that its limit of two image calls at once holds across all tools.
  const worker = createImageWorker({ environment });
  return [
    createImageDiffTool({ worker }),
    createImageDiffSetTool({ worker }),
    createImageMontageTool({ worker, pages: path.join(data, 'pages') }),
    createImageCompositeTool({ worker }),
    createImageWarpTool({ worker }),
    createImageTransferDetailTool({ worker }),
    createImageInventoryTool({ worker }),
    createImageCropSetTool({ worker }),
    createImageReplaceSetTool(),
    createImageCompareSetTool({ worker }),
    createImageSimilarityTool({ worker }),
    createImageLocateCropTool({ worker }),
    createImageMaskTool({ worker }),
  ];
}
