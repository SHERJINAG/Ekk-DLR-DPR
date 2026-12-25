import { parseDxfString } from '../utils/dxfParser';

interface DxfWorkerRequest {
  id: number;
  text: string;
}

self.onmessage = (event: MessageEvent<DxfWorkerRequest>) => {
  const { id, text } = event.data;
  try {
    const doc = parseDxfString(text);
    self.postMessage({ id, ok: true, doc });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse DXF CAD file.',
    });
  }
};
