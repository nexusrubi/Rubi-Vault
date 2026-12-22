// The real worker plus a clock that tests can move forward: POST /__clock?ms=60000
import worker from '../worker.js';
export { Session } from '../worker.js';
let offset = 0;
const real = Date.now;
Date.now = () => real() + offset;
// Stands in for the release on GitHub: the APK is there, the IPA is not built yet.
const outside = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (!String(url).includes('/releases/download/')) return outside(url, init);
  return String(url).endsWith('.apk') ? new Response('apk bytes', { headers: { 'content-length': '9' } }) : new Response('Not Found', { status: 404 });
};
export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== '/__clock') return worker.fetch(request, env, ctx);
    offset += Number(url.searchParams.get('ms'));
    return new Response('ok');
  },
};
