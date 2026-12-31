// Each caller must return on its own terminal event. EOF alone is never a result.
export async function* researchLines(reader: ReadableStreamDefaultReader<Uint8Array>) {
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : lines.pop() || '';
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          JSON.parse(line);
        } catch {
          throw new Error('The analysis response was incomplete. Please retry.');
        }
        yield line;
      }
      if (done) throw new Error('The connection closed before the result arrived. Please retry.');
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
