import { env, pipeline, type FeatureExtractionPipeline } from '@huggingface/transformers';

const MODEL_ID = 'Xenova/paraphrase-multilingual-MiniLM-L12-v2';

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;
let loadFailedReason: string | null = null;

function configureOfflineLocalEnv(baseUrl: string) {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  // Relative path ensures transformers.js v4 treats localPath as local (!isValidUrl(http/https))
  env.localModelPath = '/models/';
  env.useBrowserCache = false;
  env.useWasmCache = false;
  if (env.backends?.onnx?.wasm) {
    env.backends.onnx.wasm.wasmPaths = {
      mjs: `${normalizedBase}ort/ort-wasm-simd-threaded.asyncify.mjs`,
      wasm: `${normalizedBase}ort/ort-wasm-simd-threaded.asyncify.wasm`,
    };
    env.backends.onnx.wasm.numThreads = 1;
    env.backends.onnx.wasm.proxy = false;
  }
}

async function getExtractor(baseUrl: string): Promise<FeatureExtractionPipeline> {
  if (loadFailedReason) {
    throw new Error(loadFailedReason);
  }
  if (!extractorPromise) {
    configureOfflineLocalEnv(baseUrl);
    extractorPromise = pipeline('feature-extraction', MODEL_ID, {
      dtype: 'q8',
      local_files_only: true,
    }).catch((err) => {
      loadFailedReason = err instanceof Error ? err.message : String(err);
      extractorPromise = null;
      throw err;
    });
  }
  return extractorPromise;
}

interface WorkerRequest {
  id: string;
  type: 'init' | 'embed';
  baseUrl: string;
  texts?: string[];
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, type, baseUrl, texts } = event.data;
  try {
    const extractor = await getExtractor(baseUrl);
    if (type === 'init') {
      self.postMessage({ id, ok: true, status: 'ready', modelId: MODEL_ID });
      return;
    }

    const inputTexts = texts ?? [];
    if (inputTexts.length === 0) {
      self.postMessage({ id, ok: true, vectors: [], modelId: MODEL_ID });
      return;
    }

    const output = await extractor(inputTexts, {
      pooling: 'mean',
      normalize: true,
    });

    const vectors = output.tolist() as number[][];
    self.postMessage({ id, ok: true, vectors, modelId: MODEL_ID });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Local embedding worker failed',
    });
  }
};
