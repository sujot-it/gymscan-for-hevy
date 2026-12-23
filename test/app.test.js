import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { startServer } from '../scripts/dev-server.js';
import { library, machines } from '../public/catalog.js';
import { isPublic, parseLink, readLink } from '../lib/link.js';
import { seedRoutines, startMock, useMock } from './mock.js';

const APP = 'http://localhost:4100';
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]).toString('base64');
const ADD = { exerciseId: 'BC3492DA', note: 'Panatta Super High Row', sets: 3, repsMin: 8, repsMax: 12, rest: 90 };
let app, mock, cookie, aiDefault;

before(async () => {
  useMock(4101);
  mock = await startMock(4101);
  aiDefault = mock.state.ai;
  app = await startServer(4100);
});
after(() => { app.close(); mock.server.close(); });
beforeEach(() => { Object.assign(mock.state, { routines: seedRoutines(), expiresIn: 3600, fail: null, calls: [], ai: aiDefault }); cookie = ''; });

const keep = (response) => {
  for (const line of response.headers.getSetCookie()) {
    const [pair] = line.split(';');
    const name = pair.split('=')[0];
    cookie = [...cookie.split('; ').filter((c) => c && !c.startsWith(`${name}=`)), ...(line.includes('Max-Age=0') ? [] : [pair])].join('; ');
  }
  return response;
};
const visit = async (url) => keep(await fetch(url, { headers: { cookie }, redirect: 'manual' }));
async function login() {
  const toHevy = await visit(`${APP}/api/login`);
  const back = await fetch(toHevy.headers.get('location'), { redirect: 'manual' });
  return visit(back.headers.get('location'));
}
const call = async (path, body, origin = APP) => {
  const response = keep(await fetch(`${APP}/api/${path}`, body ? { method: 'POST', headers: { cookie, origin }, body: JSON.stringify(body) } : { headers: { cookie } }));
  return { status: response.status, data: await response.json() };
};
const routine = (id) => mock.state.routines.find((r) => r.id === id);
const shape = (r) => JSON.stringify(r.exercises.map((e) => [e.exercise_template_id, e.superset_id, e.rest_seconds, e.pinned_notes.map((n) => n.content), e.sets.map((s) => [s.type, s.weight_kg, s.rep_range])]));

test('login works and the cookie hides the tokens', async () => {
  assert.equal((await login()).headers.get('location'), '/');
  const { data } = await call('me');
  assert.equal(data.username, 'demo_lifter');
  assert.ok(!cookie.includes(mock.state.access));
});

test('a callback with the wrong state is rejected', async () => {
  await visit(`${APP}/api/login`);
  const response = await visit(`${APP}/api/callback?code=code-1&state=wrong`);
  assert.equal(response.headers.get('location'), '/?error=login_failed');
  assert.equal((await call('me')).data.connected, false);
});

test('declining on Hevy returns a clear message', async () => {
  await visit(`${APP}/api/login`);
  const state = cookie.match(/gs_state=([^;]+)/)[1];
  assert.equal((await visit(`${APP}/api/callback?error=access_denied&state=${state}`)).headers.get('location'), '/?error=login_declined');
});

test('lists every page of routines', async () => {
  await login();
  assert.deepEqual((await call('routines')).data.routines.map((r) => r.title), ['Torso A', 'Limbs A', 'Torso B']);
});

test('adding keeps the rest of the routine intact', async () => {
  await login();
  const before = shape(routine('r-torso-a'));
  const { status, data } = await call('add', { ...ADD, routineId: 'r-torso-a' });
  assert.equal(status, 200);
  assert.equal(data.verified, true);
  assert.equal(data.count, 4);
  const after = routine('r-torso-a');
  assert.equal(shape({ exercises: after.exercises.slice(0, 3) }), before);
  assert.equal(after.notes, 'Slow on the way down.');
  assert.equal(after.folder_id, 42);
  assert.equal(after.exercises[3].pinned_notes[0].content, 'Panatta Super High Row');
  assert.deepEqual(after.exercises[3].sets[0].rep_range, { start: 8, end: 12 });
});

test('routines that still use the old notes field keep their notes', async () => {
  await login();
  const old = routine('r-limbs-a').exercises[0];
  delete old.pinned_notes;
  old.notes = 'Old style note';
  await call('add', { ...ADD, routineId: 'r-limbs-a' });
  const put = JSON.parse(mock.state.calls.find((c) => c.method === 'PUT').raw);
  assert.equal(put.routine.exercises[0].notes, 'Old style note');
  assert.equal('pinned_notes' in put.routine.exercises[0], false);
});

test('undo restores the routine, but not after another edit', async () => {
  await login();
  const before = shape(routine('r-torso-a'));
  let { data } = await call('add', { ...ADD, routineId: 'r-torso-a' });
  const undo = { routineId: data.id, updatedAt: data.updatedAt, exerciseId: ADD.exerciseId };
  assert.equal((await call('undo', undo)).status, 200);
  assert.equal(shape(routine('r-torso-a')), before);

  ({ data } = await call('add', { ...ADD, routineId: 'r-torso-a' }));
  routine('r-torso-a').updated_at = 'edited in Hevy';
  assert.equal((await call('undo', { ...undo, updatedAt: data.updatedAt })).data.error, 'undo_changed');
});

test('creates a new routine and handles cardio', async () => {
  await login();
  const { data } = await call('add', { exerciseId: '243710DE', newTitle: 'Cardio', minutes: 20, rest: 0 });
  assert.equal(data.error ?? data.title, 'Cardio');
  assert.equal(mock.state.routines.at(-1).exercises[0].sets[0].duration_seconds, 1200);
});

test('an expired token is refreshed, and the new refresh token is stored', async () => {
  mock.state.expiresIn = 1;
  await login();
  assert.equal((await call('routines')).status, 200);
  assert.equal((await call('routines')).status, 200);
  assert.equal(mock.state.calls.filter((c) => c.path === '/api/token').length, 3);
});

test('a revoked connection signs the user out', async () => {
  await login();
  mock.state.access = 'revoked';
  assert.deepEqual(await call('routines'), { status: 401, data: { error: 'login_expired' } });
  assert.equal((await call('me')).data.connected, false);
});

test('only the photo goes to the AI provider', async () => {
  await login();
  const { data } = await call('identify', { image: JPEG, language: 'it' });
  assert.equal(data.found, true);
  assert.equal(data.matches[0].id, 'BC3492DA');
  const sent = mock.state.calls.find((c) => c.path === '/v1/messages');
  assert.ok(sent.raw.includes('Italian'));
  assert.ok(!/demo_lifter|Torso|Limbs/.test(sent.raw));
  assert.equal(sent.headers.authorization, undefined);
});

test('a photo of something else is reported as not found', async () => {
  await login();
  mock.state.ai = { ...aiDefault, is_gym_equipment: false, matches: [], tips: [] };
  assert.equal((await call('identify', { image: JPEG })).data.found, false);
});

test('bad input and cross-site requests are refused', async () => {
  assert.equal((await call('identify', { image: JPEG })).status, 401);
  await login();
  assert.equal((await call('identify', { image: 'not a photo' })).status, 400);
  assert.equal((await call('add', { ...ADD, exerciseId: 'nope', routineId: 'r-torso-a' })).status, 400);
  assert.equal((await call('add', { ...ADD, sets: 99, routineId: 'r-torso-a' })).status, 400);
  assert.equal((await call('add', { ...ADD, routineId: 'r-torso-a' }, 'https://evil.example')).status, 403);
});

test('Hevy limits are passed on with their own message', async () => {
  await login();
  mock.state.fail = 429;
  assert.deepEqual(await call('routines'), { status: 429, data: { error: 'hevy_rate_limit' } });
});

test('a QR link is enough to identify a machine', async () => {
  await login();
  const { data } = await call('identify', { link: 'https://machine.invalid/super-high-row' });
  assert.equal(data.found, true);
  assert.equal(data.source, 'qr');
  const { content } = JSON.parse(mock.state.calls.find((c) => c.path === '/v1/messages').raw).messages[0];
  assert.equal(content.length, 1);
  assert.ok(content[0].text.includes('super-high-row'));
  assert.equal((await call('identify', { link: 'WIFI:S:gym;;' })).data.error, 'qr_no_link');
});

test('QR links follow redirects and read the page or video title', async () => {
  const pages = {
    'https://qr.example/1': { status: 302, location: 'https://maker.example/high-row', body: '' },
    'https://maker.example/high-row': { status: 200, body: '<title>x</title><meta property="og:title" content="Super High Row &amp; more"><h1>High <b>Row</b></h1>' },
  };
  const page = await readLink(new URL('https://qr.example/1'), async (url) => pages[url.href]);
  assert.deepEqual([page.title, page.heading, page.address], ['Super High Row & more', 'High Row', 'https://maker.example/high-row']);

  const video = await readLink(new URL('https://youtu.be/abc'), async (url) => {
    assert.equal(url.pathname, '/oembed');
    return { status: 200, body: '{"title":"Panatta Super High Row","author_name":"Panatta"}' };
  });
  assert.equal(video.title, 'Panatta Super High Row');
});

test('QR links cannot reach private addresses', async () => {
  for (const link of ['http://127.0.0.1/', 'http://[::1]/', 'http://localhost/', 'http://2130706433/', 'https://a.example:8080/', 'file:///etc/passwd', 'javascript:alert(1)']) assert.equal(parseLink(link), null, link);
  for (const ip of ['10.0.0.1', '127.0.0.1', '169.254.169.254', '192.168.1.1', '::1']) assert.equal(isPublic(ip), false, ip);
  assert.equal(isPublic('8.8.8.8'), true);
  const asked = [];
  await readLink(new URL('https://a.example/'), async (url) => { asked.push(url.href); return { status: 302, location: 'http://169.254.169.254/', body: '' }; });
  assert.deepEqual(asked, ['https://a.example/']);
});

test('missing settings are named, never shown', async () => {
  const saved = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = 'too-short';
  const { status, data } = await call('me');
  process.env.SESSION_SECRET = saved;
  assert.equal(status, 200);
  assert.deepEqual(data.missing, ['SESSION_SECRET']);
  assert.ok(!JSON.stringify(data).includes('too-short'));
});

test('a match from shape alone is not called certain when look-alikes exist', async () => {
  await login();
  mock.state.ai = { ...aiDefault, name_source: 'shape' };
  const { data } = await call('identify', { image: JPEG });
  assert.equal(data.source, 'shape');
  assert.equal(data.matches[0].confidence, 'medium');
});

test('Panatta codes are named without opening the page', async () => {
  const never = () => assert.fail('should not fetch');
  assert.equal((await readLink(new URL('https://www.panattasport.com/it/product/1FW003.html'), never)).machine, 'Panatta Super High Row');
  await login();
  const { data } = await call('identify', { link: 'https://www.panattasport.com/it/product/1FW003.html', image: JPEG });
  assert.deepEqual([data.name, data.source], ['Panatta Super High Row', 'qr']);
});

test('a general Panatta link falls back to the placard, with the list of codes', async () => {
  const page = await readLink(new URL('https://www.panattasport.com/it/product/monolith.html'), async () => ({ status: 403, body: '' }));
  assert.equal(page.maker, 'Panatta');
  assert.equal(page.machine, undefined);
});

test('a gym tour becomes one routine, in order', async () => {
  await login();
  const plank = library.find((e) => e.title === 'Plank');
  const exercises = [ADD, { exerciseId: '7EB3F7C3', sets: 4, repsMin: 6, repsMax: 10, rest: 150 }, { exerciseId: plank.id, sets: 2, seconds: 45, rest: 60 }];
  const { data } = await call('create', { title: 'New gym', exercises });
  assert.deepEqual([data.title, data.count, data.verified], ['New gym', 3, true]);
  const saved = mock.state.routines.at(-1).exercises;
  assert.deepEqual(saved.map((e) => e.exercise_template_id), exercises.map((e) => e.exerciseId));
  assert.deepEqual([saved[1].sets.length, saved[1].sets[0].rep_range, saved[1].rest_seconds], [4, { start: 6, end: 10 }, 150]);
  assert.deepEqual(saved[2].sets.map((s) => s.duration_seconds), [45, 45]);
});

test('a gym tour with a bad exercise saves nothing', async () => {
  await login();
  const count = mock.state.routines.length;
  for (const body of [{ title: 'X', exercises: [ADD, { ...ADD, sets: 0 }] }, { title: 'X', exercises: [] }, { title: ' ', exercises: [ADD] }, { title: 'X', exercises: Array(31).fill(ADD) }, { title: 'X', exercises: [null] }]) {
    assert.equal((await call('create', body)).status, 400);
  }
  assert.equal(mock.state.routines.length, count);
});

test('the photo can only match machines, search covers the whole library', () => {
  assert.ok(machines.length > 100 && library.length > 350);
  assert.ok(library.some((e) => e.title === 'Squat (Barbell)') && !machines.some((e) => e.title === 'Squat (Barbell)'));
});
