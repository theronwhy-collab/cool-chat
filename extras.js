'use strict';
// Admin account, approval gate, access log, trusted devices, moderation, group settings and chaos events.
const crypto = require('crypto');

module.exports = function install(ctx) {
  const ADMIN = 'KurtBustMaster';
  const ADMIN_PW = process.env.ADMIN_PASSWORD || '';
  const DISCORD = process.env.DISCORD_WEBHOOK || '';
  let resetPending = !!process.env.ADMIN_RESET;
  const D = () => ctx.db;
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  const clampN = (v, a, b, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(a, Math.min(b, Math.round(n))) : d; };
  const rid = () => crypto.randomBytes(6).toString('hex');
  const isAdminName = (n) => !!ADMIN_PW && String(n).toLowerCase() === ADMIN.toLowerCase();
  const isAdmin = (ws) => !!(ws && ws.user && ws.admin === true);
  const GAME_KEYS = ['chess', 'tetris', 'megaworm', 'shooter', 'hotpotato'];
  const FX_KEYS = ['shake', 'confetti', 'flip', 'flash', 'spin', 'rain', 'poke'];

  /* ------------------------------------------------------------ settings */
  const DEFAULT_SETTINGS = {
    groupName: 'The group of {n} idiots', loginTitle: 'Retro SMS', welcome: '', approval: true, showCrown: false, orbs: true,
    bg: { mode: 'preset', preset: 'frutiger', c1: '#e6eefb', c2: '#c6d5ee', image: '' },
    headerC1: '#6d9ed9', headerC2: '#163563', bubbleStyle: 'glossy', font: 'system', soundPack: 'retro',
    stickers: '🔥,😂,💀,👑,👾,🎉,💯,😎,🤡,🥔,🪱,💩',
    bombVotes: 5, clearPercent: 70, gameVotes: 3, fxCooldown: 6,
    disabledGames: [], disabledFx: [], chaosOn: true, boredomMins: 0, boredomReal: false
  };
  const COLOR = /^#[0-9a-fA-F]{6}$/;
  function cleanSettings(p) {
    const o = {};
    if (!p || typeof p !== 'object') return o;
    if (typeof p.groupName === 'string') o.groupName = p.groupName.slice(0, 40) || DEFAULT_SETTINGS.groupName;
    if (typeof p.loginTitle === 'string') o.loginTitle = p.loginTitle.slice(0, 24) || DEFAULT_SETTINGS.loginTitle;
    if (typeof p.welcome === 'string') o.welcome = p.welcome.slice(0, 200);
    for (const k of ['approval', 'showCrown', 'orbs', 'chaosOn', 'boredomReal']) if (typeof p[k] === 'boolean') o[k] = p[k];
    for (const k of ['headerC1', 'headerC2']) if (typeof p[k] === 'string' && COLOR.test(p[k])) o[k] = p[k];
    if (['glossy', 'flat', 'pixel'].includes(p.bubbleStyle)) o.bubbleStyle = p.bubbleStyle;
    if (['system', 'comic', 'mono', 'serif', 'rounded'].includes(p.font)) o.font = p.font;
    if (['retro', 'arcade', 'silly'].includes(p.soundPack)) o.soundPack = p.soundPack;
    if (typeof p.stickers === 'string') {
      const list = p.stickers.split(',').map((s) => s.trim()).filter((s) => s && s.length <= 8).slice(0, 24);
      if (list.length) o.stickers = list.join(',');
    }
    if (p.bombVotes != null) o.bombVotes = clampN(p.bombVotes, 1, 20, 5);
    if (p.clearPercent != null) o.clearPercent = clampN(p.clearPercent, 10, 100, 70);
    if (p.gameVotes != null) o.gameVotes = clampN(p.gameVotes, 1, 10, 3);
    if (p.fxCooldown != null) o.fxCooldown = clampN(p.fxCooldown, 0, 120, 6);
    if (p.boredomMins != null) o.boredomMins = clampN(p.boredomMins, 0, 120, 0);
    if (Array.isArray(p.disabledGames)) o.disabledGames = p.disabledGames.filter((g) => GAME_KEYS.includes(g));
    if (Array.isArray(p.disabledFx)) o.disabledFx = p.disabledFx.filter((g) => FX_KEYS.includes(g));
    if (p.bg && typeof p.bg === 'object') {
      const b = {};
      if (['preset', 'gradient', 'image'].includes(p.bg.mode)) b.mode = p.bg.mode;
      if (typeof p.bg.preset === 'string') b.preset = p.bg.preset.slice(0, 20);
      for (const k of ['c1', 'c2']) if (typeof p.bg[k] === 'string' && COLOR.test(p.bg[k])) b[k] = p.bg[k];
      if (typeof p.bg.image === 'string' && (p.bg.image === '' || (p.bg.image.startsWith('data:image/') && p.bg.image.length < 450000))) b.image = p.bg.image;
      o.bg = b;
    }
    return o;
  }
  const settings = () => D().settings;

  function ensureDefaults() {
    const db = D();
    db.settings = Object.assign({}, DEFAULT_SETTINGS, db.settings || {});
    db.settings.bg = Object.assign({}, DEFAULT_SETTINGS.bg, (db.settings && db.settings.bg) || {});
    db.access = db.access || [];
    db.bans = db.bans || { names: {}, devices: {} };
    db.bans.names = db.bans.names || {}; db.bans.devices = db.bans.devices || {};
    db.muted = db.muted || {};
    db.adminDevices = db.adminDevices || [];
    db.tokenDev = db.tokenDev || {};
    db.powers = db.powers || {};
    for (const n in db.users) if (!db.users[n].status) db.users[n].status = 'active';
    if (ADMIN_PW) {
      const salt = crypto.randomBytes(8).toString('hex');
      const old = db.users[ADMIN] || {};
      db.users[ADMIN] = Object.assign({ h: Math.floor(Math.random() * 360), s: 80, l: 50, avatar: '', created: Date.now(), devs: [], title: '' }, old, { salt, hash: ctx.hashPw(ADMIN_PW, salt), status: 'active', admin: true });
    }
    ctx.save();
  }

  /* ------------------------------------------------------------ logging, alerts */
  const holds = new Map();
  const fails = new Map();
  const shortUa = (ua) => {
    ua = String(ua || '');
    const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '?';
    const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : '?';
    return `${br} on ${os}`;
  };
  function discord(text) {
    if (!DISCORD) return;
    fetch(DISCORD, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content: text.slice(0, 1800) }) }).catch(() => {});
  }
  function logAccess(ws, kind, name, result) {
    const e = { ts: Date.now(), kind, name: str(name, 24), result, ip: ws.ip || '?', ua: shortUa(ws.ua), dev: (ws.dev || '').slice(0, 6) };
    const db = D();
    db.access.unshift(e);
    if (db.access.length > 500) db.access.length = 500;
    ctx.save();
    pushAdmin();
    return e;
  }
  const admins = () => [...ctx.clients].filter((c) => isAdmin(c));
  const toAdmins = (o) => admins().forEach((c) => ctx.send(c, o));
  let adminTimer = null;
  function pushAdmin() {
    if (adminTimer) return;
    adminTimer = setTimeout(() => {
      adminTimer = null;
      for (const c of admins()) ctx.send(c, { t: 'admData', data: adminData(c) });
    }, 150);
  }
  function muteInfo(n) { const v = D().muted[n]; if (v === undefined) return null; if (v === 0) return 0; if (Date.now() < v) return v; delete D().muted[n]; return null; }
  function adminData(me) {
    const db = D();
    const on = ctx.onlineNames();
    return {
      users: Object.keys(db.users).map((n) => ({ powers: powersOf(n), name: n, status: db.users[n].status, title: db.users[n].title || '', muted: muteInfo(n), online: on.includes(n), banned: !!db.bans.names[n.toLowerCase()] || db.users[n].status === 'banned', admin: isAdminName(n) })),
      access: db.access.slice(0, 200),
      bans: { names: Object.keys(db.bans.names), devices: Object.keys(db.bans.devices).length },
      holds: [...holds].map(([id, h]) => ({ id, ts: h.ts, ua: shortUa(h.ua), ip: h.ip })),
      sessions: admins().map((c) => ({ sid: c.sid, ua: shortUa(c.ua), ip: c.ip, me: c === me })),
      settings: db.settings,
      discord: !!DISCORD
    };
  }
  function alertAdmins(o) { toAdmins(Object.assign({ t: 'admAlert' }, o)); pushAdmin(); }

  /* ------------------------------------------------------------ auth */
  const authErr = (ws, text, resume) => ctx.send(ws, { t: 'authErr', text, resume: !!resume });
  function lockKey(ws, name) { return `${ws.ip}|${String(name).toLowerCase()}`; }
  function isLocked(ws, name) {
    for (const k of [lockKey(ws, name), `${ws.ip}|*`]) { const f = fails.get(k); if (f && f.until > Date.now()) return true; }
    return false;
  }
  function noteFail(ws, name) {
    for (const [k, lim] of [[lockKey(ws, name), 5], [`${ws.ip}|*`, 12]]) {
      const f = fails.get(k) || { n: 0, until: 0, first: Date.now() };
      if (Date.now() - f.first > 600000) { f.n = 0; f.first = Date.now(); }
      f.n++;
      if (f.n >= lim) { f.until = Date.now() + 600000; f.n = 0; }
      fails.set(k, f);
    }
  }

  function finish(ws, name, token, opts) { ctx.loginAs(ws, name, token, opts); }

  function handleAuth(ws, m) {
    const db = D();
    ws.dev = str(m.dev, 40);
    if (ws.dev && db.bans.devices[ws.dev]) { logAccess(ws, m.t, m.user || '', 'banned-device'); return authErr(ws, 'This device is banned.'); }
    if (m.t === 'resume') {
      const name = db.tokens[m.token];
      const u = name && db.users[name];
      if (!u || u.status !== 'active' || db.bans.names[name.toLowerCase()]) { logAccess(ws, 'resume', name || '', 'resume-rejected'); return authErr(ws, 'Session expired, log in again.', true); }
      if (isAdminName(name) && (!db.adminDevices.includes(ws.dev) || db.tokenDev[m.token] !== ws.dev)) { logAccess(ws, 'resume', name, 'resume-rejected'); return authErr(ws, 'Log in again.', true); }
      return finish(ws, name, m.token);
    }
    const name = str(m.user, 40).trim();
    const pass = str(m.pass, 60);
    const lower = name.toLowerCase();
    if (!/^[\w \-]{2,20}$/.test(name)) return authErr(ws, 'Username: 2-20 letters, numbers, spaces.');
    if (pass.length < 3) return authErr(ws, 'Password needs at least 3 characters.');
    if (db.bans.names[lower]) { logAccess(ws, m.t, name, 'banned'); return authErr(ws, 'This account is banned.'); }
    if (isLocked(ws, name)) { logAccess(ws, m.t, name, 'locked-out'); return authErr(ws, 'Too many tries. Wait 10 minutes.'); }
    const existing = Object.keys(db.users).find((n) => n.toLowerCase() === lower);

    if (m.t === 'signup') {
      if (lower === ADMIN.toLowerCase()) { logAccess(ws, 'signup', name, 'reserved-name'); noteFail(ws, name); discord(`🚨 Someone tried to sign up as ${ADMIN} from ${ws.ip}`); return authErr(ws, 'That name is reserved.'); }
      if (existing) { logAccess(ws, 'signup', name, 'name-taken'); return authErr(ws, 'Username already taken. Try Log In.'); }
      const salt = crypto.randomBytes(8).toString('hex');
      const pending = !!settings().approval;
      db.users[name] = { salt, hash: ctx.hashPw(pass, salt), h: Math.floor(Math.random() * 360), s: 78, l: 54, avatar: '', created: Date.now(), status: pending ? 'pending' : 'active', devs: ws.dev ? [ws.dev] : [], title: '' };
      ctx.save();
      if (pending) {
        ws.pendingUser = name;
        logAccess(ws, 'signup', name, 'signup-pending');
        ctx.send(ws, { t: 'pending' });
        alertAdmins({ type: 'signup', name, ua: shortUa(ws.ua), ip: ws.ip });
        discord(`🔔 ${name} wants to join the chat (${shortUa(ws.ua)}). Open the admin panel to approve.`);
        return;
      }
      logAccess(ws, 'signup', name, 'signup-ok');
      finish(ws, name);
      ctx.broadcast({ t: 'users', users: ctx.publicUsers() });
      ctx.sys(`🎈 ${name} joined the idiots`);
      return;
    }

    // login
    if (!existing) { noteFail(ws, name); logAccess(ws, 'login', name, 'no-account'); return authErr(ws, 'Account not found. Switch to Sign Up.'); }
    const u = db.users[existing];
    if (ctx.hashPw(pass, u.salt) !== u.hash) {
      noteFail(ws, existing);
      logAccess(ws, 'login', existing, 'wrong-password');
      if (isAdminName(existing)) discord(`🚨 Wrong admin password from ${ws.ip} (${shortUa(ws.ua)})`);
      return authErr(ws, 'Wrong password.');
    }
    if (u.status === 'pending') { ws.pendingUser = existing; logAccess(ws, 'login', existing, 'login-pending'); return ctx.send(ws, { t: 'pending' }); }
    if (u.status === 'banned') return authErr(ws, 'This account is banned.');
    if (u.status !== 'active') return authErr(ws, 'This account is not available.');
    if (isAdminName(existing)) return adminLogin(ws, existing);
    if (ws.dev && !(u.devs || []).includes(ws.dev)) { u.devs = (u.devs || []).concat(ws.dev).slice(-6); ctx.save(); }
    logAccess(ws, 'login', existing, 'login-ok');
    finish(ws, existing);
  }

  function adminLogin(ws, name) {
    const db = D();
    if (!ws.dev) { logAccess(ws, 'login', name, 'admin-no-device'); return authErr(ws, 'Update your page and try again.'); }
    const trusted = db.adminDevices.includes(ws.dev);
    if (trusted || !db.adminDevices.length || resetPending) {
      if (!trusted) { db.adminDevices.push(ws.dev); if (db.adminDevices.length > 8) db.adminDevices.shift(); }
      resetPending = false;
      ctx.save();
      logAccess(ws, 'login', name, 'admin-login-ok');
      return finish(ws, name);
    }
    if (!admins().length) {
      logAccess(ws, 'login', name, 'admin-blocked-offline');
      discord(`🚨 Someone has the admin password and tried to log in from ${ws.ip} (${shortUa(ws.ua)}) while you were offline. They were blocked.`);
      return authErr(ws, 'This device is not trusted and the admin is offline.');
    }
    const id = rid();
    holds.set(id, { ws, ts: Date.now(), ua: ws.ua, ip: ws.ip, dev: ws.dev });
    logAccess(ws, 'login', name, 'admin-held');
    ctx.send(ws, { t: 'waitAdmin' });
    alertAdmins({ type: 'adminLogin', id, ua: shortUa(ws.ua), ip: ws.ip });
    discord(`🚨 Someone logged into ${ADMIN} from ${ws.ip} (${shortUa(ws.ua)}). Allow or deny in the app.`);
    setTimeout(() => { if (holds.has(id)) decideHold(id, false, false, 'timed-out'); }, 120000);
  }
  function decideHold(id, allow, block, why) {
    const h = holds.get(id);
    if (!h) return;
    holds.delete(id);
    if (allow && h.ws.readyState === 1) {
      logAccess(h.ws, 'login', ADMIN, 'admin-allowed');
      finish(h.ws, ADMIN, '', { noToken: true });
    } else {
      if (block && h.dev) D().bans.devices[h.dev] = true;
      logAccess(h.ws, 'login', ADMIN, why ? 'admin-' + why : 'admin-denied');
      authErr(h.ws, 'The admin denied this login.');
    }
    ctx.save();
    pushAdmin();
  }

  function onLogin(ws, name) {
    ws.pendingUser = null;
    ws.sid = ws.sid || rid();
    ws.admin = isAdminName(name);
  }
  function initExtras(ws) {
    return { settings: settings(), fx: activeList(), admin: ws.admin === true, muted: muteInfo(ws.user), adminName: ADMIN, powers: powersOf(ws.user) };
  }
  function afterInit(ws) { if (isAdmin(ws)) pushAdmin(); }

  function loginPending(name) {
    for (const c of ctx.clients) if (!c.user && c.pendingUser === name) ctx.loginAs(c, name);
  }
  function kickUser(name, reason) {
    for (const c of ctx.clients) {
      if (c.user === name || c.pendingUser === name) { ctx.send(c, { t: 'kicked', reason }); setTimeout(() => { try { c.close(); } catch (e) { /* ignore */ } }, 150); }
    }
  }

  function onClose(ws) {
    for (const [id, h] of holds) if (h.ws === ws) holds.delete(id);
    pushAdmin();
  }

  /* ------------------------------------------------------------ mute gate */
  const MUTE_BLOCKED = ['power', 'send', 'stroke', 'cstroke', 'fx', 'roll', 'coin', 'voteclear', 'votegame', 'pvote', 'pfp'];
  function blocked(ws, t) {
    if (!MUTE_BLOCKED.includes(t)) return false;
    const v = muteInfo(ws.user);
    if (v === null) return false;
    ctx.send(ws, { t: 'toast', text: v === 0 ? '🔇 You are muted by the admin.' : '🔇 You are muted for a bit.' });
    return true;
  }

  /* ------------------------------------------------------------ chaos */
  const timed = []; // {kind, until, params}
  const TIMED_SECS = { clown: 300, curse: 60, scramble: 300, anon: 120, typo: 60, disco: 60, giant: 60, tiny: 60, slippery: 60, zerog: 45, soap: 60, ballpit: 45, catwalk: 30 };
  const INSTANT = ['earthquake', 'sheep', 'bsod', 'lightning', 'ufo', 'wormattack'];
  const ROULETTE = Object.keys(TIMED_SECS).concat(INSTANT);
  const SILLY = ['Sir Poopsalot', 'Captain Crunch', 'Dr. Noodle', 'Lord Fluffybottom', 'Baron Von Burp', 'Princess Pickle', 'Count Snackula', 'Big Chungus', 'Professor Hiccup', 'Sergeant Soggy', 'Duke Wobble', 'Madame Meatball', 'Admiral Waffle', 'Granny Zoom', 'Uncle Spaghetti', 'Lady Gigglesnort', 'Mr. Bean Dip', 'Chef Goblin', 'Pablo Escoblin', 'Tiny Tornado'];
  const activeList = () => { const now = Date.now(); return timed.filter((x) => x.until > now).map((x) => ({ kind: x.kind, left: Math.ceil((x.until - now) / 1000), params: x.params })); };
  const pushFx = () => ctx.broadcast({ t: 'fxState', list: activeList() });
  function startTimed(kind, secs, params) {
    const i = timed.findIndex((x) => x.kind === kind);
    if (i >= 0) timed.splice(i, 1);
    timed.push({ kind, until: Date.now() + secs * 1000, params: params || {} });
    pushFx();
  }
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (let i = timed.length - 1; i >= 0; i--) if (timed[i].until <= now) { timed.splice(i, 1); changed = true; }
    if (changed) pushFx();
  }, 1000);

  function purge(ids, fx) {
    const db = D();
    const set = new Set(ids);
    db.messages = db.messages.filter((m) => !set.has(m.id));
    ctx.save();
    ctx.broadcast({ t: 'purge', ids: [...set], fx: fx || '' });
  }
  function wipeAll() {
    const db = D();
    db.messages = []; db.strokes = [];
    ctx.clearStrokes(); ctx.save();
    ctx.broadcast({ t: 'cleared' });
  }
  const realMsgs = (filter) => D().messages.filter((m) => m.kind !== 'sys' && (!filter || filter(m)));
  const shuffleArr = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };
  const pickOne = (a) => a[Math.floor(Math.random() * a.length)];
  const activeNames = () => Object.keys(D().users).filter((n) => D().users[n].status === 'active');

  let bombs = null; // {ids:Set, real}
  function defuse(ws, m) {
    if (!ws.user || !bombs) return;
    const id = +m.id;
    if (bombs.ids.delete(id)) ctx.broadcast({ t: 'defused', id, by: ws.user });
  }

  function lastMsgOf(name) {
    const list = D().messages.filter((m) => m.kind !== 'sys' && m.kind !== 'votecard' && m.user === name);
    return list.length ? list[list.length - 1] : null;
  }

  function runChaos(who, kind, target, opts) {
    const st = settings();
    opts = opts || {};
    if (!st.chaosOn && who !== 'boredom') return false;
    const sudden = !!opts.sudden;
    const bc = (o) => ctx.broadcast(Object.assign({ t: 'chaos', kind, by: who, sudden }, o));
    if (kind === 'roulette') {
      const pool = ROULETTE.filter((k) => true);
      const pick = pickOne(pool);
      bc({ pick });
      setTimeout(() => runChaos(who, pick, '', {}), 2300);
      return true;
    }
    if (TIMED_SECS[kind]) {
      let params = {};
      if (kind === 'curse') params = { style: ['pirate', 'uwu', 'caps', 'reverse', 'emoji', 'shakespeare'].includes(opts.style) ? opts.style : pickOne(['pirate', 'uwu', 'caps', 'reverse', 'emoji', 'shakespeare']), target: str(target, 24) };
      if (kind === 'scramble') { const map = {}; const names = shuffleArr(SILLY); activeNames().forEach((n, i) => { map[n] = names[i % names.length]; }); params = { map }; }
      if (kind === 'anon') { const map = {}; shuffleArr(activeNames()).forEach((n, i) => { map[n] = 'Idiot #' + (i + 1); }); params = { map }; }
      startTimed(kind, TIMED_SECS[kind], params);
      if (kind === 'curse') ctx.sys(`🔮 A ${params.style} curse hit ${params.target || 'everyone'}!`);
      else ctx.sys(`🌀 Chaos: ${kind} has begun`);
      return true;
    }
    if (kind === 'earthquake' || kind === 'sheep' || kind === 'bsod') { bc({}); ctx.sys(`🌀 Chaos: ${kind}!`); return true; }
    if (kind === 'lightning' || kind === 'ufo') {
      const t = target && D().users[target] ? target : pickOne(activeNames());
      const msg = lastMsgOf(t);
      bc({ target: t, id: msg ? msg.id : 0 });
      ctx.sys(`${kind === 'ufo' ? '🛸' : '⚡'} ${t} got ${kind === 'ufo' ? 'abducted' : 'struck'}!`);
      return true;
    }
    if (kind === 'wormattack') {
      bc({ ids: realMsgs().slice(-30).map((m) => m.id) });
      ctx.sys('🪱 THE MEGAWORM ATTACKS THE CHAT!');
      return true;
    }
    if (kind === 'railgun') {
      const all = !target || target === 'all';
      const ids = (all ? D().messages : D().messages.filter((m) => m.user === target)).map((m) => m.id);
      bc({ ids, all, target: all ? '' : target });
      setTimeout(() => {
        purge(ids, 'dust');
        if (all) { D().strokes = []; ctx.clearStrokes(); ctx.broadcast({ t: 'strokesSet', strokes: [] }); }
        ctx.sys(`☠️ The railgun ${all ? 'turned the whole chat' : target + "'s messages"} to dust`);
      }, sudden ? 1000 : 3400);
      return true;
    }
    if (kind === 'doomsday') {
      const real = opts.real !== false;
      bc({ secs: sudden ? 0 : 10, real });
      setTimeout(() => { if (real) wipeAll(); ctx.sys('☄️ DOOMSDAY has come' + (real ? '. Nothing survived.' : '. ...just kidding.')); }, sudden ? 900 : 11000);
      return true;
    }
    if (kind === 'thanos') {
      const all = realMsgs();
      const ids = shuffleArr(all).slice(0, Math.floor(all.length / 2)).map((m) => m.id);
      bc({ ids });
      setTimeout(() => { purge(ids, 'dust'); ctx.sys('🫰 Perfectly balanced. Half the messages are gone.'); }, sudden ? 1500 : 5500);
      return true;
    }
    if (kind === 'blackhole') {
      const ids = D().messages.map((m) => m.id);
      bc({ ids });
      setTimeout(() => { purge(ids, ''); ctx.sys('🕳️ A black hole ate the chat.'); }, sudden ? 2000 : 6500);
      return true;
    }
    if (kind === 'bombs') {
      const n = clampN(opts.n, 1, 10, 5);
      const real = opts.real !== false;
      const pool = realMsgs((m) => m.kind !== 'votecard');
      const ids = shuffleArr(pool).slice(0, n).map((m) => m.id);
      if (!ids.length) return true;
      bombs = { ids: new Set(ids), real };
      const fuse = sudden ? 3 : 8;
      bc({ ids, secs: fuse, real });
      if (!sudden) ctx.sys(`💣 ${ids.length} bombs planted! Tap them to defuse!`);
      setTimeout(() => {
        const left = bombs ? [...bombs.ids] : [];
        const wasReal = bombs && bombs.real;
        bombs = null;
        if (wasReal && left.length) purge(left, 'bomb');
        else ctx.broadcast({ t: 'bombsEnd', ids: left });
        ctx.sys(left.length ? (wasReal ? `💥 ${left.length} bombs exploded!` : '💥 The bombs went off (harmlessly).') : '😮‍💨 Everything was defused!');
      }, fuse * 1000 + 500);
      return true;
    }
    return false;
  }

  /* boredom detector */
  let lastBoredFire = 0;
  function startBoredom() {
    setInterval(() => {
      const st = settings();
      if (!st.boredomMins || !st.chaosOn || !ctx.onlineNames().length) return;
      const last = realMsgs().slice(-1)[0];
      const lastAt = Math.max(last ? last.ts : 0, lastBoredFire, ctx.startedAt);
      if (Date.now() - lastAt < st.boredomMins * 60000) return;
      lastBoredFire = Date.now();
      ctx.sys('🥱 The chat got boring... chaos incoming');
      if (st.boredomReal && Math.random() < 0.3) runChaos('boredom', 'bombs', '', { n: 3, real: true });
      else runChaos('boredom', pickOne(ROULETTE), '', {});
    }, 15000);
  }

  /* ------------------------------------------------------------ admin actions */
  function renameUser(oldName, newName) {
    const db = D();
    db.users[newName] = db.users[oldName]; delete db.users[oldName];
    for (const t in db.tokens) if (db.tokens[t] === oldName) db.tokens[t] = newName;
    for (const m of db.messages) { if (m.user === oldName) m.user = newName; if (m.replyTo && m.replyTo.user === oldName) m.replyTo.user = newName; if (m.voters) m.voters = m.voters.map((v) => (v === oldName ? newName : v)); }
    for (const s of db.strokes) if (s.u === oldName) s.u = newName;
    if (db.muted[oldName] !== undefined) { db.muted[newName] = db.muted[oldName]; delete db.muted[oldName]; }
    for (const c of ctx.clients) if (c.user === oldName) { c.user = newName; ctx.send(c, { t: 'renamed', name: newName }); }
  }

  function onAdmin(ws, m) {
    if (!isAdmin(ws)) return;
    const db = D();
    const name = str(m.name, 24);
    const u = db.users[name];
    switch (m.a) {
      case 'approve': {
        if (!u || u.status !== 'pending') return;
        u.status = 'active'; ctx.save();
        ctx.broadcast({ t: 'users', users: ctx.publicUsers() });
        ctx.sys(`🎈 ${name} joined the idiots`);
        loginPending(name);
        break;
      }
      case 'reject': {
        if (!u || u.status !== 'pending') return;
        for (const c of ctx.clients) if (!c.user && c.pendingUser === name) { authErr(c, 'The admin rejected your request.'); c.pendingUser = null; }
        delete db.users[name]; ctx.save();
        break;
      }
      case 'ban': {
        if (!u || isAdminName(name)) return;
        db.bans.names[name.toLowerCase()] = true;
        u.status = 'banned';
        (u.devs || []).forEach((d) => { db.bans.devices[d] = true; });
        kickUser(name, 'banned');
        ctx.broadcast({ t: 'users', users: ctx.publicUsers() });
        ctx.save();
        break;
      }
      case 'unban': {
        delete db.bans.names[name.toLowerCase()];
        if (u && u.status === 'banned') { u.status = 'active'; (u.devs || []).forEach((d) => { delete db.bans.devices[d]; }); }
        ctx.broadcast({ t: 'users', users: ctx.publicUsers() });
        ctx.save();
        break;
      }
      case 'kick': if (u && !isAdminName(name)) kickUser(name, 'kicked'); break;
      case 'mute': {
        if (!u || isAdminName(name)) return;
        const mins = clampN(m.mins, 0, 100000, 5);
        db.muted[name] = mins === 0 ? 0 : Date.now() + mins * 60000;
        toUserAll(name, { t: 'muted', until: db.muted[name] });
        ctx.save();
        break;
      }
      case 'unmute': delete db.muted[name]; toUserAll(name, { t: 'muted', until: null }); ctx.save(); break;
      case 'delmsg': {
        const x = ctx.findMsg(+m.id);
        if (!x) return;
        if (m.silent) purge([x.id], '');
        else ctx.replaceMsg(x, { kind: 'sys', text: '🛡️ The admin deleted a message' });
        break;
      }
      case 'wipeChat': wipeAll(); ctx.sys('🧹 The admin wiped the chat'); break;
      case 'wipeDraw': db.strokes = []; ctx.clearStrokes(); ctx.save(); ctx.broadcast({ t: 'strokesSet', strokes: [] }); break;
      case 'eraseUser': db.strokes = db.strokes.filter((s) => s.u !== name); ctx.clearStrokes(); ctx.save(); ctx.broadcast({ t: 'strokesSet', strokes: db.strokes }); break;
      case 'forceGame': {
        if (!GAME_KEYS.includes(m.game)) return;
        if (ctx.game) return ctx.send(ws, { t: 'toast', text: 'A game is already running. End it first.' });
        ctx.startGame(m.game, Array.isArray(m.players) && m.players.length ? m.players.filter((p) => ctx.onlineNames().includes(p)) : null);
        break;
      }
      case 'endGame': ctx.endGame('The admin ended the game.'); break;
      case 'fxForce': {
        if (!FX_KEYS.includes(m.kind)) return;
        ctx.sys(`🛡️ The admin fired ${m.kind}${m.target ? ' at ' + str(m.target, 24) : ''}`);
        ctx.broadcast({ t: 'fx', kind: m.kind, user: 'Admin', target: str(m.target, 24) });
        break;
      }
      case 'cancelVote': {
        const ids = db.messages.filter((x) => x.kind === 'votecard' && !x.done).map((x) => x.id);
        if (ids.length) purge(ids, '');
        break;
      }
      case 'holdDecide': decideHold(str(m.id, 20), !!m.allow, !!m.block); break;
      case 'kickSession': {
        for (const c of ctx.clients) if (c.sid === m.sid && c !== ws && c.admin) { ctx.send(c, { t: 'kicked', reason: 'kicked' }); setTimeout(() => { try { c.close(); } catch (e) { /* ignore */ } }, 150); }
        break;
      }
      case 'trustThis': if (ws.dev && !db.adminDevices.includes(ws.dev)) { db.adminDevices.push(ws.dev); ctx.save(); ctx.send(ws, { t: 'toast', text: '✅ This device is now trusted.' }); } break;
      case 'settings': {
        const patch = cleanSettings(m.patch);
        const bg = Object.assign({}, db.settings.bg, patch.bg || {});
        db.settings = Object.assign({}, db.settings, patch, { bg });
        ctx.save();
        ctx.broadcast({ t: 'settings', settings: db.settings });
        ctx.broadcast({ t: 'users', users: ctx.publicUsers() });
        break;
      }
      case 'userEdit': editUser(ws, m); break;
      case 'grant': {
        if (!u || isAdminName(name)) return;
        const out = {};
        const src = m.powers && typeof m.powers === 'object' ? m.powers : {};
        for (const k of Object.keys(POWERS)) { const v = Number(src[k]); if (Number.isFinite(v) && v !== 0) out[k] = v < 0 ? -1 : Math.min(99, Math.round(v)); }
        if (Object.keys(out).length) db.powers[name] = out; else delete db.powers[name];
        toUserAll(name, { t: 'powers', powers: powersOf(name) });
        ctx.save();
        break;
      }
      case 'chaos': {
        if (!settings().chaosOn) return ctx.send(ws, { t: 'toast', text: 'Chaos is switched off in Group settings.' });
        runChaos('admin', str(m.kind, 20), str(m.target, 24), m.opts || {});
        break;
      }
      default: break;
    }
    pushAdmin();
  }
  /* ------------------------------------------------------------ player powers */
  const POWERS = {
    nocd: { label: 'No effect cooldown', passive: true },
    curse: { label: 'Curse someone (60s)' }, lightning: { label: 'Lightning strike' }, ufo: { label: 'UFO abduction' },
    silence: { label: 'Silence someone (60s)' }, snipe: { label: 'Snipe a message' }, chaos: { label: 'Random chaos' }, railgun: { label: 'Railgun (real!)' }
  };
  const powersOf = (n) => Object.assign({}, D().powers[n] || {});
  const hasPower = (n, k) => !!(D().powers[n] && D().powers[n][k]);
  function usePower(ws, m) {
    const db = D(), me = ws.user, k = str(m.key, 12);
    const P = POWERS[k];
    if (!P || P.passive || !hasPower(me, k)) return ctx.send(ws, { t: 'toast', text: 'You do not have that power.' });
    if (Date.now() - (ws.lastPower || 0) < 15000) return ctx.send(ws, { t: 'toast', text: 'Power cooldown: wait a few seconds.' });
    const target = str(m.target, 24);
    const needT = ['curse', 'lightning', 'ufo', 'silence', 'railgun'].includes(k);
    if (needT && (!db.users[target] || db.users[target].status !== 'active')) return ctx.send(ws, { t: 'toast', text: 'Pick a target.' });
    if (needT && isAdminName(target)) return ctx.send(ws, { t: 'toast', text: 'You cannot target the admin. Nice try. 😏' });
    let ok = true;
    if (k === 'curse') ok = runChaos('power', 'curse', target, { style: m.style });
    else if (k === 'lightning' || k === 'ufo') ok = runChaos('power', k, target, {});
    else if (k === 'railgun') ok = runChaos('power', 'railgun', target, { sudden: true });
    else if (k === 'chaos') ok = runChaos('power', pickOne(Object.keys(TIMED_SECS).filter((x) => x !== 'curse')), '', {});
    else if (k === 'silence') { db.muted[target] = Date.now() + 60000; toUserAll(target, { t: 'muted', until: db.muted[target] }); ctx.sys(`🔇 ${me} silenced ${target} for 60 seconds`); }
    else if (k === 'snipe') {
      const x = ctx.findMsg(+m.id);
      if (!x || x.kind === 'sys' || x.kind === 'votecard' || isAdminName(x.user)) return ctx.send(ws, { t: 'toast', text: 'Cannot snipe that.' });
      ctx.replaceMsg(x, { kind: 'sys', text: `🎯 ${me} sniped ${x.user}'s message` }, 'bomb');
    }
    if (ok === false) return ctx.send(ws, { t: 'toast', text: 'That is switched off right now.' });
    ws.lastPower = Date.now();
    if (db.powers[me][k] > 0) { db.powers[me][k]--; if (db.powers[me][k] <= 0) delete db.powers[me][k]; if (!Object.keys(db.powers[me]).length) delete db.powers[me]; }
    if (!['silence', 'snipe', 'curse', 'railgun', 'chaos', 'lightning', 'ufo'].includes(k)) ctx.sys(`⚡ ${me} used ${P.label}`);
    else if (k === 'lightning' || k === 'ufo' || k === 'curse' || k === 'railgun' || k === 'chaos') ctx.sys(`⚡ ${me} used the power: ${P.label}`);
    toUserAll(me, { t: 'powers', powers: powersOf(me) });
    pushAdmin();
  }
  function toUserAll(name, o) { for (const c of ctx.clients) if (c.user === name) ctx.send(c, o); }

  function editUser(ws, m) {
    const db = D();
    const name = str(m.name, 24);
    const u = db.users[name];
    if (!u) return;
    const toast = (text) => ctx.send(ws, { t: 'toast', text });
    if (typeof m.title === 'string') u.title = m.title.slice(0, 16);
    if (m.randomColor) { u.h = Math.floor(Math.random() * 360); u.s = 78; u.l = 54; }
    if (m.color && typeof m.color === 'object') { u.h = clampN(m.color.h, 0, 360, u.h); u.s = clampN(m.color.s, 0, 100, u.s); u.l = clampN(m.color.l, 35, 75, u.l); }
    if (m.clearPfp) u.avatar = '';
    if (typeof m.password === 'string' && m.password) {
      if (isAdminName(name)) toast('Change the admin password in Render instead.');
      else if (m.password.length < 3) toast('Password needs 3+ characters.');
      else { u.salt = crypto.randomBytes(8).toString('hex'); u.hash = ctx.hashPw(m.password, u.salt); for (const t in db.tokens) if (db.tokens[t] === name) delete db.tokens[t]; kickUser(name, 'password-reset'); }
    }
    if (typeof m.newName === 'string' && m.newName.trim() && m.newName.trim() !== name) {
      const nn = m.newName.trim();
      if (isAdminName(name)) toast('The admin name is fixed.');
      else if (!/^[\w \-]{2,20}$/.test(nn)) toast('Bad name.');
      else if (nn.toLowerCase() === ADMIN.toLowerCase() || Object.keys(db.users).some((x) => x.toLowerCase() === nn.toLowerCase() && x !== name)) toast('That name is taken.');
      else { renameUser(name, nn); ctx.broadcast({ t: 'users', users: ctx.publicUsers() }); ctx.sys(`✏️ ${name} is now called ${nn}`); ctx.save(); return; }
    }
    if (m.deleteAccount && !isAdminName(name)) {
      kickUser(name, 'deleted');
      delete db.users[name]; delete db.muted[name];
      for (const t in db.tokens) if (db.tokens[t] === name) delete db.tokens[t];
    }
    ctx.save();
    ctx.broadcast({ t: 'users', users: ctx.publicUsers() });
  }

  function start() { startBoredom(); }

  return { usePower, hasPower, ensureDefaults, handleAuth, onLogin, initExtras, afterInit, onClose, blocked, onAdmin, defuse, pushAdmin, start, isAdminName, settings, ADMIN, cleanSettings, runChaos };
};
