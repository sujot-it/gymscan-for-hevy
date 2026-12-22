// A stand-in for Hevy (login + API) and for the AI provider. Used by the tests and by `npm run demo`.
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';

const set = (weight_kg, start, end, type = 'normal') => ({ type, weight_kg, reps: null, rep_range: { start, ...(end && { end }) } });
const exercise = (id, title, note, rest, sets, extra = {}) => ({
  exercise_template_id: id, title, rest_seconds: rest, superset_id: null,
  pinned_notes: note ? [{ id: randomUUID(), content: note, created_at: '2026-12-01T10:00:00Z' }] : [], sets, ...extra,
});

export function seedRoutines() {
  return [
    { id: 'r-torso-a', title: 'Torso A', folder_id: 42, notes: 'Slow on the way down.', exercises: [
      exercise('7EB3F7C3', 'Chest Press (Machine)', 'Seat on 4', 150, [set(20, 8, null, 'warmup'), set(50, 6, 8), set(42.5, 8, 10)]),
      exercise('1DF4A847', 'Seated Row (Machine)', '', 120, [set(45, 8, 12), set(45, 8, 12)], { superset_id: 0 }),
      exercise('D5D0354D', 'Lateral Raise (Machine)', '', 90, [set(30, 12, 15)], { superset_id: 0 }),
    ] },
    { id: 'r-limbs-a', title: 'Limbs A', folder_id: null, exercises: [
      exercise('1E42FD5F', 'Hack Squat (Machine)', 'Feet mid-platform', 180, [set(60, 6, 10), set(60, 6, 10)]),
      exercise('11A123F3', 'Seated Leg Curl (Machine)', '', 120, [set(40, 8, 12)]),
    ] },
    { id: 'r-torso-b', title: 'Torso B', folder_id: 42, exercises: [
      exercise('0FBF7195', 'Bench Press (Smith Machine)', '', 180, [set(20, 6, 8)]),
    ] },
  ];
}

const aiAnswer = {
  is_gym_equipment: true, machine_name: 'Super High Row', brand: 'Panatta', name_source: 'label',
  evidence: 'The placard on the frame reads "Super High Row", and the arms pull down from above the seat.',
  matches: [
    { exercise: 'Iso-Lateral High Row (Machine)', confidence: 'high' },
    { exercise: 'Lat Pulldown (Machine)', confidence: 'low' },
  ],
  tips: ['Set the seat so your arms are almost straight at the top.', 'Press your chest into the pad before you pull.'],
};

export async function startMock(port) {
  const state = { routines: seedRoutines(), expiresIn: 3600, refresh: null, access: null, ai: aiAnswer, calls: [], fail: null };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const reply = (status, body) => { res.statusCode = status; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(body)); };
    state.calls.push({ method: req.method, path: url.pathname, raw, headers: req.headers });

    if (url.pathname === '/oauth/authorize') {
      const back = new URL(url.searchParams.get('redirect_uri'));
      back.searchParams.set('code', 'code-1');
      back.searchParams.set('state', url.searchParams.get('state'));
      res.writeHead(302, { Location: back.href });
      return res.end();
    }
    if (url.pathname === '/api/token') {
      const form = new URLSearchParams(raw);
      const valid = form.get('client_secret') === 'test-secret' &&
        (form.get('grant_type') === 'authorization_code' ? form.get('code') === 'code-1' : form.get('refresh_token') === state.refresh);
      if (!valid) return reply(400, { error: 'invalid_grant' });
      state.access = randomUUID();
      state.refresh = randomUUID();
      const login = form.get('grant_type') === 'authorization_code' ? { user_id: 'u1', username: 'demo_lifter', profile_pic: null } : {};
      return reply(200, { access_token: state.access, refresh_token: state.refresh, token_type: 'Bearer', expires_in: state.expiresIn, ...login });
    }
    if (url.pathname === '/v1/messages') {
      await new Promise((r) => setTimeout(r, state.aiDelay ?? 0));
      return reply(200, { content: [{ type: 'text', text: JSON.stringify(state.ai) }] });
    }
    if (req.headers.authorization !== `Bearer ${state.access}`) return reply(401, { error: 'unauthorized' });
    if (state.fail) return reply(state.fail, { error: 'forced' });

    const stamp = (r) => Object.assign(r, { updated_at: new Date(Date.now() + state.calls.length).toISOString() });
    if (url.pathname === '/v1/routines' && req.method === 'GET') {
      const page = Number(url.searchParams.get('page'));
      return reply(200, { page, page_count: Math.ceil(state.routines.length / 2), routines: state.routines.slice((page - 1) * 2, page * 2) });
    }
    if (url.pathname === '/v1/routines' && req.method === 'POST') {
      const routine = stamp({ id: randomUUID(), ...JSON.parse(raw).routine });
      state.routines.push(routine);
      return reply(201, { routine: [routine] });
    }
    const routine = state.routines.find((r) => url.pathname === `/v1/routines/${r.id}`);
    if (!routine) return reply(404, { error: 'not found' });
    if (req.method === 'PUT') {
      // Like Hevy: the body replaces everything, and anything left out is gone.
      const input = JSON.parse(raw).routine;
      routine.title = input.title;
      routine.notes = input.notes;
      routine.folder_id = input.folder_id ?? null;
      routine.exercises = input.exercises.map((e) => ({
        ...e, pinned_notes: (e.pinned_notes ?? []).map((n) => ({ id: randomUUID(), content: n.content })), superset_id: e.superset_id ?? null,
      }));
      stamp(routine);
    }
    return reply(200, { routine });
  });
  await new Promise((resolve) => server.listen(port, resolve));
  return { server, state };
}

export function useMock(port) {
  Object.assign(process.env, {
    HEVY_OAUTH_BASE: `http://localhost:${port}`, HEVY_API_BASE: `http://localhost:${port}`, ANTHROPIC_BASE_URL: `http://localhost:${port}`,
    HEVY_CLIENT_ID: 'test-id', HEVY_CLIENT_SECRET: 'test-secret', ANTHROPIC_API_KEY: 'test-key',
    SESSION_SECRET: 'only-for-tests-0123456789-0123456789',
  });
}
