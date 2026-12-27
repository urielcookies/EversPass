import type { APIRoute } from 'astro';

/** Starts the worker it's asked for, and hands over the line to the page. Nothing else happens in here. */
const ROOM = `<!doctype html><title>EversPass</title><script>
addEventListener('message', ({ data, origin, ports }) => {
  if (origin === location.origin && ports.length === 1) {
    new Worker(data, { type: 'module' }).postMessage(null, [ports[0]]);
  }
});
parent.postMessage({ isRoomReady: true, isIsolated: self.crossOriginIsolated === true }, location.origin);
</script>`;

/**
 * Browsers only let isolated pages use several processor cores on the same memory.
 * This header isolates one hidden frame, so the editor and what it loads from other places stay as they are.
 */
export const GET: APIRoute = () =>
  new Response(ROOM, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Document-Isolation-Policy': 'isolate-and-credentialless',
      'X-Robots-Tag': 'noindex',
    },
  });
