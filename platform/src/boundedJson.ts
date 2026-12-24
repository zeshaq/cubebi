// Limit the decoded response before JSON.parse, even without a Content-Length.
export async function boundedJson(response: Response, maxBytes: number): Promise<unknown> {
  if (!response.body) throw new Error('Empty response');
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    const value: unknown = chunk.value;
    if (chunk.done) return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
    if (!(value instanceof Uint8Array)) throw new Error('Invalid response chunk');
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new Error('Oversized response');
    }
    parts.push(value);
  }
}
