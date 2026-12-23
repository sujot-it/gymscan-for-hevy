import { hevyClient } from '../lib/hevy.js';
import { AppError, endpoint, readJson } from '../lib/http.js';
import { buildExercise, createRoutine } from '../lib/routines.js';

/** Saves a whole gym tour as one new routine. */
export default endpoint('POST', async (req, res) => {
  const { title, exercises } = await readJson(req);
  const name = String(title ?? '').trim().slice(0, 60);
  if (!name || !Array.isArray(exercises) || exercises.length < 1 || exercises.length > 30) throw new AppError(400, 'bad_request');
  const plan = exercises.map((exercise) => buildExercise(exercise ?? {}));
  return createRoutine(await hevyClient(req, res), name, plan);
});
