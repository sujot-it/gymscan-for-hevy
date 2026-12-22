import { hevyClient } from '../lib/hevy.js';
import { endpoint, readJson } from '../lib/http.js';
import { undoAdd } from '../lib/routines.js';

export default endpoint('POST', async (req, res) => undoAdd(await hevyClient(req, res), await readJson(req)));
