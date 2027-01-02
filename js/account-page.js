// account.html: sign in with Discord, Steam or itch.io, then the account's linked sign-ins (with a
// Link button for the missing one) and its record in every game. Needs js/ht-account.js first
// (both are modules, run in order). The logins, the notices and the combine question are
// the shared elements from @usersfirst/identity (lib/identity).
(function () {
  var A = window.HTAccount;
  var $ = function (id) { return document.getElementById(id); };

  function fmtTime(ms) {
    if (!ms) return '–';
    var s = Math.round(ms / 1000);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }
  /** Seconds played → "3 h 12 m", "45 m", "under a minute"; null when never reported. */
  function fmtPlayed(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    if (!sec) return null;
    if (sec < 60) return 'under a minute';
    var m = Math.floor(sec / 60), h = Math.floor(m / 60);
    if (!h) return m + ' m';
    return m % 60 && h < 100 ? h + ' h ' + (m % 60) + ' m' : h + ' h';
  }

  /** An ISO time → "today", "yesterday", "5 days ago", or a date (local calendar days). */
  function fmtAgo(iso, now) {
    var t = iso ? new Date(iso) : null;
    if (!t || isNaN(t)) return null;
    now = now || new Date();
    var day = function (d) { return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5; };
    var n = day(now) - day(t);
    if (n <= 0) return 'today';
    if (n === 1) return 'yesterday';
    if (n < 7) return n + ' days ago';
    var opts = { month: 'short', day: 'numeric' };
    if (t.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return t.toLocaleDateString(undefined, opts);
  }

  /** Metres → "850 m" or "12.3 km". */
  function fmtDistance(m) {
    m = Number(m) || 0;
    if (m < 1000) return Math.round(m) + ' m';
    return (m / 1000).toLocaleString(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' km';
  }

  /** A card's "Time played · Last played" row (ids <game>-play, -time, -last); hidden when the API has no playtime. */
  function renderPlay(game, playtime) {
    var row = $(game + '-play');
    if (!row) return;
    var played = playtime && fmtPlayed(playtime.seconds);
    var last = playtime && fmtAgo(playtime.lastPlayed);
    $(game + '-time').parentNode.hidden = !played;
    $(game + '-last').parentNode.hidden = !last;
    $(game + '-time').textContent = played || '';
    $(game + '-last').textContent = last || '';
    if (last && playtime.lastPlayed) $(game + '-last').title = new Date(playtime.lastPlayed).toLocaleString();
    row.hidden = !played && !last;
  }


  /** Start a sign-in or link from a button; show what went wrong if it can't start. */
  function go(btn, start) {
    var err = A.signedIn ? $('account-link-error') : $('account-error');
    btn.disabled = true;
    err.hidden = true;
    start().catch(function (e) {
      btn.disabled = false;
      if (e.fresh) { showFresh(e.provider); return; }
      err.textContent = e.message;
      err.hidden = false;
    });
  }

  var NAME = { discord: 'Discord', steam: 'Steam', itch: 'itch.io', google: 'Google' };

  /**
   * "Confirm it's you": linking, undoing and deleting need a sign-in from the last 10 minutes.
   * Sign in again with a sign-in this account already has; back here, a link starts by itself
   * (HTAccount.afterSignIn). With no `target`, the player repeats what they were doing.
   */
  function showFresh(target) {
    var ids = (A.user && A.user.identities) || {};
    var again = ids.discord ? 'discord' : ids.steam ? 'steam' : ids.itch ? 'itch' : 'discord';
    var btn = $('account-fresh-btn');
    btn.textContent = 'Sign in again with ' + NAME[again];
    btn.className = 'btn account-discord-small ' + (again === 'steam' ? 'account-playtest' : again === 'itch' ? 'account-itch-signin' : 'account-discord');
    btn.onclick = function () { go(btn, function () { return A.signInAgain(again, target ? 'link:' + target : undefined); }); };
    $('account-fresh').hidden = false;
    $('account-fresh').scrollIntoView({ block: 'center' });
  }

  function say(text) {
    var ok = $('account-link-ok');
    ok.textContent = text || '';
    ok.hidden = !text;
  }
  function sayError(text) {
    var err = $('account-link-error');
    err.textContent = text || '';
    err.hidden = !text;
  }

  /** Back from a link whose sign-in already has its own account: show both, and the player chooses. */
  function showCombine(res) {
    var dlg = $('account-combine-dialog');
    var q = $('combine-question');
    q.question = { provider: res.provider, other: res.other, into: res.into };
    var decided = false;
    var finish = function (ok) {
      if (decided) return;
      decided = true;
      q.busy = true;
      A.combine(res.id, ok).then(function (d) {
        if (dlg.open) dlg.close();
        if (d.status === 'combined') {
          say('Combined. Both sign-ins now open this account.');
          render(null);
          A.refresh().then(function (me) { lastMe = me; render(me); renderGames(); loadNotices(); });
        } else say('Nothing was changed.');
      }).catch(function (e) {
        if (dlg.open) dlg.close();
        sayError(e.message);
      });
    };
    q.addEventListener('uf-combine', function (e) { finish(e.detail.ok === true); }, { once: true });
    dlg.addEventListener('close', function () { finish(false); }, { once: true });   // Esc
    dlg.showModal();
  }

  /** "Recent changes": links and combines from the last 7 days, each with its undo. */
  function loadNotices() {
    A.notices().then(function (list) {
      var box = $('account-notices');
      var ul = $('account-notice-list');
      ul.replaceChildren();
      box.hidden = !list.length;
      list.forEach(function (n) {
        var item = document.createElement('uf-account-notice');
        item.notice = n;
        item.addEventListener('uf-notice-undo', function () {
          item.busy = true;
          A.undoNotice(n.id).then(function (d) {
            if (d.signed_out) {
              render(null);
              $('account-error').textContent = n.kind === 'combine'
                ? 'Separated. Each account has its own rides and badges again. Sign in with the one you want.'
                : 'Removed. Sign in with the account you want.';
              $('account-error').hidden = false;
              return;
            }
            say(n.kind === 'combine' ? 'Separated. Each account has its own rides and badges again.' : 'Removed.');
            A.refresh().then(function (me) { lastMe = me; render(me); renderGames(); loadNotices(); });
          }).catch(function (e) {
            item.busy = false;
            if (e.fresh) { showFresh(); return; }
            item.error = e.message;
          });
        });
        item.addEventListener('uf-notice-ok', function () { item.busy = true; A.noticeSeen(n.id).then(loadNotices); });
        ul.appendChild(item);
      });
    });
  }

  var lastMe = null;

  /**
   * The House Tandem games with achievements. Each publishes its own list at
   * `defs` ({ achievements: [{ id, name, description, icon, group }] }); the
   * account's progress comes from /me/games under `game`. A card stays hidden
   * until its list loads.
   */
  var GAMES = [
    { game: 'dice', title: '7, 11, Doubles', img: 'images/games/dice.jpg', url: 'https://dice.housetandem.com',
      defs: 'https://dice.housetandem.com/api/achievements', icon: '🎲', stats: [['rolls', 'rolls'], ['wins', 'wins']] },
    { game: 'coins', title: 'Carnival Dozer', img: 'images/games/coinpusher.jpg', url: 'https://coins.housetandem.com',
      defs: 'https://coins.housetandem.com/api/achievements', icon: '🪙', stats: [['games', 'games'], ['coinsWon', 'coins won']] },
    { game: 'roulette', title: 'Roulette', img: 'images/games/roulette.jpg', url: 'https://roulette.housetandem.com',
      defs: 'https://roulette.housetandem.com/api/achievements', icon: '🎡', stats: [['games', 'games'], ['wins', 'wins'], ['spins', 'spins'], ['bestChips', 'most chips']] },
    { game: 'saber', title: 'Carnival Saber', img: 'images/games/carnival-saber.jpg', url: 'https://lab.housetandem.com/overlay/blade',
      defs: 'https://api.housetandem.com/games/saber/achievements', icon: '⚔️', stats: [['trainings', 'trainings'], ['targets', 'targets sliced'], ['bestScore', 'best score']] },
    { game: 'tandem_who', title: 'Tandem Who?', img: 'images/games/tandem-who.jpg', url: 'https://party.housetandem.com',
      defs: 'https://party.housetandem.com/api/achievements', icon: '🤖', stats: [['games', 'games'], ['wins', 'wins'], ['bestScore', 'best score'],
        ['favouriteVotes', 'favourite votes'], ['robotsSpotted', 'robots spotted'], ['mistakenForRobot', 'times taken for a robot'],
        ['gamesAboveRobots', 'games above the robots'], ['gamesAcrossTvs', 'games across TVs'], ['themes', 'themes played']] },
    { game: 'tandem_know_me', title: 'Tandem Know Me?', img: 'images/games/tandem-know-me.jpg', url: 'https://party.housetandem.com',
      defs: 'https://party.housetandem.com/api/achievements?game=tandem_know_me', icon: '🔮', stats: [['games', 'games'], ['wins', 'wins'],
        ['bestScore', 'best score'], ['wholeOrders', 'whole orders guessed'], ['timesRead', 'times yours was guessed']] },
    { game: 'tandem_sketch', title: 'Tandem Sketch?', img: 'images/games/tandem-sketch.jpg', url: 'https://party.housetandem.com',
      defs: 'https://party.housetandem.com/api/achievements?game=tandem_sketch', icon: '✏️', stats: [['games', 'games'], ['wins', 'wins'],
        ['bestScore', 'best score'], ['realFound', 'real captions found'], ['playersFooled', 'players fooled'], ['drawingsKnown', 'players who knew your drawings']] },
    { game: 'tandem_duh', title: 'Tandem Duh?', img: 'images/games/tandem-duh.jpg', url: 'https://party.housetandem.com',
      defs: 'https://party.housetandem.com/api/achievements?game=tandem_duh', icon: '🤦', stats: [['games', 'games'], ['wins', 'wins'],
        ['rightAnswers', 'right answers'], ['wrongAnswers', 'duh moments'], ['bestStreak', 'right in a row']] },
  ];

  /** "streaks" → "Streaks" (a game's group id as a section title). */
  function titleOf(group) { return String(group).replace(/[_-]+/g, ' ').replace(/^./, function (c) { return c.toUpperCase(); }); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  /** A game's card (hidden until filled) and its sheet. Ids: account-<game>, <game>-ach, <game>-ach-open, <game>-ach-sheet, <game>-<stat>. */
  function buildCard(g) {
    var card = el('div', 'account-game');
    card.id = 'account-' + g.game;
    card.hidden = true;
    var head = el('div', 'account-game-head');
    var img = el('img');
    img.src = g.img; img.alt = ''; img.width = 96; img.height = 54;
    var titles = el('div');
    var play = el('a', null, 'Play in browser \u2192');
    play.href = g.url;
    play.setAttribute('data-ht', 'play:' + g.game + '_account');
    titles.appendChild(el('h2', null, g.title));
    titles.appendChild(play);
    head.appendChild(img);
    head.appendChild(titles);
    var playRow = el('dl', 'account-play');
    playRow.id = g.game + '-play';
    playRow.hidden = true;
    [['time', 'Time played'], ['last', 'Last played']].forEach(function (p) {
      var row = el('div');
      var dd = el('dd');
      dd.id = g.game + '-' + p[0];
      row.appendChild(el('dt', null, p[1]));
      row.appendChild(dd);
      playRow.appendChild(row);
    });
    var open = el('button', 'account-ach-open');
    open.type = 'button';
    open.id = g.game + '-ach-open';
    open.setAttribute('aria-haspopup', 'dialog');
    var count = el('b', null, '0/0');
    count.id = g.game + '-ach';
    open.appendChild(count);
    open.appendChild(el('span', null, 'achievements'));
    open.appendChild(el('span', 'account-ach-see', 'See all \u203a'));
    var stats = el('div', 'account-stats account-stats-small' + (g.stats.length > 5 ? ' account-stats-many' : ''));
    g.stats.forEach(function (s) {
      var cell = el('div');
      var b = el('b', null, '0');
      b.id = g.game + '-' + s[0];
      cell.appendChild(b);
      cell.appendChild(el('span', null, s[1]));
      stats.appendChild(cell);
    });
    card.appendChild(head);
    card.appendChild(playRow);
    card.appendChild(open);
    card.appendChild(stats);
    $('account-games').appendChild(card);
    var sheet = document.createElement('uf-achievement-sheet');
    sheet.id = g.game + '-ach-sheet';
    sheet.setAttribute('heading', g.title);
    $('account-sheets').appendChild(sheet);
    open.addEventListener('click', function () { sheet.show(); });
  }

  /** A stat as a number: a list (themes played) counts its entries. */
  function statNumber(v) { return Array.isArray(v) ? v.length : Number(v) || 0; }

  /**
   * A game's card: "2/22" achievements and its stats. Tapping the count opens
   * the full list (uf-achievement-sheet), and each badge its card.
   */
  function renderGame(g, gamesP) {
    var defsP = fetch(g.defs).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    Promise.all([defsP, gamesP]).then(function (res) {
      var raw = res[0];
      var defs = Array.isArray(raw) ? raw : (raw && raw.achievements) || [];
      if (!defs.length) return;
      var mine = (res[1] && res[1][g.game]) || { earned: [], stats: {} };
      var have = {};
      (mine.earned || []).forEach(function (e) { have[e.id] = e.earnedAt || true; });
      var stats = mine.stats || {};
      g.stats.forEach(function (s) { $(g.game + '-' + s[0]).textContent = statNumber(stats[s[0]]).toLocaleString(); });
      renderPlay(g.game, mine.playtime);
      var count = $(g.game + '-ach');
      count.textContent = defs.filter(function (d) { return have[d.id]; }).length + '/' + defs.length;
      var groups = [];
      defs.forEach(function (d) { if (d.group && groups.indexOf(d.group) < 0) groups.push(d.group); });
      var sheet = $(g.game + '-ach-sheet');
      sheet.sections = groups.map(function (gr) { return { id: gr, title: titleOf(gr) }; });
      sheet.achievements = defs.map(function (d) {
        var at = have[d.id];
        return { id: d.id, name: d.name, description: d.description || '', icon: d.icon || g.icon, section: d.group || undefined,
          earned: !!at, earnedAt: typeof at === 'string' ? at : null };
      });
      $(g.game + '-ach-open').setAttribute('aria-label', count.textContent + ' achievements. See all');
      $('account-' + g.game).hidden = false;
    });
  }

  /** Tandemonium publishes its list like the other games, with sections, hidden ones and renamed ids. */
  var TANDEMONIUM_DEFS = 'https://tandemonium.housetandem.com/achievements.json';

  /**
   * Tandemonium's achievements open the same sheet as the other games'. A hidden one
   * shows as ??? until the account has earned it. Until the list loads (or if it can't),
   * the card keeps its plain count.
   */
  function renderTandemoniumAchievements(gamesP) {
    var defsP = fetch(TANDEMONIUM_DEFS).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; });
    Promise.all([defsP, gamesP]).then(function (res) {
      var raw = res[0];
      var defs = (raw && raw.achievements) || [];
      if (!defs.length) return;
      var renamed = (raw && raw.renamed) || {};
      var mine = (res[1] && res[1].tandemonium) || { earned: [] };
      var have = {};
      (mine.earned || []).forEach(function (e) {
        var id = renamed[e.id] || e.id;
        var at = e.earnedAt || true;
        // Earned under both the old id and the new one: the earlier date.
        if (!have[id] || (typeof at === 'string' && (have[id] === true || at < have[id]))) have[id] = at;
      });
      var sheet = $('tandemonium-ach-sheet');
      sheet.sections = (raw.sections || []).map(function (s) { return { id: s.id, title: s.title }; });
      sheet.achievements = defs.map(function (d) {
        var at = have[d.id];
        var secret = !!d.hidden && !at;
        return { id: d.id, name: secret ? '???' : d.name, description: secret ? 'A hidden achievement' : (d.description || ''),
          icon: secret ? '❔' : (d.icon || '🚲'), section: d.group || undefined, secret: secret,
          earned: !!at, earnedAt: typeof at === 'string' ? at : null };
      });
      var count = defs.filter(function (d) { return have[d.id]; }).length + '/' + defs.length;
      $('stat-ach').textContent = count;
      var open = $('tandemonium-ach-open');
      open.disabled = false;
      open.classList.remove('account-ach-static');
      open.setAttribute('aria-label', count + ' achievements. See all');
      $('tandemonium-ach-see').hidden = false;
    });
  }

  /**
   * Tandemonium's card from /me/games: time played, distance, rides and days
   * ridden from the game's lifetime stats. An older API has no `tandemonium`
   * key; then the card keeps the /me numbers (rides, best, achievements).
   */
  function renderTandemonium(games) {
    var t = games && games.tandemonium;
    renderPlay('tandemonium', t && t.playtime);
    renderPlaytestDone(t);
    var stats = (t && t.stats) || {};
    var dist = Number(stats.cumulativeDistance) || 0;
    $('stat-distance').textContent = fmtDistance(dist);
    $('stat-distance-cell').hidden = !dist;
    var days = Number(stats.days) || 0;
    $('stat-days').textContent = days.toLocaleString();
    $('stat-days-cell').hidden = !days;
    var rides = Number(stats.rides) || 0;
    if (rides > (Number($('stat-rides').getAttribute('data-n')) || 0)) {
      $('stat-rides').textContent = rides.toLocaleString();
      $('stat-rides').setAttribute('data-n', rides);
    }
  }

  /** "4 h 10 m played across 3 games": all the account's time, once any game reports it. */
  function renderSummary(games) {
    var total = 0, n = 0;
    Object.keys(games || {}).forEach(function (k) {
      var s = Number(games[k] && games[k].playtime && games[k].playtime.seconds) || 0;
      if (s > 0) { total += s; n++; }
    });
    var line = $('account-summary');
    line.hidden = !total;
    line.textContent = total ? fmtPlayed(total) + ' played' + (n > 1 ? ' across ' + n + ' games' : '') : '';
  }

  // Gameplay analytics: the account's one answer, for every House Tandem game.
  var consentVersion = null;
  function renderAnalytics() {
    var box = $('account-analytics');
    box.hidden = true;
    A.analyticsConsent().then(function (c) {
      if (!c || !A.user) return;
      consentVersion = c.version;
      // Shown once there is an answer to change, or where players are asked for one.
      if (!c.consent && !c.required) return;
      $('account-analytics-on').checked = !!(c.consent && c.consent.choice === 'accept');
      box.hidden = false;
    });
  }

  function renderGames() {
    var gamesP = A.games().catch(function () { return {}; });
    gamesP.then(function (games) { renderTandemonium(games); renderSummary(games); });
    renderTandemoniumAchievements(gamesP);
    GAMES.forEach(function (g) { renderGame(g, gamesP); });
  }
  var serverState = null;

  // Step 3's "Say hello" opens #welcome in Discord (the app on a phone). Empty: the server's default channel.
  var HELLO_URL = 'https://discord.com/channels/1560085412838379560/1560085413719187517';   // #welcome

  /** Step 4, the House Tandem Discord: a member tick (+ a button into the server), or the invite. */
  function checkServer() {
    A.discordMembership().then(function (d) {
      var step = $('step-server');
      // Always shown: without Discord linked, or if the check fails (null), it offers the invite.
      if (!d || !d.linked) d = { member: false, said_hello: null };
      serverState = d.member;
      if (d.invite) $('account-server-join').href = d.invite;
      if (HELLO_URL || d.server_url) $('account-server-open').href = HELLO_URL || d.server_url;
      // Step 3 is done once they've posted in #welcome (the worker's said_hello); joined alone isn't.
      var hello = d.member === true && d.said_hello === true;
      $('account-server-member').hidden = d.member !== true || hello;
      $('account-server-hello').hidden = !hello;
      $('account-server-open').hidden = d.member !== true;
      $('account-server-open-label').textContent = hello ? 'Come hang out in Discord' : 'Come say hi in Discord';
      $('account-server-join').hidden = d.member === true;
      step.classList.toggle('done', d.said_hello === null ? d.member === true : hello);
      step.hidden = false;
    }).catch(function () {});
  }

  // ── Step 2: the Tandemonium playtest on Steam ──
  // The Steam link carries this visit's UTM tags (housetandem.com/tt → ?utm_source=tiktok…) so
  // Steamworks' UTM report still credits the post. Steam can't tell us the request was made,
  // so the step only remembers that the page was opened.
  var STEAM_APP = 'https://store.steampowered.com/app/4482940/';
  var K_PLAYTEST = 'ht_playtest_opened';
  function playtestUrl() {
    var here = new URLSearchParams(location.search);
    var u = new URL(STEAM_APP);
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].forEach(function (k) {
      var v = here.get(k);
      if (v) u.searchParams.set(k, v.slice(0, 40));
    });
    if (!u.searchParams.has('utm_source')) u.searchParams.set('utm_source', 'housetandem');
    if (!u.searchParams.has('utm_medium')) u.searchParams.set('utm_medium', 'account');
    if (!u.searchParams.has('utm_campaign')) u.searchParams.set('utm_campaign', 'playtest');
    return u.toString();
  }
  /** Step 2 is done once the account has played the Steam build (the worker's steamPlayed; web play doesn't count). */
  function renderPlaytestDone(t) {
    var playing = !!(t && t.steamPlayed);
    $('playtest-done').hidden = !playing;
    $('step-playtest').classList.toggle('done', playing);
    $('playtest-label').textContent = playing ? 'Play Tandemonium on Steam' : 'Join the free playtest on Steam';
    $('playtest-hint').hidden = playing;
  }
  function playtestOpened() { try { return localStorage.getItem(K_PLAYTEST) === '1'; } catch (e) { return false; } }
  function renderPlaytest() {
    var opened = playtestOpened();
    var hint = $('playtest-hint');
    if (hint) hint.innerHTML = opened
      ? '&#10003; Steam page opened. If you haven’t yet, choose <b>Request Access</b> there.'
      : 'On the Steam page, choose <b>Request Access</b>.';
  }
  function wirePlaytest() {
    var href = playtestUrl();
    Array.prototype.forEach.call(document.querySelectorAll('.js-playtest'), function (a) {
      a.href = href;
      a.addEventListener('click', function () {
        try { localStorage.setItem(K_PLAYTEST, '1'); } catch (e) {}
        renderPlaytest();
      });
    });
    renderPlaytest();
  }

  // ── Step 1: Sign in with Discord as a plain discord.com link ──
  // Made ahead of the tap: a tap on a discord.com link can open the Discord app on a phone
  // (already signed in there). Without a fresh link, the tap falls back to the usual redirect.
  var UA = navigator.userAgent || '';
  var MOBILE = /iPhone|iPad|iPod|Android/i.test(UA);
  // TikTok, Instagram and Facebook open links in their own browser, where Discord's web login is least likely to work.
  var IN_APP = /musical_ly|BytedanceWebview|TikTok|Instagram|FBAN|FBAV/i.test(UA);

  function wireDiscordButton() {
    var btn = $('account-discord-btn');
    var ready = function () { if (!A.signedIn) A.prepareDiscordLink().then(function (url) { if (url) btn.href = url; }); };
    ready();
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && !A.signedIn && !A.freshDiscordLink()) ready();
    });
    // Permissions switches: ask Discord for exactly what's ticked; step 3 offers the invite when the join is off.
    var boxes = document.querySelectorAll('.js-scope');
    var onScopes = function () {
      var picked = Array.prototype.filter.call(boxes, function (b) { return b.checked; }).map(function (b) { return b.value; });
      A.setDiscordScopes(picked);
      var join = picked.indexOf('guilds.join') >= 0;
      $('step2-auto').hidden = !join;
      $('step2-invite').hidden = join; $('step4-label').textContent = join ? 'Come say hi in Discord' : 'Join our Discord and say hi';
      btn.href = 'account.html';
      ready();
    };
    Array.prototype.forEach.call(boxes, function (b) { b.addEventListener('change', onScopes); });
    // On a phone, Discord opens in a new tab (or the Discord app) so this page stays put. If the
    // person comes back here still signed out, Discord's web login most likely went blank: show the
    // card that opens the server in the Discord app instead. A sign-in that finishes in the other tab
    // lands in localStorage, and this tab picks it up.
    if (MOBILE) { btn.target = '_blank'; btn.rel = 'noopener'; }
    if (IN_APP) $('discord-inapp').hidden = false;
    var started = 0;
    var track = function (name, props) { if (window.HT) window.HT.track(name, Object.assign({ mobile: MOBILE, in_app: IN_APP }, props || {})); };
    var stuck = function () {
      if (!started || A.signedIn) return;
      if (Date.now() - started < 1500) return;   // the tap itself hides the page for a moment
      started = 0;
      $('discord-trouble').hidden = false;
      $('discord-note').hidden = true;
      $('discord-trouble').scrollIntoView({ block: 'center' });
      track('signin_discord_stuck');
    };
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') stuck(); });
    window.addEventListener('pageshow', function (e) { if (e.persisted) stuck(); });   // back button to a cached page
    window.addEventListener('storage', function (e) { if (e.key === 'ht_auth_token' && e.newValue) location.reload(); });
    $('discord-trouble-retry').addEventListener('click', function () { $('discord-trouble').hidden = true; btn.click(); });

    btn.addEventListener('click', function (e) {
      var url = A.freshDiscordLink();
      started = Date.now();
      track('signin_discord_click', { direct: !!url });
      if (url) { btn.href = url; return; }   // let the tap follow Discord's own link
      e.preventDefault();
      go(btn, A.signInWithDiscord);
    });
    A.ready.then(function () { if (A.cameBack && A.signedIn) track('signin_discord_done', { server: A.serverJoin }); });
  }

  function render(me) {
    var user = A.user;
    $('account-signin').hidden = !!user;
    $('account-profile').hidden = !user;
    if (!user) return;
    renderAnalytics();

    // One line per linked account: platform icon, name, picture; a Link button for a missing one.
    var card = $('account-identities');
    card.busy = '';
    card.user = user;
    var ids = user.identities || {};
    $('account-link-note').hidden = !!(ids.steam && ids.discord);
    $('step-signin-done').hidden = !ids.discord;
    $('step-signin-link').hidden = !!ids.discord;
    $('step-signin').classList.toggle('done', !!ids.discord);
    $('step-steam-done').hidden = !ids.steam;
    $('step-steam-link').hidden = !!ids.steam;
    $('step-steam-hint').hidden = !!ids.steam;
    if (!ids.steam && A.steamHasAccount) {
      $('step-steam-hint').textContent = 'Your Steam already has its own House Tandem account. Choose Sign in with Steam to see both and combine them.';
    }
    $('step-steam').classList.toggle('done', !!ids.steam);

    if (me) {
      var best = (me.bestScores || []);
      var rides = best.reduce(function (n, b) { return n + (b.rides || 0); }, 0);
      var grandma = best.filter(function (b) { return b.level_id === 'grandma'; })[0];
      $('stat-rides').textContent = rides.toLocaleString();
      $('stat-rides').setAttribute('data-n', rides);
      $('stat-ach').textContent = (me.achievements || []).length + '/100';
      $('stat-best').textContent = grandma ? fmtTime(grandma.best_time) : '–';
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    GAMES.forEach(buildCard);
    var tandSheet = document.createElement('uf-achievement-sheet');
    tandSheet.id = 'tandemonium-ach-sheet';
    tandSheet.setAttribute('heading', 'Tandemonium');
    $('account-sheets').appendChild(tandSheet);
    $('tandemonium-ach-open').addEventListener('click', function () { tandSheet.show(); });
    // A return from Discord or Steam is dealt with first (HTAccount.ready): a sign-in, or a link to finish.
    A.ready.then(function () {
      render(null);
      if (A.signedIn) A.refresh().then(function (me) { lastMe = me; render(me); checkServer(); renderGames(); loadNotices(); });
      // Back from linking (only this tab could finish it): linked, or both accounts to choose.
      var res = A.linkResult;
      if (res) {
        if (res.status === 'combine') showCombine(res);
        else if (res.status === 'linked') say('Linked. Both sign-ins now open this account.');
        else sayError(res.error);
      }
      if (A.signInError) {
        if (A.signedIn) sayError(A.signInError);
        else { $('account-error').textContent = A.signInError; $('account-error').hidden = false; }
      }
      // "Confirm it's you" came back as the same account: start the link they asked for.
      if (A.afterSignIn && /^link:(steam|discord|itch)$/.test(A.afterSignIn)) {
        var target = A.afterSignIn.slice(5);
        A.link(target).catch(function (e) { sayError(e.message); });
      }
    });
    $('account-identities').addEventListener('uf-profile-link', function (e) {
      var card = this, provider = e.detail.provider;
      card.busy = provider;
      sayError('');
      A.link(provider).catch(function (err) {
        card.busy = '';
        if (err.fresh) { showFresh(err.provider); return; }
        sayError(err.message);
      });
    });
    $('step-steam-link').addEventListener('click', function () { go(this, function () { return A.link('steam'); }); });
    // Back from joining in another tab: check again.
    window.addEventListener('focus', function () { if (A.signedIn && serverState === false) checkServer(); });

    wireDiscordButton();
    wirePlaytest();
    $('step-signin-link').addEventListener('click', function () { go(this, function () { return A.link('discord'); }); });
    $('account-steam-btn').addEventListener('click', function () { go(this, A.signInWithSteam); });
    $('account-itch-btn').addEventListener('click', function () { go(this, A.signInWithItch); });
    $('account-signout').addEventListener('click', function () {
      A.signOut();
      render(null);
      A.prepareDiscordLink().then(function (url) { if (url) $('account-discord-btn').href = url; });
    });
    $('account-analytics-on').addEventListener('change', function () {
      var box = this;
      var err = $('account-analytics-error');
      err.hidden = true;
      box.disabled = true;
      A.setAnalyticsConsent(box.checked, consentVersion).then(function (c) {
        box.checked = c.choice === 'accept';
        box.disabled = false;
      }).catch(function (e) {
        box.checked = !box.checked;
        box.disabled = false;
        err.textContent = e.message;
        err.hidden = false;
      });
    });
    $('account-signout-all').addEventListener('click', function () {
      var btn = this;
      if (!window.confirm('Sign out of House Tandem on every device, this one included?')) return;
      btn.disabled = true;
      sayError('');
      A.signOutEverywhere().then(function () {
        btn.disabled = false;
        render(null);
        A.prepareDiscordLink().then(function (url) { if (url) $('account-discord-btn').href = url; });
      }).catch(function (e) { btn.disabled = false; sayError(e.message); });
    });

    // Delete: a strict warning in a dialog, and the word DELETE typed out.
    var dlg = $('account-delete-dialog');
    var input = $('delete-confirm');
    var final = $('delete-final');
    $('account-delete').addEventListener('click', function () {
      var ids = (A.user && A.user.identities) || {};
      // More than one sign-in on the account: each is confirmed on the delete page, not by this one session.
      var names = ['discord', 'steam', 'itch'].filter(function (p) { return ids[p]; }).map(function (p) { return NAME[p]; });
      if (names.length > 1) { location.href = 'account-delete.html'; return; }
      $('delete-signins').textContent = names.length ? names.join(' and ') : 'all of them';
      $('delete-rides').textContent = lastMe ? $('stat-rides').textContent + ' rides' : 'all';
      $('delete-ach').textContent = lastMe ? $('stat-ach').textContent : 'all';
      input.value = '';
      final.disabled = true;
      $('delete-error').hidden = true;
      dlg.showModal();
    });
    input.addEventListener('input', function () { final.disabled = input.value.trim() !== 'DELETE'; });
    final.addEventListener('click', function () {
      if (input.value.trim() !== 'DELETE') return;
      final.disabled = true;
      final.textContent = 'Deleting…';
      A.deleteAccount('DELETE').then(function () {
        dlg.close();
        $('account-profile').hidden = true;
        $('account-signin').hidden = true;
        $('account-deleted').hidden = false;
      }).catch(function (e) {
        final.textContent = 'Delete everything';
        final.disabled = false;
        if (e.fresh) { dlg.close(); showFresh(); return; }
        $('delete-error').textContent = e.message;
        $('delete-error').hidden = false;
      });
    });
  });
})();
