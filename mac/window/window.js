const $ = (id) => document.getElementById(id);
const all = (what) => document.querySelectorAll(what);
const ask = (what, detail) => window.studio.ask(what, detail);
const SECRETS = ['tunnelToken', 'relayToken', 'speechKey'];
const field = (name) => document.querySelector(`[name="${name}"]`);
const chosen = () => document.querySelector('[name="speech"]:checked')?.value;
const isToken = (typed) => /eyJ[\w+/=-]{40,}/.test(typed);
let state;
let screen = '';

/** One screen at a time. Moving puts the keyboard and a screen reader at its heading. */
function go(to) {
  screen = to;
  // Coming back to this step reconnects, because Cloudflare's page may still be waiting. Leaving the set-up lets go.
  if (to === 'own-2' && state.has.tunnelToken) void ask('keep-token', '');
  if (to === 'home' || to === 'guests') void ask('leave-line');
  if (to === 'speech') for (const r of all('[name="speech"]')) r.checked = r.value === state.settings.speech;
  for (const name of ['address', 'relayKeyId', 'speechServer', 'speechModel', 'language']) field(name).value = state.settings[name];
  draw();
  const title = document.querySelector(`[data-screen="${to}"] h1`);
  title.tabIndex = -1;
  title.focus();
  scrollTo(0, 0);
}

const guestsSay = () => {
  const { settings, phase, address, reach } = state;
  if (settings.reach === 'here') return 'Off. Only this Mac can use the studio.';
  if (phase !== 'on') return settings.reach === 'own' ? `They join at ${settings.address}, once the studio is on.` : 'They get a new address when you start the studio.';
  if (reach === 'checking') return `Checking ${address}`;
  return reach === 'ok' ? `They can join at ${address}` : reach;
};

function draw() {
  const { settings, phase, problem, steps, has, chrome } = state;
  for (const s of all('[data-screen]')) s.hidden = s.dataset.screen !== screen;
  $('problem').hidden = !problem;
  $('problem').textContent = problem;
  const busy = phase === 'starting';

  $('needs-chrome').hidden = chrome;
  $('begin').disabled = !chrome;

  const on = phase === 'on';
  const [title, text, button] = steps.recorded ? ['Your studio works', 'Watch your test in Chrome whenever you like. Next, you can invite a guest, or add transcripts.', '']
    : !on ? [busy ? 'Starting the studio' : 'The studio is off', busy ? 'This can take up to half a minute. Chrome opens by itself.' : 'Start it to carry on.', busy ? '' : 'Start the studio']
    : steps.account ? ['Now record yourself', 'In Chrome, select “Make a test recording”. Talk for a minute, stop, then leave the studio.', 'Go back to Chrome']
    : ['Carry on in Chrome', 'Make your account in the tab that has opened. It is a name and password kept on this Mac.', 'Open the tab again'];
  $('first-title').textContent = title;
  $('first-text').textContent = text;
  $('first-open').hidden = !button;
  $('first-open').textContent = button;
  $('first-done').hidden = !steps.recorded;
  $('skip-line').hidden = steps.recorded;
  const done = { 'step-on': on || steps.recorded, 'step-account': steps.account, 'step-recorded': steps.recorded };
  let current = true;
  for (const [id, yes] of Object.entries(done)) {
    $(id).className = yes ? 'done' : current ? 'current' : '';
    if (!yes) current = false;
  }

  $('status').textContent = { off: 'The studio is off', starting: 'Starting the studio', on: 'The studio is on' }[phase];
  $('detail').textContent = busy ? 'This can take up to half a minute.' : !on ? 'Start it when you want to record or watch something back.'
    : settings.reach === 'here' ? 'Your recordings are kept on this Mac.' : 'Keep this Mac awake and online until every upload has finished.';
  $('status').className = phase;
  $('start').hidden = on;
  $('start').disabled = busy;
  $('open').hidden = !on;
  $('stop').hidden = phase === 'off';

  const { stage, version } = state.update;
  $('update').hidden = !['ready', 'by-hand'].includes(stage);
  $('update-text').textContent = stage === 'by-hand' ? `Version ${version} is out. This copy could not update itself, so download it and replace this one.`
    : phase === 'off' ? `Version ${version} is ready. It will be installed when you quit, or you can restart now.` : `Version ${version} is ready. It will be installed the next time you quit.`;
  $('update-now').hidden = stage !== 'ready' || phase !== 'off';
  $('update-get').hidden = stage !== 'by-hand';
  $('version').textContent = `Version ${state.version}. ${{ looking: 'Checking for a new one.', latest: 'You have the latest.', getting: `Downloading ${version}.`, failed: 'Could not check for a new one.' }[stage] ?? ''}`.trim();
  $('find-update').hidden = phase !== 'off' || ['looking', 'getting', 'ready'].includes(stage);

  const says = {
    guests: guestsSay(),
    speech: { none: 'Off', server: `Made by ${settings.speechServer.replace(/^https?:\/\//, '')}`, here: state.modelReady ? 'Made on this Mac' : state.fetching === null ? 'The download did not finish. Select Change, then Save, to try again.' : `Getting ready, ${state.fetching}%` }[settings.speech],
    ai: settings.aiTools ? 'On' : 'Off', folder: state.folderName,
  };
  for (const el of all('[data-show]')) el.textContent = says[el.dataset.show];
  document.querySelector('.rows [data-go="guests"]').textContent = settings.reach === 'here' ? 'Invite guests' : 'Change';
  document.querySelector('.rows [data-go="speech"]').textContent = settings.speech === 'none' ? 'Set up' : 'Change';
  document.querySelector('.rows [data-go="ai"]').textContent = settings.aiTools ? 'Change' : 'Set up';

  $('just-me').hidden = $('relay-link').hidden = settings.reach === 'here';
  $('temporary').textContent = settings.reach === 'temporary' ? 'Get a new address' : 'Get a temporary address';
  for (const b of all('#temporary, #again, form .primary, #ai-on, #ai-off, #just-me')) b.disabled = busy;

  const token = field('tunnelToken').value;
  const wrong = token && !isToken(token);
  $('token-says').className = wrong ? 'hint' : state.line === 'ok' ? 'good' : 'hint';
  $('token-says').textContent = wrong ? (token.includes('*') ? 'Part of that is hidden by stars. Use the copy button at the end of Cloudflare’s box, which copies all of it.'
    : 'That does not look like Cloudflare’s command. Use the copy button at the end of the box, then paste it here.')
    : {
      connecting: 'Connecting to Cloudflare. This takes a few seconds.',
      slow: 'Still trying to connect. Check this Mac’s internet connection. Some office networks block it.',
      ok: 'Connected. Go back to Cloudflare’s page, where Continue now works. Select it, then come back here and select Next.',
      refused: 'Cloudflare did not accept that command. Copy it again, and check that it is from the tunnel you are making now.',
      stopped: 'The connection to Cloudflare stopped. Paste the command again.',
    }[state.line] ?? (has.tunnelToken ? 'Saved already. Leave this empty to keep it.' : '');

  const ok = state.reach === 'ok';
  const checking = busy || (on && state.reach === 'checking');
  $('check-title').textContent = checking ? 'Checking your address' : ok ? 'Your address works' : 'Not working yet';
  $('check-text').textContent = checking ? 'This can take a minute with a new address.' : ok ? `Guests can join at ${state.address}. Name a session in Chrome, and send its link.`
    : on ? state.reach : 'The studio is off, so there is nothing to check.';
  $('again').hidden = checking || ok;
  $('finished').hidden = !ok;

  for (const el of all('#speech [data-for]')) el.hidden = !el.dataset.for.split(',').includes(chosen());
  for (const k of SECRETS) field(k).placeholder = has[k] ? 'Saved' : '';

  $('ai-needs').textContent = [
    settings.reach === 'here' && 'The Claude and ChatGPT apps can only reach a studio with a web address, so invite guests first. Tools that run on this Mac work without one.',
    settings.speech === 'none' && 'To edit by chatting, set up transcripts too.',
  ].filter(Boolean).join(' ');
  $('ai-needs').hidden = !$('ai-needs').textContent;
  $('ai-on').hidden = settings.aiTools;
  $('ai-off').hidden = !settings.aiTools;
  $('ai-connect').hidden = !settings.aiTools || !on;
  $('recordings').textContent = settings.recordings;
}

/** Saves some settings. The studio restarts by itself if it is on, or if asked to start. */
async function change(settings, { secrets = {}, start = false } = {}) {
  const done = await ask('change', { settings, secrets, start });
  if (done) for (const k of Object.keys(secrets)) field(k).value = '';
  return done;
}

for (const b of all('[data-go]')) b.addEventListener('click', () => go(b.dataset.go));
for (const b of all('[data-guide]')) b.addEventListener('click', () => ask('guide', b.dataset.guide));
document.addEventListener('input', () => draw());
for (const f of all('form')) f.addEventListener('submit', (e) => e.preventDefault());

$('begin').onclick = () => { go('first'); void ask('begin'); };
$('first-open').onclick = () => ask(state.phase === 'on' ? 'open' : 'begin');
for (const id of ['skip', 'first-done']) $(id).onclick = async () => { await ask('begun'); go('home'); };
$('find-update').onclick = () => ask('find-update');
$('update-now').onclick = () => ask('update');
$('start').onclick = () => ask('start');
$('stop').onclick = () => ask('stop');
$('open').onclick = () => ask('open');

$('temporary').onclick = async () => { if (await change({ reach: 'temporary' }, { start: true })) go('home'); };
$('just-me').onclick = async () => { if (await change({ reach: 'here' })) go('home'); };
let pasted = '';
field('tunnelToken').addEventListener('input', () => {
  const typed = field('tunnelToken').value;
  if (!isToken(typed) || typed === pasted) return;
  pasted = typed;
  void ask('keep-token', typed);
});
$('own-2').onsubmit = () => {
  const typed = field('tunnelToken').value;
  if (typed ? !isToken(typed) : !state.has.tunnelToken) return field('tunnelToken').focus();
  field('tunnelToken').value = pasted = '';
  go('own-3');
};
$('copy-url').onclick = async () => { await ask('copy', 'service'); $('copy-url').textContent = 'Copied'; };
$('own-3').onsubmit = async () => { if (await change({ reach: 'own', address: field('address').value }, { start: true })) go('own-4'); };
$('again').onclick = () => ask(state.phase === 'on' ? 'check' : 'start');
$('relay').onsubmit = async () => { if (await change({ relayKeyId: field('relayKeyId').value }, { secrets: { relayToken: field('relayToken').value } })) go('home'); };
$('speech').onsubmit = async () => {
  const speech = chosen();
  const settings = { speech, language: field('language').value, ...(speech === 'server' && { speechServer: field('speechServer').value, speechModel: field('speechModel').value }) };
  if (await change(settings, { secrets: { speechKey: field('speechKey').value } })) go('home');
};
$('ai-on').onclick = () => change({ aiTools: true });
$('ai-off').onclick = () => change({ aiTools: false });
$('ai-connect').onclick = () => ask('open', 'connect');
$('choose').onclick = async () => {
  const folder = await ask('choose-folder');
  if (folder) await change({ recordings: folder });
};
$('folder-back').onclick = () => go(state.settings.begun ? 'home' : 'welcome');

window.studio.onState((s) => { state = s; draw(); });
state = await ask('state');
go(state.settings.begun ? 'home' : 'welcome');
