// housetandem.com/signin?r=<id>: sign in with House Tandem (issue #90).
//
// Every game sends people here with a request it began (Tandemonium worker/accounts/house.js).
// This page signs in to itself with the login they pick, then passes that on: back to the
// game's page, or to a TV after they type the 4-letter code its screen shows.
import { IdentityClient, loginPictures } from '../lib/identity/client.js';
import '../lib/identity/elements/uf-signin.js';

const API = window.HT_API || 'https://api.housetandem.com';
// What each place is called in "Sign in to …".
const PLACES = {
  'https://tandemonium.housetandem.com': 'play Tandemonium',
  'https://party.housetandem.com': 'play Tandem Party',
  'https://dice.housetandem.com': 'play 7, 11, Doubles',
  'https://coins.housetandem.com': 'play Carnival Dozer',
  'https://roulette.housetandem.com': 'play Roulette',
  'https://lab.housetandem.com': 'play Carnival Saber',
  'https://workshop.housetandem.com': 'use the Workshop',
  'https://dashboard.housetandem.com': 'see the dashboard',
};
const FRESH_S = 3500;   // the service passes on a sign-in from the last hour

// The page's first script took any ht_* value off the address; the client finishes with it.
const captured = window.__htBack || null;
delete window.__htBack;
const pageLoc = captured ? { origin: location.origin, pathname: location.pathname, search: location.search, hash: captured.hash, assign: (u) => location.assign(u) } : undefined;
const pageHist = captured ? { replaceState(_s, _t, url) { const u = new URL(url, location.href); pageLoc.search = u.search; pageLoc.hash = u.hash; } } : undefined;
// No "switch to this account?" here: they just picked it, and a result only works in the browser that began it.
const client = new IdentityClient({ apiBase: API, forgetOn401: true, confirmSwitch: () => true, location: pageLoc, history: pageHist });
if (client.token && client.tokenExpired()) client.signOut();

const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('r') || '';
const buttons = $('signin-buttons');
let ask = null;   // { mode: 'redirect', site } or { mode: 'device', asker }

function show(stage) {
  for (const el of ['signin-wait', 'signin-pick', 'signin-code', 'signin-end']) $(el).hidden = el !== stage;
}
function end(title, text) {
  $('signin-end-title').textContent = title;
  $('signin-end-text').textContent = text;
  show('signin-end');
}
const gone = () => end('This sign-in has expired', 'Go back to the game and choose Sign in again.');
const offline = () => end('We can’t be reached right now', 'Check your connection, then reload this page.');
const post = (path, body, auth = false) => client.api(path, { method: 'POST', body: { id, ...body }, auth }).catch(() => null);

/** The name and picture to show: both from the account's first linked login (Discord, Steam, itch.io), as the games do. */
function me() {
  const u = client.user || {};
  const first = loginPictures(u)[0] || {};
  return { name: first.name || u.name || 'you', avatar: first.avatar || '' };
}

/** Signed in here lately enough to pass on without signing in again? */
function fresh() {
  const c = client.claims();
  return !!(client.isSignedIn() && c && !c.dev && c.auth_time > Date.now() / 1000 - FRESH_S);
}

function pick(error = '') {
  const known = fresh();
  $('signin-me').hidden = !known;
  if (known) {
    const { name, avatar } = me();
    $('signin-name').textContent = name;
    const face = $('signin-face');
    face.hidden = !avatar;
    if (avatar) face.src = avatar;
  }
  $('signin-continue').disabled = false;
  buttons.error = error;
  show('signin-pick');
}

/** Pass the sign-in on. */
async function finish() {
  show('signin-wait');
  const r = await post('/auth/house/finish', {}, true);
  if (!r) return offline();
  if (r.status === 410) return gone();
  if (r.status === 401) return pick(r.data.code === 'fresh_signin' ? '' : 'Please sign in again.');
  if (!r.ok) return pick(r.data.error || 'Sign-in isn’t working right now. Try again in a minute.');
  if (r.data.to) { location.replace(r.data.to); return; }   // (Back from the game skips this page)
  $('signin-code-name').textContent = me().name;
  show('signin-code');
  $('signin-code-input').focus();
}

buttons.addEventListener('uf-signin', async (e) => {
  const provider = e.detail.provider;
  buttons.busy = provider;
  try {
    // (Discord may come back in a new tab on a phone, so its value is kept for the browser)
    await client.signInRedirect(provider, { anyTab: true });
  } catch (err) { buttons.error = 'That sign-in isn’t working right now. Try another, or try again in a minute.'; }
});
$('signin-continue').addEventListener('click', () => { $('signin-continue').disabled = true; finish(); });

$('signin-code').addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = $('signin-code-input').value.trim();
  const say = (text) => { $('signin-code-error').textContent = text; $('signin-code-error').hidden = !text; };
  if (code.length !== 4) return say('The code has 4 letters or numbers.');
  say('');
  $('signin-code-go').disabled = true;
  const r = await post('/auth/house/finish', { code }, true);
  $('signin-code-go').disabled = false;
  if (!r) return say('We can’t be reached right now. Check your connection and try again.');
  if (r.data.done) return end('You’re in!', `The game’s screen is signed in as ${r.data.name}. You can close this page.`);
  if (r.data.code === 'wrong_code') { say(r.data.error); $('signin-code-input').select(); return; }
  if (r.status === 410) return end('That didn’t work', r.data.error || 'Start again on the game’s screen.');
  if (r.status === 401) return pick('Please sign in again.');
  say(r.data.error || 'That isn’t working right now. Try again in a minute.');
});
$('signin-code-no').addEventListener('click', async () => {
  show('signin-wait');
  await post('/auth/house/finish', { cancel: true }, true);
  end('Cancelled', 'Nothing was signed in. You can close this page.');
});

// Back from a login page with the browser's Back button: the page is as it was left, so wake it up.
addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });

async function start() {
  if (!id) { location.replace('account.html'); return; }
  const back = await client.resume().catch(() => ({ error: 'offline' }));
  const info = await post('/auth/house/info', {});
  if (!info) return offline();
  if (!info.ok) return gone();
  ask = info.data;
  const place = ask.mode === 'redirect' && PLACES[ask.site];
  $('signin-title').textContent = ask.mode === 'device' ? 'Sign in on the game’s screen' : place ? `Sign in to ${place}` : 'Sign in with House Tandem';
  if (ask.mode === 'device' && ask.asker) {
    for (const el of document.querySelectorAll('.signin-asker')) {
      el.textContent = `Asked for by ${ask.asker.kind}${ask.asker.place ? ` near ${ask.asker.place}` : ''}.`;
      el.hidden = false;
    }
  }
  if (back && back.signedIn) return finish();
  if (client.isSignedIn()) await client.refresh().catch(() => null);   // signed out everywhere, or a new name
  pick(back && back.error ? (back.error === 'offline' ? 'You seem to be offline. Try again.' : back.error) : '');
}
start();
