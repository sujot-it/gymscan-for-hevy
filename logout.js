import { endpoint } from '../lib/http.js';
import { clearSession } from '../lib/session.js';

export default endpoint('POST', (req, res) => {
  clearSession(req, res);
  return { ok: true };
});
