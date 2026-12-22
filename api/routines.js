import { hevyClient } from '../lib/hevy.js';
import { endpoint } from '../lib/http.js';
import { listRoutines } from '../lib/routines.js';

export default endpoint('GET', async (req, res) => ({ routines: await listRoutines(await hevyClient(req, res)) }));
