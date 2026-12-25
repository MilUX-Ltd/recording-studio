const $ = (id) => document.getElementById(id);
const form = $('form');
const SECRETS = ['tunnelToken', 'relayToken', 'speechKey'];
let state;
const read = (k) => form.elements[k].type === 'checkbox' ? form.elements[k].checked : form.elements[k].value;
const write = (k, v) => { if (form.elements[k].type === 'checkbox') form.elements[k].checked = v; else form.elements[k].value = v; };

/** Shows only the questions that follow from the answers so far. */
function follow() {
  for (const el of document.querySelectorAll('[data-for]')) {
    const [name, values] = el.dataset.for.split('=');
    el.hidden = !values.split(',').includes(form.elements[name].value);
  }
}

function draw(next, fill) {
  state = next;
  const { settings, phase, address, problem } = state;
  const [title, detail] = {
    off: ['The studio is off', 'Check these settings, then start it.'],
    starting: ['Starting the studio', 'This can take up to half a minute.'],
    on: ['The studio is on', settings.reach === 'here' ? 'Only this Mac can use it.' : `Guests join at ${address}`],
  }[phase];
  $('status').textContent = title;
  $('detail').textContent = detail;
  $('open').hidden = phase !== 'on';
  $('start').hidden = phase === 'on';
  $('start').disabled = phase === 'starting';
  $('stop').hidden = phase === 'off';
  $('problem').hidden = !problem;
  $('problem').textContent = problem;
  $('locked').hidden = phase === 'off';
  for (const f of form.querySelectorAll('fieldset')) f.disabled = phase !== 'off';
  if (fill) {
    for (const [k, v] of Object.entries(settings)) if (form.elements[k]) write(k, v);
    $('recordings').textContent = settings.recordings;
  }
  for (const k of SECRETS) form.elements[k].placeholder = state.has[k] ? 'Saved. Paste a new one to replace it' : '';
  $('model').textContent = state.modelReady ? 'The speech model is ready.' : state.fetching === null ? 'The speech model is not on this Mac yet.' : `Downloading, ${state.fetching}%`;
  $('fetch').hidden = state.modelReady || state.fetching !== null;
  follow();
}

async function save() {
  const keys = Object.keys(state.settings).filter((k) => form.elements[k]);
  const sent = Object.fromEntries([...keys, ...SECRETS].map((k) => [k, read(k)]));
  const pick = (names) => Object.fromEntries(names.map((k) => [k, sent[k]]));
  await window.studio.ask('save', { settings: { ...pick(keys), recordings: $('recordings').textContent }, secrets: pick(SECRETS) });
  const now = await window.studio.ask('state');
  // The person may have typed on while this was being saved. Leave anything they have changed since.
  for (const k of keys) if (read(k) === sent[k]) write(k, now.settings[k]);
  for (const k of SECRETS) if (form.elements[k].value === sent[k]) form.elements[k].value = '';
  draw(now, false);
}

form.addEventListener('input', follow);
form.addEventListener('change', () => void save());
form.addEventListener('submit', (e) => e.preventDefault());
$('choose').onclick = async () => {
  const folder = await window.studio.ask('choose-folder');
  if (!folder) return;
  $('recordings').textContent = folder;
  await save();
};
$('start').onclick = async () => {
  await save();
  await window.studio.ask('start');
};
$('stop').onclick = () => window.studio.ask('stop');
$('open').onclick = () => window.studio.ask('open');
$('fetch').onclick = () => window.studio.ask('fetch-model');
$('tunnel-guide').onclick = () => window.studio.ask('guide', 'tunnel');
window.studio.onState((s) => draw(s, false));
draw(await window.studio.ask('state'), true);
