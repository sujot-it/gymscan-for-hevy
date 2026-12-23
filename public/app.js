import { catalog } from './catalog.js';
import { language, muscle, t } from './i18n.js';

const byId = new Map(catalog.map((e) => [e.id, e]));
const app = document.querySelector('#app');
const PENDING = 'gymscan.pending';
const state = { me: null, machine: null, routines: null };
let view = 0; // goes up on every screen change, so late answers can be ignored

/* Small helpers */

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === false || value == null) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else if (key === 'value') node.value = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c != null && c !== false));
  return node;
}

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private mode: carry on without it */ } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* same */ } },
};

const announce = (text) => { document.querySelector('#live').textContent = text; };
const errorText = (code) => (t.errors[code] ?? t.errors.unexpected)
  + (code === 'not_configured' && state.me?.missing?.length ? ` (${state.me.missing.join(', ')})` : '');

function show(...nodes) {
  view += 1;
  app.replaceChildren(...nodes.filter(Boolean));
  window.scrollTo(0, 0);
  app.querySelector('h1')?.setAttribute('tabindex', '-1');
  app.querySelector('h1')?.focus({ preventScroll: true });
  return view;
}

const alertBox = (text) => h('p', { class: 'alert', role: 'alert' }, text);

/* Server calls: one at a time, across tabs too, because a Hevy refresh token works only once. */

let queue = Promise.resolve();
const locked = (task) => (navigator.locks ? navigator.locks.request('gymscan-api', task) : (queue = queue.then(task, task)));

async function api(path, body) {
  const run = async () => {
    let response;
    try {
      response = await fetch(`/api/${path}`, body && {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
    } catch {
      throw Object.assign(new Error('offline'), { code: 'offline' });
    }
    const data = await response.json().catch(() => ({ error: 'unexpected' }));
    if (!response.ok) throw Object.assign(new Error(data.error), { code: data.error });
    return data;
  };
  try {
    // Identifying a photo doesn't use the Hevy token, so it needn't wait in line.
    return await (path === 'identify' ? run() : locked(run));
  } catch (error) {
    if (error.code === 'login_expired' || error.code === 'login_required') {
      state.me = { ...state.me, connected: false };
      if (state.machine) remember(state.machine);
      landing(errorText(error.code));
      throw Object.assign(error, { handled: true });
    }
    throw error;
  }
}

/* Machine: what the photo, QR code or search gave us. Kept for after a new login. */

const remember = (m) => store.set(PENDING, JSON.stringify({ exerciseId: m.exerciseId, name: m.name, source: m.source }));

function recall() {
  try {
    const saved = JSON.parse(store.get(PENDING));
    return byId.has(saved?.exerciseId) ? saved : null;
  } catch { return null; }
}

/* Screens */

function frame() {
  const { me } = state;
  document.querySelector('#account').replaceChildren(
    ...(me?.connected ? [h('span', { class: 'who' }, me.username ?? ''), h('button', { class: 'link', onclick: disconnect }, t.disconnect)] : []),
  );
  document.querySelector('#footer').replaceChildren(h('span', {}, t.disclaimer), h('a', { href: '/privacy.html' }, t.privacy));
}

async function disconnect() {
  try {
    await api('logout', {});
    state.me = { ...state.me, connected: false };
    state.routines = null;
    landing(t.disconnected);
  } catch (error) { home(errorText(error.code)); }
}

function landing(message) {
  frame();
  const machine = state.machine ?? recall();
  const exercise = machine && byId.get(machine.exerciseId);
  show(
    message && alertBox(message),
    exercise
      ? h('section', { class: 'hero' }, plate(machine), h('p', { class: 'lead' }, t.connectToAdd))
      : h('section', { class: 'hero' }, h('h1', {}, t.heroTitle), h('p', { class: 'lead' }, t.heroText)),
    h('a', { class: 'button primary', href: '/api/login' }, t.connect),
    h('p', { class: 'hint' }, t.connectHint),
    !exercise && h('ol', { class: 'stack steps' }, [t.step1, t.step2, t.step3].map((s, i) => h('li', { class: i === 2 ? 'slab pinned' : 'slab' }, s))),
  );
}

function photoInput(label, className, capture) {
  const input = h('input', {
    type: 'file', accept: 'image/*', class: 'sr', capture: capture && 'environment',
    onchange: () => { if (input.files[0]) scan(input.files[0]); },
  });
  return h('label', { class: className }, input, label);
}

function home(message) {
  state.machine = null;
  frame();
  show(
    message && alertBox(message),
    h('h1', {}, t.homeTitle),
    h('p', { class: 'lead' }, t.homeText),
    photoInput(t.takePhoto, 'button primary shutter', true),
    h('button', { class: 'button dark', onclick: scanQr }, t.scanQr),
    h('div', { class: 'pair' }, photoInput(t.choosePhoto, 'button', false), h('button', { class: 'button', onclick: () => search() }, t.searchInstead)),
  );
}

/** Redrawing the photo on a canvas shrinks it and drops its metadata, including location. */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const qr = await findQr(image, image.naturalWidth, image.naturalHeight, 2400).catch(() => null);
    const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = h('canvas');
    canvas.width = Math.round(image.naturalWidth * scale);
    canvas.height = Math.round(image.naturalHeight * scale);
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvas.toDataURL('image/jpeg', 0.82), qr };
  } catch {
    throw Object.assign(new Error('bad_photo'), { code: 'bad_photo' });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function scan(file) {
  let mine = view;
  try {
    const { dataUrl, qr } = await shrink(file);
    if (mine !== view) return;
    mine = show(
      h('div', { class: 'viewfinder' }, h('img', { src: dataUrl, alt: '' }), h('div', { class: 'sweep' })),
      h('h1', { class: 'status' }, t.scanning),
      h('button', { class: 'button', onclick: () => home() }, t.cancel),
    );
    const result = await api('identify', { image: dataUrl.split(',')[1], link: qr, language });
    if (mine !== view) return;
    if (!result.found) return notFound(t.notFoundText);
    showResult(result, { photo: dataUrl, link: qr });
  } catch (error) {
    if (!error.handled && mine === view) home(errorText(error.code));
  }
}

function showResult(result, extra) {
  const name = result.brand && !result.name.toLowerCase().includes(result.brand.toLowerCase()) ? `${result.brand} ${result.name}` : result.name;
  machineScreen({
    exerciseId: result.matches[0].id, name, source: result.source,
    evidence: result.evidence, tips: result.tips, matches: result.matches, ...extra,
  });
}

/* QR codes already on the machine */

const isLink = (text) => /^https?:\/\//i.test(text ?? '');

let reader = null;

/** Looks for a QR code in a photo or video frame. The reader loads the first time it's needed. */
async function findQr(source, width, height, limit) {
  reader ??= import('./zxing.js').then((zxing) => {
    zxing.prepareZXingModule({ overrides: { locateFile: () => '/zxing_reader.wasm' } });
    return zxing;
  });
  const { readBarcodes } = await reader;
  const scale = Math.min(1, limit / Math.max(width, height));
  const canvas = h('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  const found = await readBarcodes(context.getImageData(0, 0, canvas.width, canvas.height), { formats: ['QRCode'], tryHarder: true });
  return found.find((code) => code.text)?.text ?? null;
}

async function scanQr() {
  const video = h('video', { playsinline: true, muted: true, 'aria-label': t.qrTitle });
  video.muted = true;
  const hint = h('p', { class: 'lead' }, t.qrText);
  const mine = show(
    h('button', { class: 'link', onclick: () => home() }, `← ${t.back}`),
    h('h1', {}, t.qrTitle), h('div', { class: 'viewfinder qr' }, video), hint,
    photoInput(t.photoInstead, 'button', true),
  );
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } } });
    video.srcObject = stream;
    if (mine === view) await video.play();
    while (mine === view) {
      const text = video.videoWidth ? await findQr(video, video.videoWidth, video.videoHeight, 1920) : null;
      if (mine !== view) break;
      if (isLink(text)) return openQr(text, frameOf(video));
      if (text) hint.textContent = t.errors.qr_no_link;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  } catch {
    if (mine === view) {
      video.parentElement.remove();
      hint.textContent = t.noCamera;
    }
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
  }
}

/** The picture that held the code. Its placard names the machine when the link doesn't. */
function frameOf(video) {
  const scale = Math.min(1, 1600 / Math.max(video.videoWidth, video.videoHeight));
  const canvas = h('canvas');
  canvas.width = Math.round(video.videoWidth * scale);
  canvas.height = Math.round(video.videoHeight * scale);
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.85);
}

async function openQr(link, frame) {
  const mine = show(
    h('h1', { class: 'status' }, t.openingQr),
    h('p', { class: 'hint' }, new URL(link).hostname),
    h('button', { class: 'button', onclick: () => home() }, t.cancel),
  );
  try {
    const result = await api('identify', { link, image: frame.split(',')[1], language });
    if (mine !== view) return;
    if (result.found) showResult(result, { link, photo: frame });
    else notFound(t.qrUnknown);
  } catch (error) {
    if (!error.handled && mine === view) home(errorText(error.code));
  }
}

function notFound(text) {
  show(
    h('h1', {}, t.notFoundTitle),
    h('p', { class: 'lead' }, text),
    photoInput(t.takePhoto, 'button primary shutter', true),
    h('button', { class: 'button', onclick: () => search() }, t.searchInstead),
  );
}

function search() {
  const results = h('ul', { class: 'results' });
  const update = () => {
    const words = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const found = catalog.filter((e) => words.every((w) => `${e.title} ${muscle(e.muscle)}`.toLowerCase().includes(w)));
    results.replaceChildren(...(found.length ? found.map((e) => h('li', {}, h('button', { onclick: () => choose(e.id) },
      h('span', {}, e.title), h('small', {}, muscle(e.muscle))))) : [h('li', { class: 'hint' }, t.noResults)]));
  };
  // Keep what the photo told us when only the exercise was wrong.
  const previous = state.machine;
  const choose = (id) => machineScreen(previous ? { ...previous, exerciseId: id, chosen: true } : { exerciseId: id, name: '', source: 'search' });
  const input = h('input', { type: 'search', placeholder: t.searchPlaceholder, 'aria-label': t.searchTitle, oninput: update, autocomplete: 'off' });
  show(
    h('button', { class: 'link', onclick: () => (previous ? machineScreen(previous) : home()) }, `← ${t.back}`),
    h('h1', {}, t.searchTitle), input, results,
  );
  update();
}

function plate(machine) {
  const exercise = byId.get(machine.exerciseId);
  const source = { label: t.fromLabel, shape: t.fromShape, qr: t.fromQr, search: t.fromSearch }[machine.source];
  return h('section', { class: 'plate' },
    h('p', { class: 'source' }, source),
    h('h1', {}, machine.name || exercise.title),
    h('dl', {},
      machine.name && [h('dt', {}, t.inHevy), h('dd', {}, exercise.title)],
      h('dt', {}, muscle(exercise.muscle)), h('dd', {}, exercise.also.map(muscle).join(', '))),
  );
}

function machineScreen(machine) {
  state.machine = machine;
  store.remove(PENDING);
  const exercise = byId.get(machine.exerciseId);
  const timed = exercise.type === 'duration' || exercise.type.endsWith('_duration');
  const confidence = machine.chosen ? null : machine.matches?.find((m) => m.id === machine.exerciseId)?.confidence;
  const others = (machine.matches ?? []).filter((m) => m.id !== machine.exerciseId);

  const form = { sets: 3, repsMin: 8, repsMax: 12, rest: timed ? 0 : 90, minutes: 20, note: machine.name ?? '', routineId: null, newTitle: '', ...machine.form };
  machine.form = form;
  const error = h('div');
  const stack = h('div', { class: 'stack', role: 'radiogroup', 'aria-label': t.pickRoutine });
  const submit = h('button', { class: 'button primary', onclick: add });
  const selected = () => state.routines?.find((r) => r.id === form.routineId);

  function refresh() {
    const ready = form.routineId || (form.routineId === '' && form.newTitle.trim());
    submit.disabled = !ready;
    submit.textContent = !ready ? t.addPick : form.routineId ? t.addTo(selected()?.title ?? '') : t.createAdd(form.newTitle.trim());
  }

  const slab = (id, title, detail, extra) => h('label', { class: 'slab' },
    h('input', { type: 'radio', name: 'routine', class: 'sr', value: id, checked: form.routineId === id, onchange: () => { form.routineId = id; refresh(); extra?.focus(); } }),
    h('span', { class: 'slab-title' }, title), h('span', { class: 'slab-detail' }, detail), h('span', { class: 'pin', 'aria-hidden': 'true' }));

  function drawStack() {
    const name = h('input', {
      type: 'text', maxlength: 60, placeholder: t.routineName, 'aria-label': t.routineName, value: form.newTitle, class: 'new-name',
      oninput: () => { form.newTitle = name.value; refresh(); },
    });
    stack.replaceChildren(
      ...state.routines.map((r) => slab(r.id, r.title, r.exerciseIds.includes(exercise.id) ? `${t.exercises(r.count)}, ${t.already}` : t.exercises(r.count))),
      slab('', t.newRoutine, '+', name), name,
    );
    refresh();
  }

  async function loadRoutines() {
    stack.replaceChildren(h('p', { class: 'slab waiting' }, t.loadingRoutines));
    const mine = view;
    try {
      state.routines ??= (await api('routines')).routines;
      if (mine !== view) return;
      if (form.routineId && !selected()) form.routineId = null;
      drawStack();
    } catch (e) {
      if (e.handled || mine !== view) return;
      stack.replaceChildren(alertBox(errorText(e.code)), h('button', { class: 'button', onclick: loadRoutines }, t.retry));
    }
  }

  async function add() {
    submit.disabled = true;
    submit.textContent = t.adding;
    error.replaceChildren();
    const mine = view;
    try {
      const result = await api('add', {
        exerciseId: exercise.id, note: form.note, sets: form.sets, repsMin: form.repsMin, repsMax: form.repsMax, rest: form.rest, minutes: form.minutes,
        ...(form.routineId ? { routineId: form.routineId } : { newTitle: form.newTitle }),
      });
      state.routines = null;
      if (mine === view) done(machine, result);
    } catch (e) {
      if (e.handled || mine !== view) return;
      error.replaceChildren(alertBox(errorText(e.code)));
      refresh();
    }
  }

  const numberField = (key, label, min, max) => {
    const input = h('input', {
      type: 'number', inputmode: 'numeric', min, max, value: form[key], 'aria-label': label,
      onchange: () => {
        form[key] = Math.min(max, Math.max(min, Math.round(Number(input.value)) || min));
        input.value = form[key];
      },
    });
    return input;
  };
  // Menus instead of typing: quicker with one hand, and no keyboard in the way.
  const REPS = [...Array.from({ length: 30 }, (_, i) => i + 1), 35, 40, 50, 60, 80, 100];
  const repsMenu = (key, label) => h('select', {
    'aria-label': label, 'data-key': key,
    onchange: (event) => {
      form[key] = Number(event.target.value);
      if (form.repsMin > form.repsMax) form[key === 'repsMin' ? 'repsMax' : 'repsMin'] = form[key];
      for (const menu of fields.querySelectorAll('select[data-key]')) menu.value = form[menu.dataset.key];
    },
  }, REPS.map((n) => h('option', { value: n, selected: n === form[key] }, String(n))));
  const step = (by, label, text) => h('button', { class: 'step', 'aria-label': label, onclick: () => { form.sets = Math.min(10, Math.max(1, form.sets + by)); fields.querySelector('output').textContent = form.sets; } }, text);
  const drawFields = () => timed
    ? [h('div', { class: 'field' }, h('span', {}, t.minutes), numberField('minutes', t.minutes, 1, 180))]
    : [
      h('div', { class: 'field' }, h('span', {}, t.sets), h('div', { class: 'stepper' }, step(-1, t.lessSets, '−'), h('output', {}, String(form.sets)), step(1, t.moreSets, '+'))),
      h('div', { class: 'field' }, h('span', {}, t.reps), h('div', { class: 'range' }, repsMenu('repsMin', t.minReps), t.repsTo, repsMenu('repsMax', t.maxReps))),
      h('div', { class: 'field' }, h('span', {}, t.rest), h('select', { 'aria-label': t.rest, onchange: (e) => { form.rest = Number(e.target.value); } },
        [0, 60, 90, 120, 150, 180, 240].map((s) => h('option', { value: s, selected: s === form.rest }, `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`)))),
    ];
  const fields = h('div', { class: 'fields' }, drawFields());
  const note = h('textarea', { rows: 2, maxlength: 300, placeholder: t.noteHint, oninput: () => { form.note = note.value; } });
  note.value = form.note;

  show(
    h('button', { class: 'link', onclick: () => home() }, `← ${t.back}`),
    machine.photo && h('div', { class: 'thumb' }, h('img', { src: machine.photo, alt: '' })),
    plate(machine),
    confidence && h('p', { class: `confidence ${confidence}` }, t[`sure_${confidence}`]),
    machine.evidence && h('details', {}, h('summary', {}, t.why), h('p', {}, machine.evidence)),
    machine.tips?.length > 0 && !machine.chosen && h('details', {}, h('summary', {}, t.setup), h('ul', {}, machine.tips.map((tip) => h('li', {}, tip)))),
    isLink(machine.link) && h('a', { class: 'link', href: machine.link, target: '_blank', rel: 'noopener noreferrer' }, t.openLink),
    h('details', { open: confidence === 'low' }, h('summary', {}, t.notRight),
      h('div', { class: 'others' },
        others.map((m) => h('button', { class: 'button', onclick: () => machineScreen({ ...machine, exerciseId: m.id }) }, byId.get(m.id).title)),
        h('button', { class: 'button', onclick: search }, t.searchInstead))),
    h('h2', {}, t.pickRoutine), stack,
    fields,
    h('label', { class: 'field note' }, h('span', {}, t.note), note),
    error,
    h('div', { class: 'dock' }, submit),
  );
  refresh();
  loadRoutines();
}

function done(machine, result) {
  const isNew = !machine.form.routineId;
  const feedback = h('div');
  const undo = h('button', {
    class: 'button', onclick: async () => {
      undo.disabled = true;
      undo.textContent = t.undoing;
      const mine = view;
      try {
        await api('undo', { routineId: result.id, updatedAt: result.updatedAt, exerciseId: machine.exerciseId });
        state.routines = null;
        if (mine === view) home(t.undone(result.title));
      } catch (e) {
        if (e.handled || mine !== view) return;
        undo.remove();
        feedback.replaceChildren(alertBox(errorText(e.code)));
      }
    },
  }, t.undo);
  const text = isNew ? t.doneNew : result.verified ? t.doneOk(result.count) : t.doneCheck;
  show(
    h('div', { class: 'stack seated', 'aria-hidden': 'true' }, h('div', { class: 'slab' }), h('div', { class: 'slab pinned' }, byId.get(machine.exerciseId).title)),
    h('h1', {}, t.doneTitle(result.title)),
    result.verified ? h('p', { class: 'lead' }, text) : alertBox(text),
    feedback,
    h('button', { class: 'button primary', onclick: () => home() }, t.scanNext),
    !isNew && result.count > 1 && undo,
  );
  announce(t.doneTitle(result.title));
}

/* Start */

async function start() {
  document.documentElement.lang = language;
  const problem = new URLSearchParams(location.search).get('error');
  if (location.search) history.replaceState(null, '', '/');
  try {
    state.me = await api('me');
  } catch (error) {
    frame();
    show(h('h1', {}, 'GymScan'), alertBox(errorText(error.code)), h('button', { class: 'button primary', onclick: () => location.reload() }, t.retry));
    return;
  }
  if (!state.me.connected) return landing(problem && errorText(problem));
  frame();
  const waiting = recall();
  if (waiting) machineScreen(waiting);
  else home(problem && errorText(problem));
}

start();
