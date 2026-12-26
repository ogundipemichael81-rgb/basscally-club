/** Downloads a whole file, reporting 0 to 100. Fails if nothing arrives for `stallMs`. */
export async function downloadWithProgress(url: string, onProgress: (percent: number) => void, stallMs = 30_000): Promise<ArrayBuffer> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expectMore = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(), stallMs);
  };
  expectMore();
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`Download failed (${res.status}).`);
    const total = Number(res.headers.get("content-length"));
    if (!res.body) return await res.arrayBuffer();
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      expectMore();
      parts.push(value);
      received += value.length;
      if (total > 0) onProgress(Math.min(100, Math.round((received / total) * 100)));
    }
    const file = new Uint8Array(received);
    let offset = 0;
    for (const part of parts) {
      file.set(part, offset);
      offset += part.length;
    }
    return file.buffer;
  } finally {
    clearTimeout(timer);
  }
}
