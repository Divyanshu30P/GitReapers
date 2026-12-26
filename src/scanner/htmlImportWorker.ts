import { parseHtmlToSafeModel } from './htmlParserCore';

interface ParseRequest {
  id: string;
  html: string;
}

self.onmessage = (event: MessageEvent<ParseRequest>) => {
  const { id, html } = event.data;
  try {
    const model = parseHtmlToSafeModel(html);
    self.postMessage({ id, ok: true, model });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to parse imported HTML',
    });
  }
};
