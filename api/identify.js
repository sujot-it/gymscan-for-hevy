import { AppError, endpoint, readJson } from '../lib/http.js';
import { identify } from '../lib/identify.js';
import { parseLink, readLink } from '../lib/link.js';
import { readSession } from '../lib/session.js';

export default endpoint('POST', async (req) => {
  // Only connected users can spend AI credit. No Hevy data goes to the AI provider.
  if (!readSession(req)) throw new AppError(401, 'login_required');
  const { image, link, language } = await readJson(req);
  const url = link ? parseLink(link) : null;
  if (!image && !url) throw new AppError(400, link ? 'qr_no_link' : 'bad_photo');
  return identify({ image, page: url && (await readLink(url)), language });
});
