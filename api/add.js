import { hevyClient } from '../lib/hevy.js';
import { AppError, endpoint, readJson } from '../lib/http.js';
import { addToRoutine, buildExercise, createRoutine } from '../lib/routines.js';

export default endpoint('POST', async (req, res) => {
  const body = await readJson(req);
  const exercise = buildExercise(body);
  const title = String(body.newTitle ?? '').trim().slice(0, 60);
  if (!body.routineId && !title) throw new AppError(400, 'bad_request');

  const hevy = await hevyClient(req, res);
  return body.routineId
    ? addToRoutine(hevy, String(body.routineId), exercise)
    : createRoutine(hevy, title, [exercise]);
});
