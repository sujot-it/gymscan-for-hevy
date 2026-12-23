import { library, planOf } from '../public/catalog.js';
import { AppError } from './http.js';

const byId = new Map(library.map((e) => [e.id, e]));

const present = (object) => Object.fromEntries(Object.entries(object).filter(([, v]) => v !== null && v !== undefined));

/** A routine exercise as the API returns it -> the shape a PUT expects, losing nothing. */
export function toInput(exercise) {
  // `notes` is the older field. Hevy ignores it when pinned_notes is sent, so send only one of them.
  const pinned = exercise.pinned_notes?.map(({ content }) => ({ content }));
  const usePinned = pinned && (pinned.length > 0 || !exercise.notes);
  return present({
    exercise_template_id: exercise.exercise_template_id,
    superset_id: exercise.superset_id ?? exercise.supersets_id,
    rest_seconds: exercise.rest_seconds == null ? null : Number(exercise.rest_seconds),
    ...(usePinned ? { pinned_notes: pinned } : { notes: exercise.notes || null }),
    sets: exercise.sets.map((set) =>
      present({
        type: set.type,
        weight_kg: set.weight_kg,
        reps: set.reps,
        rep_range: set.rep_range && present(set.rep_range),
        distance_meters: set.distance_meters,
        duration_seconds: set.duration_seconds,
        custom_metric: set.custom_metric,
      }),
    ),
  });
}

export function toRoutineInput(routine, exercises) {
  return {
    routine: {
      title: routine.title,
      ...(routine.folder_id !== undefined && { folder_id: routine.folder_id }),
      ...(routine.notes != null && { notes: routine.notes }),
      exercises,
    },
  };
}

const int = (value, min, max) => {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw new AppError(400, 'bad_request');
  return n;
};

/** Validates what the browser sent and builds the new exercise. */
export function buildExercise({ exerciseId, note, sets, repsMin, repsMax, minutes, seconds, rest }) {
  const exercise = byId.get(exerciseId);
  if (!exercise) throw new AppError(400, 'unknown_exercise');

  let plan;
  if (planOf(exercise) === 'seconds') {
    const hold = int(seconds, 5, 600);
    plan = Array.from({ length: int(sets, 1, 10) }, () => ({ type: 'normal', duration_seconds: hold }));
  } else if (planOf(exercise) === 'minutes') {
    plan = [{ type: 'normal', duration_seconds: int(minutes, 1, 180) * 60 }];
  } else {
    const range = { start: int(repsMin, 1, 100), end: int(repsMax, 1, 100) };
    if (range.start > range.end) throw new AppError(400, 'bad_request');
    plan = Array.from({ length: int(sets, 1, 10) }, () => ({ type: 'normal', rep_range: range }));
  }
  const text = String(note ?? '').trim().slice(0, 300);
  return {
    exercise_template_id: exercise.id,
    rest_seconds: int(rest, 0, 600),
    pinned_notes: text ? [{ content: text }] : [],
    sets: plan,
  };
}

const unwrap = (data) => [data.routine ?? data].flat()[0];
const fingerprint = (exercises) => JSON.stringify(exercises.map(toInput));

export const getRoutine = async (hevy, id) => unwrap(await hevy('GET', `/v1/routines/${encodeURIComponent(id)}`));

export async function listRoutines(hevy) {
  const all = [];
  for (let page = 1, pages = 1; page <= pages && page <= 20; page++) {
    const data = await hevy('GET', `/v1/routines?page=${page}&pageSize=10`);
    pages = data.page_count ?? 1;
    all.push(...(data.routines ?? []));
  }
  return all.map((r) => ({
    id: r.id,
    title: r.title,
    count: r.exercises.length,
    exerciseIds: r.exercises.map((e) => e.exercise_template_id),
  }));
}

/**
 * Hevy replaces the whole routine on every update. So: read the latest copy,
 * append one exercise, write it back, then read again and check nothing else moved.
 */
export async function addToRoutine(hevy, routineId, exercise) {
  const before = await getRoutine(hevy, routineId);
  const existing = before.exercises.map(toInput);
  await hevy('PUT', `/v1/routines/${encodeURIComponent(routineId)}`, toRoutineInput(before, [...existing, exercise]));

  const after = await getRoutine(hevy, routineId);
  const verified =
    after.exercises.length === existing.length + 1 &&
    after.exercises.at(-1).exercise_template_id === exercise.exercise_template_id &&
    fingerprint(after.exercises.slice(0, -1)) === fingerprint(before.exercises);
  return { id: after.id, title: after.title, count: after.exercises.length, updatedAt: after.updated_at, verified };
}

const outline = (exercises) => JSON.stringify(exercises.map((e) => [e.exercise_template_id, e.sets.length]));

export async function createRoutine(hevy, title, exercises) {
  const created = unwrap(await hevy('POST', '/v1/routines', { routine: { title, folder_id: null, exercises } }));
  // The routine exists from here on: a failed check must not look like a failed save, or people would save twice.
  const after = await getRoutine(hevy, created.id).catch(() => null);
  return { id: created.id, title, count: exercises.length, verified: Boolean(after) && outline(after.exercises) === outline(exercises) };
}

/** Removes the exercise we just added, only if the routine hasn't been edited since. */
export async function undoAdd(hevy, { routineId, updatedAt, exerciseId }) {
  const routine = await getRoutine(hevy, routineId);
  const last = routine.exercises.at(-1);
  if (routine.updated_at !== updatedAt || last?.exercise_template_id !== exerciseId || routine.exercises.length < 2) {
    throw new AppError(409, 'undo_changed');
  }
  const remaining = routine.exercises.slice(0, -1).map(toInput);
  await hevy('PUT', `/v1/routines/${encodeURIComponent(routineId)}`, toRoutineInput(routine, remaining));
  return { id: routine.id, title: routine.title, count: remaining.length };
}
