// The real worker plus a clock that tests can move forward: POST /__clock?ms=60000
import worker from '../worker.js';
export { Session } from '../worker.js';
let offset = 0;
const real = Date.now;
Date.now = () => real() + offset;
export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname !== '/__clock') return worker.fetch(request, env, ctx);
    offset += Number(url.searchParams.get('ms'));
    return new Response('ok');
  },
};
