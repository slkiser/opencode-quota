Object.defineProperties(exports, {
  __esModule: { value: !0 },
  [Symbol.toStringTag]: { value: `Module` },
});
let e = require("solid-js/web"),
  t = require("@opencode/plugin/gui"),
  n = require("solid-js");
var r = /^(\d{4})-(\d{2})-(\d{2})$/;
function i(e, t) {
  return t === 2
    ? (e % 4 == 0 && e % 100 != 0) || e % 400 == 0
      ? 29
      : 28
    : [4, 6, 9, 11].includes(t)
      ? 30
      : 31;
}
function a(e) {
  if (typeof e != `string`) return null;
  let t = r.exec(e);
  if (!t) return null;
  let [n, a, o] = [Number(t[1]), Number(t[2]), Number(t[3])];
  return a < 1 || a > 12 || o < 1 || o > i(n, a) ? null : { year: n, month: a, day: o };
}
function o(e) {
  return typeof e == `object` && !!e && !Array.isArray(e);
}
var s = `slkiser.opencode-quota`;
function c(e) {
  return (
    typeof e == `string` &&
    /^(?:\/|[A-Za-z]:[\\/]|\\\\)/.test(e) &&
    /[\\/]opencode-quota[\\/]settings\.jsonc$/.test(e)
  );
}
function l(e) {
  return {
    "~standard": {
      version: 1,
      vendor: `opencode-quota`,
      validate: (t) => {
        let n = e(t);
        return n ? { issues: [{ message: n }] } : { value: t };
      },
    },
  };
}
function u(e) {
  return {
    "~standard": {
      version: 1,
      vendor: `opencode-quota`,
      validate: (t) => {
        let n = t === void 0 ? {} : t,
          r = e(n);
        return r ? { issues: [{ message: r }] } : { value: n };
      },
    },
  };
}
function d(e) {
  return {
    "~standard": {
      version: 1,
      vendor: `opencode-quota`,
      validate: (t) => {
        let n = e(t);
        return n ? { issues: [{ message: n }] } : { value: t };
      },
    },
  };
}
function f(e) {
  return o(e) ? null : `input must be an object`;
}
function p(e) {
  return o(e) ? m(e, `sessionID`) : `input must be an object`;
}
function m(e, t) {
  return e[t] === void 0 || typeof e[t] == `string` ? null : `${t} must be a string`;
}
function h(e, t) {
  let n = e[t];
  return n === void 0 || (Array.isArray(n) && n.every((e) => typeof e == `string`))
    ? null
    : `${t} must be a list of strings`;
}
function g(e) {
  return o(e) && o(e.snapshot) ? null : `output must carry a snapshot`;
}
var _ = [`poll`, `turn`, `manual`],
  v = {
    today: `nothing`,
    "24h": `nothing`,
    "7d": `nothing`,
    "30d": `nothing`,
    "90d": `nothing`,
    all: `nothing`,
    session: `sessionID`,
    between: `dates`,
  };
function y(e) {
  if (!o(e)) return `input must be an object`;
  let t = e.range;
  if (typeof t != `string` || !Object.hasOwn(v, t))
    return `range must be one of ${Object.keys(v).join(`, `)}`;
  let n =
    m(e, `sessionID`) ??
    m(e, `from`) ??
    m(e, `to`) ??
    (e.subagents === void 0 || typeof e.subagents == `boolean`
      ? null
      : `subagents must be a boolean`);
  if (n) return n;
  let r = v[t];
  if (r === `sessionID` && !e.sessionID) return `sessionID is required for range ${t}`;
  if (r !== `dates`) return null;
  for (let t of [`from`, `to`]) if (!a(e[t])) return `${t} must be a date like 2026-01-31`;
  return e.from > e.to ? `to must not be before from` : null;
}
var b = {
    id: s,
    events: { changed: { schema: d(g) } },
    methods: {
      snapshot: { input: u(p), output: l(g) },
      refresh: {
        input: u((e) =>
          o(e)
            ? _.includes(e.reason)
              ? (h(e, `providerIds`) ?? m(e, `sessionID`))
              : `reason must be one of ${_.join(`, `)}`
            : `input must be an object`,
        ),
        output: l(g),
      },
      notices: {
        input: u(f),
        output: l((e) =>
          o(e) && typeof e.homeLine == `string` ? null : `output must carry a homeLine string`,
        ),
      },
      noticeList: {
        input: u(f),
        output: l((e) => (o(e) && Array.isArray(e.notices) ? null : `output must carry notices`)),
      },
      status: {
        input: u(p),
        output: l((e) => (o(e) && typeof e.text == `string` ? null : `output must carry a text`)),
      },
      usage: {
        input: u(y),
        output: l((e) => (o(e) && o(e.report) ? null : `output must carry a report`)),
      },
      downloadPrices: {
        input: u(f),
        output: l((e) =>
          o(e) && typeof e.ok == `boolean` && typeof e.message == `string`
            ? null
            : `output must carry ok and a message`,
        ),
      },
      settings: {
        input: u(f),
        output: l((e) =>
          o(e) &&
          o(e.values) &&
          Array.isArray(e.fromFile) &&
          Array.isArray(e.providers) &&
          Array.isArray(e.custom)
            ? null
            : `output must carry values, fromFile, providers and custom`,
        ),
      },
      saveSettings: {
        input: u((e) => {
          if (!o(e) || !o(e.patch)) return `input must carry a patch object`;
          let t = e.customEnabled;
          return t === void 0 ||
            (o(t) &&
              Object.values(t).every(
                (e) => o(e) && typeof e.enabled == `boolean` && typeof e.fingerprint == `string`,
              ))
            ? null
            : `customEnabled must map provider ids to { enabled, fingerprint }`;
        }),
        output: l((e) =>
          o(e) && typeof e.ok == `boolean` && Array.isArray(e.issues)
            ? null
            : `output must carry ok and issues`,
        ),
      },
      settingsSchema: {
        input: u(f),
        output: l((e) =>
          o(e) &&
          o(e.rules) &&
          Object.values(e.rules).every((e) => o(e) && typeof e.kind == `string`) &&
          c(e.path)
            ? null
            : `output must carry rules and a path`,
        ),
      },
    },
  },
  x = 6e4,
  S = 6e4,
  C = 3e5,
  w = 20;
function T(e) {
  return e.location ?? e.data.location?.default();
}
function E(e) {
  let t = T(e),
    n = AbortSignal.timeout(S);
  if (t) return { location: t, signal: n };
  if (e.locationOptional) return { signal: n };
  throw Error(`OpenCode gave the TUI no location`);
}
function D(e) {
  return e instanceof Error
    ? e.message
    : typeof e == `object` && e && `message` in e
      ? String(e.message)
      : String(e);
}
function O(e) {
  let t =
    typeof e == `object` && e && `type` in e && e.type === `rpc.unavailable`
      ? ` (OpenCode Quota's server plugin is not loaded for this folder)`
      : ``;
  console.warn(`[opencode-quota] failed to load quota: ${D(e)}${t}`);
}
function k(e, t = () => {}, r = () => {}) {
  let [i, a] = (0, n.createSignal)({}),
    [o, s] = (0, n.createSignal)({}),
    [c, l] = (0, n.createSignal)(``),
    u = new Map(),
    d = 0,
    f = 0,
    p = !1,
    m = 0,
    h = new Map(),
    g = new Map(),
    _ = new Map(),
    v = 0,
    y = new Map(),
    S,
    D = () => e.client.rpc(b);
  function k() {
    let e = Date.now() - C,
      t = [],
      n = 0;
    for (let [r, i] of [..._].reverse())
      u.has(r) ||
        ((n += 1), !(n <= w || i.atMs > e) && (_.delete(r), h.delete(r), g.delete(r), t.push(r)));
    t.length !== 0 &&
      s((e) => {
        let n = { ...e };
        for (let e of t) delete n[e];
        return n;
      });
  }
  function A(e) {
    if ((k(), !e)) return;
    let t = _.get(e) ?? { atMs: Date.now() };
    return ((t.atMs = Date.now()), _.delete(e), _.set(e, t), t);
  }
  function j(e, n, r) {
    k();
    let {
        sessionID: c,
        currentModelProviderIds: l,
        currentModelRowPrefixes: f,
        sessionTokens: p,
        ...m
      } = e,
      v = { ...(i()[n] ?? { sources: {}, retiredServers: new Set() }) };
    if (v.retiredServers.has(m.serverId)) return;
    let y = v.latest;
    y && y.serverId !== m.serverId && (v.retiredServers.add(y.serverId), (v.sources = {}));
    let b = m.sourceScope ?? ``,
      x = v.sources[b];
    a((e) => ({
      ...e,
      [n]: {
        ...v,
        latest: !y || y.serverId !== m.serverId || y.revision < m.revision ? m : y,
        sources: !x || x.revision < m.revision ? { ...v.sources, [b]: m } : v.sources,
        defaultScope: r && !r.id ? b : v.defaultScope,
      },
    }));
    let S = r?.id ?? c,
      C = S ? _.get(S) : void 0;
    if (S && C && (!r || r.read === C)) {
      let e = r && r.call > (h.get(S) ?? 0),
        t = g.get(S),
        n = !t || t.serverId !== m.serverId || m.revision > t.revision;
      (e && h.set(S, r.call),
        n && g.set(S, { serverId: m.serverId, revision: m.revision }),
        s((t) => ({
          ...t,
          [S]: {
            ...t[S],
            ...(n
              ? {
                  sourceScope: m.sourceScope,
                  currentModelProviderIds: l,
                  currentModelRowPrefixes: f,
                }
              : {}),
            ...(e ? { sessionTokens: p } : {}),
          },
        })));
    }
    let w = [...u.keys()].some((e) => o()[e] && (o()[e].sourceScope ?? ``) === b);
    t(
      (r?.notices && (!r.id || (o()[r.id]?.sourceScope ?? ``) === b)) ||
        w ||
        (d > 0 && b === (i()[n]?.defaultScope ?? ``))
        ? e
        : { ...e, resetNotices: [] },
    );
  }
  function M() {
    if (!p || S) return;
    S = new AbortController();
    let t = S.signal;
    try {
      D().events.on(
        `changed`,
        (n) => {
          t.aborted ||
            ((!e.acceptsEventFrom || e.acceptsEventFrom(n.location)) &&
              j(n.data.snapshot, n.location?.directory ?? T(e)?.directory ?? ``));
        },
        { signal: t },
      );
    } catch (e) {
      O(e);
    }
  }
  function N(t) {
    let n = t ?? ``;
    if (y.has(n)) return;
    let i = A(t),
      a = ++m,
      o = v,
      s = e.client;
    (y.set(n, a), M());
    let c,
      l = ``;
    try {
      let n = E(e);
      ((l = n.location?.directory ?? ``), (c = D().snapshot(t ? { sessionID: t } : {}, n)));
    } catch (e) {
      c = Promise.reject(e);
    }
    c.then((e) => {
      o === v && j(e.snapshot, l, { id: t, call: a, read: i });
    })
      .catch((t) => {
        (o === v && e.client === s && r(t), O(t));
      })
      .finally(() => {
        y.get(n) === a && y.delete(n);
      });
  }
  function P() {
    let t = v;
    D()
      .notices({}, E(e))
      .then((e) => {
        t === v && l(e.homeLine);
      })
      .catch(O);
  }
  function F(t, n = T(e)?.directory ?? ``) {
    let r = i()[n],
      a = r?.latest;
    if (!a) return;
    let s = t ? o()[t] : void 0,
      c = t ? _.get(t) : void 0;
    if ((t && c && ((c.atMs = Date.now()), _.delete(t), _.set(t, c)), t && !s && a.sourceScope))
      return;
    let l = s ? (s.sourceScope ?? ``) : (r.defaultScope ?? a.sourceScope ?? ``),
      u = r.sources[l];
    if (!u) return;
    let { sourceScope: d, ...f } = a;
    return {
      ...f,
      providers: u.providers,
      resetNotices: u.resetNotices,
      ...(u.sourceScope ? { sourceScope: u.sourceScope } : {}),
      ...s,
    };
  }
  function ee() {
    (k(), d > 0 && N());
    for (let e of u.keys()) N(e);
    f > 0 && P();
  }
  return {
    snapshot: F,
    homeLine: c,
    watch(e) {
      return e
        ? (u.set(e, (u.get(e) ?? 0) + 1),
          N(e),
          () => {
            let t = (u.get(e) ?? 1) - 1;
            t > 0 ? u.set(e, t) : u.delete(e);
          })
        : ((d += 1),
          N(),
          () => {
            --d;
          });
    },
    watchHome() {
      return (
        (f += 1),
        P(),
        () => {
          --f;
        }
      );
    },
    async refresh(t, n) {
      let i = A(n),
        a = ++m,
        o = v,
        s = e.client;
      try {
        let r = n ? { reason: t, sessionID: n } : { reason: t };
        M();
        let s = E(e),
          c = await D().refresh(r, s);
        return o === v
          ? (j(c.snapshot, s.location?.directory ?? ``, { id: n, call: a, notices: !0, read: i }),
            F(n, s.location?.directory ?? ``))
          : void 0;
      } catch (t) {
        (o === v && e.client === s && r(t), O(t));
        return;
      }
    },
    start() {
      ((p = !0), ee());
      let e = setInterval(ee, x),
        t = !1;
      return () => {
        t || ((t = !0), (p = !1), (v += 1), y.clear(), S?.abort(), (S = void 0), clearInterval(e));
      };
    },
  };
}
var A = 5e3;
function j(e) {
  return typeof e == `object` && e && `type` in e && e.type === `rpc.unavailable`
    ? { kind: `unavailable` }
    : { kind: `error`, message: D(e) };
}
function M(e) {
  let t = new Map(),
    [r, i] = (0, n.createSignal)(0),
    a = () => i((e) => e + 1),
    o = (e) => (r(), t.get(e ?? ``));
  function s(e) {
    return e
      ? { location: { directory: e }, data: {}, locationOptional: !0 }
      : { data: {}, locationOptional: !0 };
  }
  function c(r) {
    let i = r ?? ``,
      o = t.get(i);
    if (o) return o;
    let c = {
        ...s(r),
        get client() {
          return e.client();
        },
        acceptsEventFrom: (e) => r !== void 0 && e?.directory === r,
      },
      [l, u] = (0, n.createSignal)(),
      d = {
        quota: k(
          c,
          (t) => {
            (u(void 0), e.onSnapshot?.(t, r));
          },
          (e) => u(j(e)),
        ),
        failure: l,
        watchers: 0,
      };
    return (t.set(i, d), a(), d);
  }
  function l(e, n) {
    queueMicrotask(() => {
      n.watchers > 0 || t.get(e) !== n || (t.delete(e), a());
    });
  }
  function u(t) {
    let n = e.client(),
      r = t.quota.start(),
      i = setInterval(() => {
        e.client() !== n && (d(t), u(t));
      }, A);
    t.stop = () => {
      (clearInterval(i), r());
    };
  }
  function d(e) {
    (e.stop?.(), (e.stop = void 0));
  }
  let f = () => e.client().rpc(b),
    p = () => s(e.directory());
  return {
    snapshot: (e, t) => o(e)?.quota.snapshot(t),
    failure: (e) => o(e)?.failure(),
    watch(e, t) {
      let n = e ?? ``,
        r = c(e);
      ((r.watchers += 1), r.watchers === 1 && u(r));
      let i = r.quota.watch(t),
        a = !1;
      return () => {
        a || ((a = !0), i(), --r.watchers, !(r.watchers > 0) && (d(r), l(n, r)));
      };
    },
    async refresh(e, t, n = `manual`) {
      await c(e).quota.refresh(n, t);
    },
    usage: async (e, t) => (await f().usage(e, E(s(t)))).report,
    settings: () => f().settings({}, E(p())),
    saveSettings: (e) => f().saveSettings(e, E(p())),
    settingsSchema: () => f().settingsSchema({}, E(p())),
    status: async (e) => (await f().status(e ? { sessionID: e } : {}, E(p()))).text,
    notices: async () => (await f().noticeList({}, E(p()))).notices,
  };
}
var N = {
    "command.quota": `Quota`,
    "command.quota.description": `Quota limits, tokens and API cost from OpenCode Quota`,
    "window.title": `OpenCode Quota`,
    "window.loading": `Asking the server for quota…`,
    "window.unavailable": `OpenCode Quota's server plugin is not loaded on this server.`,
    "window.error": `Could not load quota: {{message}}`,
    "window.refresh": `Check providers now`,
    "provider.all": `All providers`,
    "provider.filter": `Provider`,
    "scope.label": `Which sessions count`,
    "scope.all": `All sessions`,
    "scope.session": `This session`,
    "scope.tree": `This session + subagents`,
    "scope.needsSession": `Open a session to count only its tokens.`,
    "range.today": `Today`,
    "range.24h": `Past 24h`,
    "range.7d": `7 days`,
    "range.30d": `30 days`,
    "range.90d": `90 days`,
    "range.all": `All time`,
    "range.between": `Between…`,
    "range.wholeSession": `The whole session`,
    "range.from": `From`,
    "range.to": `to`,
    "range.badDates": `Pick two dates, the first on or before the second.`,
    "view.cost": `Cost`,
    "view.tokens": `Tokens`,
    "view.limits": `Limits`,
    "limits.none": `No provider is enabled and signed in.`,
    "limits.current": `serves the current model`,
    "limits.resetsIn": `resets in {{time}}`,
    "limits.noReset": `no reset time`,
    "limits.evenUse": `Even use: {{percent}}`,
    "limits.session": `This session`,
    "limits.sessionTree": `This session + subagents`,
    "limits.input": `Input`,
    "limits.cached": `Cached`,
    "limits.output": `Output`,
    "legend.good": `plenty`,
    "legend.below": `below {{percent}}`,
    "legend.above": `above {{percent}}`,
    "legend.warning": `getting low ({{limit}})`,
    "legend.low": `almost out ({{limit}})`,
    "legend.warningPace": `getting low ({{limit}}, or up to 5 points faster than even use)`,
    "legend.lowPace": `almost out ({{limit}}, or faster than that)`,
    "legend.evenUse": `where even use would be now`,
    "usage.loading": `Reading OpenCode's history…`,
    "usage.error": `Could not load usage: {{message}}`,
    "usage.empty": `No tokens used in this range.`,
    "usage.sessions.one": `{{count}} session`,
    "usage.sessions.other": `{{count}} sessions`,
    "usage.apiEstimate": `API estimate`,
    "usage.processed": `processed tokens`,
    "usage.costShare": `{{share}} of cost · {{tokens}} tokens`,
    "usage.tokenShare": `{{share}} of tokens · {{cost}}`,
    "usage.noPrice": `no price`,
    "usage.dailyCost": `Daily cost`,
    "usage.dailyTokens": `Daily tokens`,
    "usage.chartNeedsDays": `The chart needs two or more days.`,
    "usage.total": `Total`,
    "usage.totals": `Totals`,
    "usage.processedTokens": `Processed tokens`,
    "usage.requests": `Requests`,
    "usage.cachedInput": `Cached input`,
    "usage.uncachedInput": `Uncached input`,
    "usage.output": `Output`,
    "usage.cacheSavings": `Cache savings`,
    "usage.costByType": `Cost by type`,
    "usage.tokensByType": `Tokens by type`,
    "usage.type.input": `Input`,
    "usage.type.cacheRead": `Cache read`,
    "usage.type.cacheWrite": `Cache write`,
    "usage.type.output": `Output`,
    "usage.breakdown": `Breakdown`,
    "usage.by.model": `Model`,
    "usage.by.provider": `Provider`,
    "usage.by.day": `Day`,
    "usage.column.share": `Share`,
    "usage.column.cache": `Cache hit`,
    "usage.unpriced": `{{share}} of tokens have no price; they add no cost.`,
    "model.share": `{{provider}} · {{share}} of {{what}}`,
    "model.cost": `Cost`,
    "model.tokens": `Tokens`,
    "model.perMillion": `Cost per 1M tokens`,
    "model.cacheHit": `Cache hit`,
    "model.close": `Close`,
    "model.what.cost": `cost`,
    "model.what.tokens": `tokens`,
    "panel.tab": `Quota`,
    "panel.title": `Quota`,
    "panel.titleWord": `Quota {{word}}`,
    "panel.folded": `Quota ({{providers}})`,
    "panel.foldedErrors": `Quota ({{providers}}, {{errors}})`,
    "panel.providers.one": `{{count}} provider`,
    "panel.providers.other": `{{count}} providers`,
    "panel.errors.one": `{{count}} error`,
    "panel.errors.other": `{{count}} errors`,
    "panel.loading": `Loading quota…`,
    "panel.notChecked": `not checked yet`,
    "panel.session": `Session`,
    "titlebar.more": `{{text}} +{{count}}`,
    "titlebar.title": `Quota: {{text}}. Opens the usage window.`,
    "composer.title": `Quota for the current model. Opens the usage window.`,
    "strip.previous": `Previous providers`,
    "strip.next": `More providers`,
    "menu.sessionUsage": `Quota usage for this session`,
    "toast.title": `Quota`,
    "toast.resetTitle": `Quota available`,
    "settings.title": `Quota`,
    "settings.loading": `Asking the server for the settings…`,
    "settings.unavailable": `OpenCode Quota's server plugin is not loaded on this server.`,
    "settings.error": `Could not load the settings: {{message}}`,
    "settings.intro": `Saved in settings.jsonc, which keeps your comments. Changes show in Quota's other places at once, and stay there after Save.`,
    "settings.unsaved.none": `No unsaved changes`,
    "settings.unsaved.one": `{{count}} unsaved change · shown live`,
    "settings.unsaved.other": `{{count}} unsaved changes · shown live`,
    "settings.save": `Save`,
    "settings.saved": `Saved`,
    "settings.discard": `Discard`,
    "settings.discard.title": `Discard your unsaved changes?`,
    "settings.discard.description": `The settings go back to what settings.jsonc holds.`,
    "settings.saveFailed": `Nothing was saved: {{message}}`,
    "settings.resetSection": `Reset section`,
    "settings.tuiOnly": `TUI only`,
    "settings.tuiName": `TUI: {{name}}`,
    "settings.savesAtOnce": `saves right away`,
    "settings.range.between": `{{min}}–{{max}}`,
    "settings.range.above": `above {{min}}`,
    "settings.range.atLeast": `at least {{min}}`,
    "settings.invalid": `Not a value this setting takes.`,
    "settings.fixed": `fixed`,
    "settings.custom": `custom…`,
    "settings.sub.bars": `Bars`,
    "settings.sub.names": `Names`,
    "settings.sub.numbers": `Numbers and times`,
    "settings.sub.strip": `Status strip`,
    "section.places": `Where quota shows`,
    "section.places.description": `Switch each place on or off.`,
    "section.sidebar": `Side panel`,
    "section.sidebar.description": `The Quota tab in a session's side region: every provider and row with its bar, percent and reset.`,
    "section.sidebar.tui": `Sidebar`,
    "section.collapsed": `Titlebar pill`,
    "section.collapsed.description": `One short line per provider in the titlebar. Click the pill to open the usage window.`,
    "section.collapsed.tui": `Collapsed`,
    "section.statusLine": `Bottom status strip`,
    "section.statusLine.description": `A thin line of quota across the bottom of the window.`,
    "section.statusLine.tui": `Status line`,
    "section.toast": `Toasts`,
    "section.toast.description": `Quota pops up in a toast at these moments.`,
    "section.toast.tui": `Toast`,
    "section.colors": `Colors`,
    "section.colors.description": `Each color follows the OpenCode theme until you pick one.`,
    "section.layout": `Layout`,
    "section.layout.description": `Spacing and bar shapes. Settings marked TUI only change only the terminal.`,
    "section.words": `Words`,
    "section.words.description": `Every place uses these words.`,
    "section.providers": `Providers`,
    "section.providers.description": `Every provider you are logged in to is checked unless you switch it off here.`,
    "section.checking": `Checking and prices`,
    "section.checking.description": `How often the plugin asks providers for new numbers, and where token prices come from.`,
    "section.plugin": `Plugin`,
    "section.plugin.description": `These switches save as soon as you click them.`,
    "section.plugin.tui": `Plugin tab`,
    "section.file": `Set in the file only`,
    "section.file.description": `These live only in settings.jsonc. Ask your agent, or open the file.`,
    "section.opencode": `Kept by OpenCode`,
    "section.opencode.description": `Not in settings.jsonc. OpenCode itself remembers these.`,
    "setting.sidebar.show": `Quota side panel`,
    "setting.sidebar.show.description": `The Quota tab in a session's side region.`,
    "setting.collapsed.show": `Titlebar pill`,
    "setting.collapsed.show.description": `One short line per provider in the titlebar.`,
    "setting.statusLine.show": `Bottom status strip`,
    "setting.statusLine.show.description": `Quota along the bottom of the window. Off, the pill above the message box hides too.`,
    "setting.toast.show": `Toasts`,
    "setting.toast.show.description": `Quota toasts after replies, compaction and failures.`,
    "setting.sidebar.sessionTokens": `Session tokens line`,
    "setting.sidebar.sessionTokens.description": `This session's token count under the providers.`,
    "setting.sidebar.runsOut": `Runs out in …`,
    "setting.sidebar.runsOut.description": `Under a row, when that limit, used at your pace so far, runs out before its reset.`,
    "setting.collapsed.runsOut": `Runs out in …`,
    "setting.collapsed.runsOut.description": `Under the provider, when its limit runs out before the reset at your pace.`,
    "setting.statusLine.withSidePanel": `Next to the side panel`,
    "setting.statusLine.withSidePanel.description": `Desktop only; the terminal has its own setting. Also show the strip while the Quota tab shows in the side panel. Off, the strip hides while that tab shows.`,
    "setting.statusLine.composerPill": `Pill above the message box`,
    "setting.statusLine.composerPill.description": `Desktop only. The current model's limit in a pill above the message box; the strip at the bottom stays either way.`,
    "setting.statusLine.home": `On the Home screen`,
    "setting.statusLine.home.description": `Show the strip on Home too, before you open a session.`,
    "setting.statusLine.detail": `Show`,
    "setting.statusLine.detail.description": `How much each provider shows on the strip.`,
    "setting.statusLine.runsOut": `Runs out in …`,
    "setting.statusLine.runsOut.description": `After the provider, when its limit runs out before the reset.`,
    "setting.statusLine.width": `Width`,
    "setting.statusLine.width.description": `The most columns the line takes, in columns; 0 uses all the free space.`,
    "setting.statusLine.autoScrollSeconds": `Scroll by itself`,
    "setting.statusLine.autoScrollSeconds.description": `Seconds between scroll steps when not every provider fits; 0 is off.`,
    "setting.toast.afterReply": `After each reply`,
    "setting.toast.afterReply.description": `Show quota after the AI answers: never, always, or only when a limit is getting low.`,
    "setting.toast.afterQuestion": `After a question to you`,
    "setting.toast.afterQuestion.description": `Show quota when the AI stops to ask you something.`,
    "setting.toast.afterCompaction": `After compaction`,
    "setting.toast.afterCompaction.description": `Show quota after OpenCode shortens the chat history.`,
    "setting.toast.whenAllFail": `When every provider fails`,
    "setting.toast.whenAllFail.description": `Say so in a toast when no provider could be checked.`,
    "setting.toast.resetNotice": `When a limit resets`,
    "setting.toast.resetNotice.description": `A notice when a used limit refills.`,
    "setting.toast.layout": `Layout`,
    "setting.toast.layout.description": `Grouped: one line per row under its provider. Detailed: two lines per row.`,
    "setting.toast.seconds": `Stays on screen`,
    "setting.toast.seconds.description": `How long a quota toast stays, in seconds.`,
    "setting.toast.sessionTokens": `Session tokens line`,
    "setting.toast.sessionTokens.description": `This session's token count in the toast.`,
    "setting.toast.runsOut": `Runs out in …`,
    "setting.toast.runsOut.description": `After a row, when that limit runs out before its reset at your pace.`,
    "setting.colors.good": `Plenty left`,
    "setting.colors.warning": `Getting low`,
    "setting.colors.low": `Almost out`,
    "setting.colors.empty": `Used part of a bar`,
    "setting.colors.title": `Panel title`,
    "setting.colors.provider": `Provider names`,
    "setting.colors.account": `Accounts (Pro, …)`,
    "setting.colors.label": `Row labels`,
    "setting.colors.percent": `Percent numbers`,
    "setting.colors.reset": `Reset times`,
    "setting.colors.value": `Balances, other text`,
    "setting.colors.error": `Errors`,
    "setting.colors.statusName": `Provider names on the strip`,
    "setting.colors.separator": `Separators`,
    "setting.colors.arrows": `‹ +N › arrows`,
    "setting.colors.levelBy": `Bar colors follow`,
    "setting.colors.levelBy.description": `The share left, or how fast you use it against even use until the reset.`,
    "setting.colors.warningBelow": `'Getting low' below`,
    "setting.colors.warningBelow.description": `Percent left under which a bar turns to the 'getting low' color.`,
    "setting.colors.lowBelow": `'Almost out' below`,
    "setting.colors.lowBelow.description": `Percent left under which a bar turns to the 'almost out' color.`,
    "setting.layout.bar": `Bar shape`,
    "setting.layout.bar.description": `How bars are drawn in the terminal.`,
    "setting.layout.barWidth": `Bar width`,
    "setting.layout.barWidth.description": `Fill the space the other columns leave, or a fixed number of columns.`,
    "setting.layout.evenUse": `Even-use mark`,
    "setting.layout.evenUse.description": `A thin mark in each bar where even use would be now.`,
    "setting.layout.indent": `Row indent`,
    "setting.layout.indent.description": `Spaces before each row.`,
    "setting.layout.labelWidth": `Label width`,
    "setting.layout.labelWidth.description": `The most letters a row name takes.`,
    "setting.layout.providerGap": `Between providers`,
    "setting.layout.providerGap.description": `Empty lines between providers in the side panel.`,
    "setting.layout.separator": `Separator`,
    "setting.layout.separator.description": `What goes between providers on the status strip.`,
    "setting.words.percent": `Percent and its bar`,
    "setting.words.percent.description": `How a percent reads, which way the bars and their even-use marks fill, and the open side tab title's word.`,
    "setting.words.reset": `Reset times`,
    "setting.words.reset.description": `How a reset time reads. The TUI's Limits tab always shows exact times.`,
    "setting.words.resetDecimals": `Decimals`,
    "setting.words.resetDecimals.description": `Decimals in the decimal reset style.`,
    "setting.words.rowNames": `Row names`,
    "setting.words.rowNames.description": `Short (5h, 7d) or full (Weekly). A row you renamed keeps your name.`,
    "setting.words.detail": `Extra rows`,
    "setting.words.detail.description": `Also show supplementary rows, like code review or extra usage.`,
    "setting.words.onlyCurrentModel": `Only the current model's providers`,
    "setting.words.onlyCurrentModel.description": `Show only the providers serving the current model, instead of every provider.`,
    "setting.words.sessionTokens": `Session tokens count`,
    "setting.words.sessionTokens.description": `Count this chat only, or add its subagent sessions.`,
    "setting.providers.cursor.plan": `Cursor plan`,
    "setting.providers.cursor.plan.description": `The API use your plan includes, shown as a percent.`,
    "setting.providers.cursor.includedApiUsd": `Cursor included API budget`,
    "setting.providers.cursor.includedApiUsd.description": `Dollars a month to use instead of the plan's. Empty uses the plan's.`,
    "setting.providers.cursor.billingCycleStartDay": `Cursor billing day`,
    "setting.providers.cursor.billingCycleStartDay.description": `The day of the month your Cursor bill renews. Empty uses the calendar month.`,
    "setting.providers.openai.codexCliSource": `Codex CLI quota`,
    "setting.providers.openai.codexCliSource.description": `Read the ChatGPT quota of the account the Codex CLI is signed in to, as a second OpenAI account.`,
    "setting.providers.opencode.monthlyLimitUsd": `OpenCode Zen monthly budget`,
    "setting.providers.opencode.monthlyLimitUsd.description": `Dollars a month to use instead of the Console's budget. Empty uses the Console's.`,
    "setting.providers.checking.minIntervalMs": `Check for new numbers`,
    "setting.providers.checking.minIntervalMs.description": `Wait at least this long between provider checks.`,
    "setting.providers.checking.requestTimeoutMs": `Slow provider: give up`,
    "setting.providers.checking.requestTimeoutMs.description": `Stop waiting for a provider after this long.`,
    "setting.providers.checking.waitForQuotaReset": `Wait for the reset when a model hits its limit`,
    "setting.providers.checking.waitForQuotaReset.description": `On: wait until 1 minute after the used-up limit resets (at most 5 hours). Off: retry like normal.`,
    "setting.providers.pricing.source": `Prices from`,
    "setting.providers.pricing.source.description": `Which token price list the cost estimate uses.`,
    "setting.providers.pricing.autoRefreshDays": `Download new prices`,
    "setting.providers.pricing.autoRefreshDays.description": `Days between downloads of new prices from models.dev.`,
    "setting.system.oldCommands": `Old command names`,
    "setting.system.oldCommands.description": `List the 4.x and 5.x /tokens_* commands. The / list changes after a restart.`,
    "setting.system.exportFile": `Quota file (JSON)`,
    "setting.system.exportFile.description": `Write quota to a JSON file for status bars and scripts.`,
    "setting.system.telemetry": `OpenTelemetry metrics`,
    "setting.system.telemetry.description": `Publish quota and cache-age numbers through OpenCode's OpenTelemetry.`,
    "setting.providers.custom": `Custom providers`,
    "setting.providers.custom.description": `Definitions of extra providers. Switch each on under Providers.`,
    "setting.providers.anthropic.binaryPath": `Claude CLI path`,
    "setting.providers.anthropic.binaryPath.description": `The command the plugin runs for Claude limits.`,
    "setting.system.exportPath": `Quota file path`,
    "setting.system.exportPath.description": `Where the JSON quota file goes. Empty uses the cache folder.`,
    "setting.version": `Settings version`,
    "setting.version.description": `Written by the plugin.`,
    "option.statusLine.detail.auto": `as much as fits`,
    "option.statusLine.detail.one": `one provider, big bar`,
    "option.statusLine.detail.full": `bar, % and reset`,
    "option.statusLine.detail.bar": `bar and %`,
    "option.statusLine.detail.reset": `% and reset`,
    "option.statusLine.detail.numbers": `% only`,
    "option.toast.afterReply.off": `off`,
    "option.toast.afterReply.always": `always`,
    "option.toast.afterReply.low": `only when getting low`,
    "option.toast.resetNotice.off": `off`,
    "option.toast.resetNotice.weekly": `weekly limits`,
    "option.toast.resetNotice.all": `every limit`,
    "option.toast.layout.grouped": `Grouped`,
    "option.toast.layout.detailed": `Detailed`,
    "option.colors.levelBy.left": `the share left`,
    "option.colors.levelBy.pace": `your pace`,
    "option.layout.bar.blocks": `▇▇▇░ blocks`,
    "option.layout.bar.shades": `▓▓░ shades`,
    "option.layout.bar.line": `━━─ line`,
    "option.layout.bar.squares": `■■□ squares`,
    "option.layout.bar.dots": `●●○ dots`,
    "option.layout.bar.none": `no bars`,
    "option.words.percent.left": `58% left`,
    "option.words.percent.remaining": `58% remaining`,
    "option.words.percent.bare": `58%`,
    "option.words.percent.used": `42% used`,
    "option.words.reset.smart": `2h 14m · 5.1d`,
    "option.words.reset.exact": `2h 14m · 5d 3h 20m`,
    "option.words.reset.compact": `2h14m · 5d3h20m`,
    "option.words.reset.short": `2h · 5d 3h`,
    "option.words.reset.decimal": `2.2h · 5.1d`,
    "option.words.reset.percent": `62% · 5d`,
    "option.words.rowNames.short": `5h, 7d, 30d`,
    "option.words.rowNames.full": `Weekly, Daily, …`,
    "option.words.detail.summary": `main rows only`,
    "option.words.detail.detailed": `all rows`,
    "option.words.sessionTokens.current": `this session`,
    "option.words.sessionTokens.tree": `with subagents`,
    "option.providers.cursor.plan.none": `not set`,
    "option.providers.cursor.plan.pro": `Pro`,
    "option.providers.cursor.plan.pro-plus": `Pro+`,
    "option.providers.cursor.plan.ultra": `Ultra`,
    "option.providers.pricing.source.auto": `newest list`,
    "option.providers.pricing.source.bundled": `built-in list only`,
    "option.providers.pricing.source.runtime": `downloaded list only`,
    "option.providers.checking.requestTimeoutMs.unset": `each provider's own`,
    "option.minutes": `every {{count}} min`,
    "option.seconds": `after {{count}} s`,
    "option.color.theme": `the theme's`,
    "option.color.text": `text`,
    "option.color.muted": `muted`,
    "option.color.accent": `accent`,
    "option.color.green": `green`,
    "option.color.yellow": `yellow`,
    "option.color.red": `red`,
    "option.color.blue": `blue`,
    "option.color.bar": `bar color`,
    "preset.toast": `When toasts show`,
    "preset.colors": `Color preset`,
    "preset.layout": `Layout preset`,
    "preset.words": `Wording`,
    "preset.description": `Sets the lines below in one click.`,
    "preset.toast.only failures": `only failures`,
    "preset.toast.quiet": `quiet`,
    "preset.toast.normal": `normal`,
    "preset.toast.every reply": `every reply`,
    "preset.colors.theme colors": `theme colors`,
    "preset.colors.grey": `grey`,
    "preset.layout.compact": `compact`,
    "preset.layout.normal": `normal`,
    "preset.layout.large": `large`,
    "preset.words.normal": `normal`,
    "preset.words.short": `short`,
    "preset.words.spelled out": `spelled out`,
    "editor.summary": `Providers and rows: show, hide, order`,
    "editor.summaryNames": `Providers and rows: show, hide, order, rename`,
    "editor.summaryWindow": `Providers: show, hide, order, pick the window`,
    "editor.empty": `Providers show here once quota has checked them.`,
    "editor.show": `Show {{name}}`,
    "editor.rename": `Your name for {{name}}`,
    "editor.window": `Window {{name}} shows`,
    "editor.up": `Move {{name}} up`,
    "editor.down": `Move {{name}} down`,
    "editor.allProviders": `All providers`,
    "editor.allProvidersNote": `a pick below wins`,
    "editor.sameAsAll": `same as all`,
    "settings.window.lowest": `lowest left`,
    "providers.builtIn": `Built-in`,
    "providers.found": `found`,
    "providers.failing": `found · failing`,
    "providers.notFound": `not found`,
    "providers.defined.one": `{{count}} defined`,
    "providers.defined.other": `{{count}} defined`,
    "providers.switch": `Check {{name}}`,
    "providers.custom": `Custom providers`,
    "providers.custom.local": `A local estimate: sends nothing.`,
    "providers.custom.remote": `Sends the key in {{key}} to {{url}}.`,
    "providers.custom.insecure": `Plain http: the key travels unencrypted.`,
    "providers.custom.changed": `Changed since you reviewed it; look again.`,
    "plugin.notices": `Notices`,
    "plugin.noNotices": `No notices right now.`,
    "plugin.status": `Setup check (/quota_status)`,
    "plugin.statusLoading": `Running the setup check…`,
    "plugin.copy": `Copy`,
    "plugin.copied": `Copied`,
    "plugin.loadFailed": `Could not load: {{message}}`,
    "file.default": `default: {{value}}`,
    "file.open": `Open settings.jsonc`,
    "file.reveal": `Show in folder`,
    "file.copyPath": `Copy path`,
    "opencode.panel": `Side panel open`,
    "opencode.panel.description": `Whether the Quota tab shows in full or folded to one line per provider. OpenCode's plugin storage remembers it.`,
    "opencode.theme": `Theme and light or dark`,
    "opencode.theme.description": `Quota's colors follow OpenCode's theme and mode.`,
    "opencode.openSettings": `Open OpenCode's settings`,
  },
  P = new Intl.Segmenter(`en`, { granularity: `grapheme` }),
  F =
    /^[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u,
  ee = /\p{Emoji_Presentation}|\uFE0F/u,
  te = /^[\p{Cc}\p{Cf}\p{Mn}\p{Me}]+$/u;
function ne(e) {
  return te.test(e) ? 0 : F.test(e) || ee.test(e) ? 2 : 1;
}
function I(e) {
  let t = 0;
  for (let { segment: n } of P.segment(e)) t += ne(n);
  return t;
}
function re(e, t) {
  let n = ``,
    r = 0;
  for (let { segment: i } of P.segment(e)) {
    if (((r += ne(i)), r > t)) break;
    n += i;
  }
  return n;
}
function ie(e, t) {
  return e + ` `.repeat(Math.max(0, t - I(e)));
}
var ae = new Intl.NumberFormat(`en-US`, { style: `currency`, currency: `USD` }),
  oe = new Intl.NumberFormat(`en-US`, {
    notation: `compact`,
    minimumSignificantDigits: 3,
    maximumSignificantDigits: 3,
  }),
  se = new Intl.NumberFormat(`en-US`, { maximumFractionDigits: 0 });
function L(e) {
  let t = ae.format(e);
  return e > 0 && t === `$0.00` ? `<$0.01` : t;
}
function R(e) {
  let t = Math.round(e);
  return t < 1e3 ? String(t) : oe.format(t);
}
function ce(e) {
  return se.format(Math.round(e));
}
function z(e) {
  if (e === 0) return `0%`;
  let t = (e * 100).toFixed(1);
  return e > 0 && t === `0.0` ? `<0.1%` : `${t}%`;
}
var le = {
    percent: `left`,
    reset: `smart`,
    resetDecimals: 1,
    rowNames: `short`,
    detail: `summary`,
    onlyCurrentModel: !1,
    sessionTokens: `current`,
  },
  ue = { left: `left`, remaining: `remaining`, bare: ``, used: `used` };
function de(e) {
  return ue[e.percent];
}
function fe(e) {
  return Math.max(0, Math.min(100, Math.round(e)));
}
function pe(e, t) {
  let n = fe(t);
  return e.percent === `used` ? 100 - n : n;
}
function me(e, t) {
  return e.percent === `used` ? 100 - t : t;
}
function he(e, t, n) {
  let r = pe(e, t),
    i = n ? de(e) : ``;
  return i ? `${r}% ${i}` : `${r}%`;
}
function ge(e, t, n) {
  if (!(e > 0)) return `now`;
  let r = Math.ceil(e / 6e4);
  if (t === `smart` && r >= 720) {
    let e = Math.round(r / 60);
    return e < 24 ? `${e}h` : `${(Math.round(r / 144) / 10).toFixed(1)}d`;
  }
  if (t === `decimal`) return r >= 1440 ? `${(r / 1440).toFixed(n)}d` : `${(r / 60).toFixed(n)}h`;
  let i = Math.floor(r / 1440),
    a = Math.floor((r % 1440) / 60),
    o = r % 60,
    s = [i && `${i}d`, a && `${a}h`, o && `${o}m`].filter((e) => !!e);
  return (t === `short` && (s = s.slice(0, i ? 2 : 1)), s.join(t === `compact` ? `` : ` `));
}
function _e(e, t) {
  if (e === void 0) return;
  let n = Math.floor((t - e) / 6e4);
  return n < 1
    ? `checked just now`
    : n < 60
      ? `checked ${n} min ago`
      : n < 1440
        ? `checked ${Math.floor(n / 60)} h ago`
        : `checked ${Math.floor(n / 1440)} d ago`;
}
function ve(e) {
  return ge(e, `short`, 0).split(` `)[0];
}
var ye = {
  blocks: [`█`, `░`],
  shades: [`▓`, `░`],
  line: [`━`, `─`],
  squares: [`■`, `□`],
  dots: [`●`, `○`],
};
function be(e, t, n) {
  if (e === `none` || n <= 0) return [``, ``];
  let [r, i] = ye[e],
    a = Math.round((fe(t) / 100) * n);
  return [r.repeat(a), i.repeat(n - a)];
}
function xe(e, t) {
  return Math.max(0, Math.min(t - 1, Math.round((e / 100) * t)));
}
function Se(e, t) {
  let n = fe(e);
  return n < t.lowBelow ? `low` : n < t.warningBelow ? `warning` : `good`;
}
function Ce(e, t) {
  return e.kind === `spare`
    ? `good`
    : e.kind === `on_track`
      ? fe(t) >= e.evenLeft
        ? `good`
        : `warning`
      : e.early
        ? void 0
        : `low`;
}
function we(e, t, n) {
  return e.levelBy === `pace` && n ? n : Se(t, e);
}
function Te(e) {
  return e.replace(/\B(?=(\d{3})+(?!\d))/gu, `,`);
}
function Ee(e) {
  let { unit: t } = e;
  if (t.kind === `currency`) {
    let n = Number(e.decimal),
      r = n < 0 ? `-` : ``,
      [i = `0`, a = `00`] = Math.abs(n).toFixed(2).split(`.`),
      o = `${Te(i)}.${a}`;
    return t.code === `USD` ? `${r}$${o}` : `${r}${o} ${t.code}`;
  }
  let [n = `0`, r] = e.decimal.replace(/^-/u, ``).split(`.`),
    i = `${e.decimal.startsWith(`-`) ? `-` : ``}${Te(n)}${r ? `.${r}` : ``}`;
  return t.kind === `custom`
    ? `${i} ${t.symbol}`
    : t.unit === `unit`
      ? i
      : `${i} ${n === `1` && !r ? t.unit : `${t.unit}s`}`;
}
function De(e) {
  if (e.text !== void 0) return e.text;
  if (e.amount) {
    let t = Ee(e.amount);
    return e.type === `balance` ? `${t} left` : e.type === `usage` ? `${t} used` : t;
  }
  return e.remaining
    ? `${Ee(e.remaining)} left`
    : e.used && e.limit
      ? `${Ee(e.used)}/${Ee(e.limit)}`
      : e.used
        ? `${Ee(e.used)} used`
        : e.flag === void 0
          ? ``
          : e.flag
            ? `Enabled`
            : `Disabled`;
}
function Oe(e) {
  let t = e.cachedInput > 0 ? ` (${R(e.cachedInput)})` : ``;
  return `${R(e.input)}${t} in · ${R(e.output)} out`;
}
var ke = 2e5,
  Ae = 0.5;
function je(e) {
  let t = e.input + e.cacheRead + e.cacheWrite;
  if (t <= 0 || e.cacheRead + e.cacheWrite <= 0) return;
  let n = e.cacheRead / t,
    r = t >= ke;
  return { share: n, text: `${Math.floor((e.cacheRead * 100) / t)}%`, judged: r, low: r && n < Ae };
}
function Me(e, t) {
  return t <= 0 ? `` : ie(I(e) > t ? `${re(e, t - 1).trimEnd()}…` : e, t);
}
var Ne = `[id]`,
  Pe = String.raw`(?:\[(?:"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|[^\]"'])*\]?|\\"(?:[^\\]|\\(?!"))*(?:\\")?|"(?:[^"\\]|\\.)*"?|'(?:[^'\\]|\\.)*'?|[^\s"'&,;}]+)`,
  Fe = String.raw`(\\?["']?\s*[:=]\s*)`;
(String.raw`\b([A-Za-z_][\w-]{0,63})${Fe}${Pe}`,
  RegExp(
    `\\b((?:[A-Za-z0-9]+[_-])*(?:account|team|org|organization|user|session)[_-]?ids?)${Fe}${Pe}`,
    `giu`,
  ),
  `${Ne}`);
function Ie(e) {
  let t = Math.max(1, Math.ceil(e / 6e4));
  return t < 60 ? `${t}m` : `${Math.ceil(t / 60)}h`;
}
function Le(e, t, n) {
  switch (e.code) {
    case `not_configured`:
      return `Not set up`;
    case `login_expired`:
      return `Sign in again`;
    case `no_plan`:
      return `No active plan`;
    case `rate_limited`:
      return e.retryAtMs !== void 0 && e.retryAtMs > n
        ? `Rate limited, retry in ${Ie(e.retryAtMs - n)}`
        : `Rate limited`;
    case `timeout`:
      return `Timed out`;
    case `network`:
      return `Can't reach ${t}`;
    case `provider_error`:
      return e.status === void 0 ? `Provider error` : `Provider error ${e.status}`;
    case `bad_response`:
      return `Unexpected reply`;
    case `no_data`:
      return `Nothing reported`;
    case `local_tool`:
      return `${e.tool ?? `Local tool`} ${e.missing ? `not found` : `failed`}`;
    case `internal`:
      return `Couldn't read`;
  }
}
var Re = 36e5,
  ze = 24 * Re,
  B = {
    rpm: { label: `Per minute`, short: `1m`, lengthMs: 6e4, resets: !1 },
    hour: { label: `Hourly`, short: `1h`, lengthMs: Re, resets: !0 },
    five_hour: { label: `5h`, short: `5h`, lengthMs: 5 * Re, resets: !0 },
    session: { label: `Session`, short: `Sess`, resets: !1 },
    day: { label: `Daily`, short: `1d`, lengthMs: ze, resets: !0 },
    week: { label: `Weekly`, short: `7d`, lengthMs: 7 * ze, resets: !0 },
    month: { label: `Monthly`, short: `30d`, resets: !0 },
    year: { label: `Yearly`, short: `1y`, resets: !0 },
    mcp: { label: `MCP`, short: `MCP`, resets: !1 },
    code_review: { label: `Code review`, short: `Rev`, resets: !1 },
  };
function Be(e) {
  return typeof e == `string` && Object.hasOwn(B, e);
}
var Ve = 5,
  He = 0.1;
function Ue(e) {
  let t = Date.parse(e.resetsAt ?? ``);
  if (!Number.isFinite(t)) return;
  let n = Date.parse(e.windowStartedAt ?? ``),
    r = e.window ? B[e.window].lengthMs : void 0,
    i = Number.isFinite(n) ? n : t - (r ?? NaN);
  return i < t ? { startMs: i, endMs: t } : void 0;
}
function We(e, t) {
  let n = Ue(e);
  if (e.percentRemaining === void 0 || !n || t < n.startMs || t >= n.endMs) return;
  let r = n.endMs - n.startMs,
    i = t - n.startMs,
    a = ((n.endMs - t) / r) * 100,
    o = Math.max(0, Math.min(100, e.percentRemaining));
  return o > a + Ve
    ? { evenLeft: a, kind: `spare` }
    : o >= a - Ve
      ? { evenLeft: a, kind: `on_track` }
      : i < r * He
        ? { evenLeft: a, kind: `fast`, early: !0 }
        : o === 0
          ? { evenLeft: a, kind: `fast` }
          : { evenLeft: a, kind: `fast`, runsOutInMs: (o / (100 - o)) * i };
}
function Ge(e, t, n) {
  let { window: r } = e.row;
  if (n.names === `label` || !r) return e.label;
  let i = B[r].short;
  return n.words.rowNames === `full` ||
    e.named ||
    t.rows.some((t) => t !== e && t.row.window && B[t.row.window].short === i)
    ? e.label
    : i;
}
var Ke = `/`;
function qe(e) {
  return e.startsWith(Ke);
}
function Je(e, t) {
  return e ? (qe(e) ? e : `${t}${e}`) : ``;
}
function Ye(e) {
  return qe(e) ? e.slice(1) : e;
}
function Xe(e) {
  return e === `percent` ? `short` : e;
}
function Ze(e, t) {
  let n = t.percent === `used` ? 100 - e.evenLeft : e.evenLeft;
  return `${Ke}${Math.round(n)}%`;
}
function Qe(e, t, n) {
  return e.kind === `spare`
    ? `plenty to spare`
    : e.kind === `on_track`
      ? `on track`
      : e.runsOutInMs === void 0
        ? `faster than it refills`
        : `runs out in ${ge(e.runsOutInMs, t, n.resetDecimals)}`;
}
function $e(e, t) {
  return t === `all`
    ? !0
    : t === `fast`
      ? e.kind === `fast`
      : t === `runsOut` && e.runsOutInMs !== void 0;
}
function V(e, t, n) {
  let { row: r } = e,
    { words: i, nowMs: a } = n,
    o = Ge(e, t, n),
    s = r.percentRemaining;
  if (s === void 0) {
    let e =
      n.codexCredits === `compact` &&
      r.id === `openai.codex_credits` &&
      r.type === `balance` &&
      r.text === void 0 &&
      r.amount?.unit.kind === `count` &&
      r.amount.unit.unit === `credit`
        ? Ee({ ...r.amount, unit: { kind: `count`, unit: `unit` } })
        : void 0;
    return { id: r.id, name: o, value: e ?? De(r), reset: ``, shortReset: `` };
  }
  let c = n.percent === `words` || (n.percent === `usedWord` && i.percent === `used`),
    l = n.times ?? i.reset,
    u = Date.parse(r.resetsAt ?? ``),
    d = (e) => (Number.isFinite(u) ? ge(u - a, e, i.resetDecimals) : ``),
    f = We(r, a),
    p = Number.isFinite(u) ? ve(u - a) : ``,
    m = l === `percent` ? (f ? `${Ze(f, i)} ${p}` : p) : d(l),
    h = f && Ce(f, s);
  return {
    id: r.id,
    name: o,
    percent: s,
    ...(h ? { paceLevel: h } : {}),
    value: he(i, s, c),
    reset: m,
    shortReset: d(`short`),
    ...(n.evenUse && f ? { evenLeft: f.evenLeft } : {}),
    ...(f && $e(f, n.pace) ? { pace: { words: Qe(f, Xe(l), i), fast: f.kind === `fast` } } : {}),
  };
}
function et(e, t) {
  return e.name === `Claude API` && e.error?.code === `not_configured`
    ? `Set ANTHROPIC_CONSOLE_ORGANIZATION`
    : e.error
      ? Le(e.error, e.name, t)
      : void 0;
}
function tt(e, t) {
  return e && [`openai.codex_credits`, `anthropic-api.balance`].includes(e.id) && t
    ? `${e.value} (${t})`
    : void 0;
}
var nt = [`text`, `muted`, `accent`, `green`, `yellow`, `red`, `blue`, `bar`],
  rt = [`names`, `rowOrder`, `window`],
  it = new Set([`providers.checking.requestTimeoutMs`]),
  at = `changed since you reviewed it; look again`;
function ot(e, t, n) {
  let r = t.split(`.`),
    i = e;
  for (let e of r.slice(0, -1)) ((i[e] ??= {}), (i = i[e]));
  i[r[r.length - 1]] = n;
}
var H = (e) => ({ kind: `boolean`, default: e }),
  U = (e, t) => ({ kind: `choice`, values: e, default: t }),
  st = (e) => ({ kind: `number`, integer: !1, above: 0, default: e }),
  W = (e, t) => ({ kind: `number`, integer: !0, min: e, max: t }),
  ct = { kind: `number`, integer: !1, above: 0, nullable: !0, default: null },
  lt = {
    version: { ...W(6, 6), default: 6 },
    "sidebar.show": H(!0),
    "sidebar.sessionTokens": H(!0),
    "sidebar.runsOut": H(!0),
    "sidebar.hidden": { kind: `strings`, default: [] },
    "sidebar.providerOrder": { kind: `strings`, default: [] },
    "sidebar.rowOrder": { kind: `rowOrder`, default: {} },
    "sidebar.names": { kind: `names`, default: {} },
    "collapsed.show": H(!0),
    "collapsed.runsOut": H(!1),
    "collapsed.hidden": { kind: `strings`, default: [] },
    "collapsed.providerOrder": { kind: `strings`, default: [] },
    "collapsed.rowOrder": { kind: `rowOrder`, default: {} },
    "collapsed.window": { kind: `window`, default: {} },
    "statusLine.show": H(!0),
    "statusLine.withSidebar": H(!1),
    "statusLine.withSidePanel": H(!0),
    "statusLine.composerPill": H(!0),
    "statusLine.runsOut": H(!1),
    "statusLine.hidden": { kind: `strings`, default: [] },
    "statusLine.providerOrder": { kind: `strings`, default: [] },
    "statusLine.rowOrder": { kind: `rowOrder`, default: {} },
    "statusLine.window": { kind: `window`, default: {} },
    "statusLine.detail": U([`auto`, `one`, `full`, `bar`, `reset`, `numbers`], `auto`),
    "statusLine.width": { ...W(0, 1e3), default: 0 },
    "statusLine.autoScrollSeconds": { ...W(0, 600), default: 0 },
    "statusLine.home": H(!1),
    "toast.show": H(!0),
    "toast.runsOut": H(!0),
    "toast.hidden": { kind: `strings`, default: [] },
    "toast.providerOrder": { kind: `strings`, default: [] },
    "toast.rowOrder": { kind: `rowOrder`, default: {} },
    "toast.names": { kind: `names`, default: {} },
    "toast.afterReply": U([`off`, `always`, `low`], `low`),
    "toast.afterQuestion": H(!1),
    "toast.afterCompaction": H(!0),
    "toast.whenAllFail": H(!0),
    "toast.resetNotice": U([`off`, `weekly`, `all`], `off`),
    "toast.layout": U([`grouped`, `detailed`], `grouped`),
    "toast.seconds": { ...W(1, 120), default: 9 },
    "toast.sessionTokens": H(!0),
    "colors.good": { kind: `color`, default: void 0 },
    "colors.warning": { kind: `color`, default: void 0 },
    "colors.low": { kind: `color`, default: void 0 },
    "colors.empty": { kind: `color`, default: void 0 },
    "colors.title": { kind: `color`, default: void 0 },
    "colors.provider": { kind: `color`, default: void 0 },
    "colors.account": { kind: `color`, default: void 0 },
    "colors.label": { kind: `color`, default: void 0 },
    "colors.percent": { kind: `color`, default: void 0 },
    "colors.reset": { kind: `color`, default: void 0 },
    "colors.value": { kind: `color`, default: void 0 },
    "colors.error": { kind: `color`, default: void 0 },
    "colors.statusName": { kind: `color`, default: void 0 },
    "colors.separator": { kind: `color`, default: void 0 },
    "colors.arrows": { kind: `color`, default: void 0 },
    "colors.levelBy": U([`left`, `pace`], `left`),
    "colors.warningBelow": { ...W(0, 100), default: 50 },
    "colors.lowBelow": { ...W(0, 100), default: 20 },
    "layout.bar": U([`blocks`, `shades`, `line`, `squares`, `dots`, `none`], `blocks`),
    "layout.barWidth": { ...W(1, 30), word: `fill`, default: `fill` },
    "layout.evenUse": H(!0),
    "layout.indent": { ...W(0, 4), default: 1 },
    "layout.labelWidth": { ...W(3, 20), default: 8 },
    "layout.providerGap": { ...W(0, 2), default: 1 },
    "layout.separator": { kind: `separator`, maxLength: 5, default: ` · ` },
    "words.percent": U([`left`, `remaining`, `bare`, `used`], `left`),
    "words.reset": U([`smart`, `exact`, `compact`, `short`, `decimal`, `percent`], `smart`),
    "words.resetDecimals": { ...W(0, 4), default: 1 },
    "words.rowNames": U([`short`, `full`], `short`),
    "words.detail": U([`summary`, `detailed`], `summary`),
    "words.onlyCurrentModel": H(!1),
    "words.sessionTokens": U([`current`, `tree`], `current`),
    "providers.off": { kind: `providers`, default: [] },
    "providers.custom": { kind: `customProviders`, default: [], fileOnly: !0 },
    "providers.anthropic.binaryPath": {
      kind: `path`,
      allowCommand: !0,
      default: `claude`,
      fileOnly: !0,
    },
    "providers.cursor.plan": U([`none`, `pro`, `pro-plus`, `ultra`], `none`),
    "providers.cursor.includedApiUsd": ct,
    "providers.cursor.billingCycleStartDay": { ...W(1, 28), nullable: !0, default: null },
    "providers.openai.codexCliSource": H(!1),
    "providers.opencode.monthlyLimitUsd": ct,
    "providers.checking.minIntervalMs": st(3e5),
    "providers.checking.requestTimeoutMs": st(5e3),
    "providers.checking.waitForQuotaReset": H(!0),
    "providers.pricing.source": U([`auto`, `bundled`, `runtime`], `auto`),
    "providers.pricing.autoRefreshDays": { ...W(1), default: 7 },
    "system.exportFile": H(!1),
    "system.exportPath": { kind: `path`, allowEmpty: !0, default: ``, fileOnly: !0 },
    "system.telemetry": H(!1),
    "system.oldCommands": H(!0),
  },
  ut = [`sidebar`, `collapsed`, `statusLine`, `toast`, `colors`, `layout`, `words`],
  dt = {
    good: `green`,
    warning: `yellow`,
    low: `red`,
    empty: `muted`,
    title: `text`,
    provider: `text`,
    account: `muted`,
    label: `text`,
    percent: `bar`,
    reset: `muted`,
    value: `muted`,
    error: `red`,
    statusName: `muted`,
    separator: `muted`,
    arrows: `accent`,
  };
function ft(e, t) {
  return t === null
    ? e.nullable === !0
    : (e.word !== void 0 && t === e.word) ||
        (typeof t == `number` &&
          Number.isFinite(t) &&
          (!e.integer || Number.isInteger(t)) &&
          (e.min === void 0 || t >= e.min) &&
          (e.above === void 0 || t > e.above) &&
          (e.max === void 0 || t <= e.max));
}
function pt(e) {
  return Array.isArray(e) && e.every((e) => typeof e == `string`);
}
function mt(e, t) {
  let n = { valid: !1 };
  switch (e.kind) {
    case `boolean`:
      return typeof t == `boolean` ? { value: t, valid: !0 } : n;
    case `choice`:
      return typeof t == `string` && e.values.includes(t) ? { value: t, valid: !0 } : n;
    case `number`:
      return ft(e, t) ? { value: t, valid: !0 } : n;
    case `strings`:
      return pt(t) ? { value: t, valid: !0 } : n;
    case `separator`:
      return typeof t == `string` && t.length <= e.maxLength ? { value: t, valid: !0 } : n;
    case `color`:
      return t === void 0 ||
        nt.includes(String(t)) ||
        (typeof t == `string` && /^#[0-9a-f]{6}$/iu.test(t))
        ? { value: t, valid: !0 }
        : n;
    case `names`:
    case `rowOrder`:
    case `window`: {
      if (!o(t)) return n;
      let r = Object.entries(t),
        i = (t) =>
          e.kind === `names`
            ? typeof t == `string`
            : e.kind === `rowOrder`
              ? pt(t)
              : t === `lowest` || Be(t),
        a = r.filter(([, e]) => i(e));
      return { value: Object.fromEntries(a), valid: a.length === r.length };
    }
    default:
      return n;
  }
}
function ht(e, t = !1) {
  let n = {},
    r = ut;
  for (let [i, a] of Object.entries(lt)) {
    if (t && !r.includes(i.split(`.`)[0])) continue;
    let o = Object.hasOwn(e, i) ? e[i] : void 0,
      s = o === void 0 ? void 0 : mt(a, o).value;
    ot(n, i, s === void 0 ? structuredClone(a.default) : s);
  }
  return n;
}
function gt(e) {
  return ht(e, !0);
}
function _t(e, t) {
  let n = t[e.id];
  return { row: e, label: n ?? e.label, named: n !== void 0 };
}
function vt(e, t, n) {
  let r = new Map(n.map((e, t) => [e, t]));
  return e
    .map((e, i) => ({ item: e, index: i, rank: r.get(t(e)) ?? n.length + i }))
    .sort((e, t) => e.rank - t.rank || e.index - t.index)
    .map(({ item: e }) => e);
}
function yt(e, t, n) {
  let r = [...new Set(e.rows.map((e) => e.account))];
  r.length === 0 && r.push(void 0);
  let i = r.length > 1,
    a = e.checkedAtMs === void 0 && e.rows.length === 0,
    o = (t, n) => ({
      id: i && t !== void 0 ? `${e.providerId} (${t})` : e.providerId,
      providerId: e.providerId,
      title: t ? `${e.label} (${t})` : e.label,
      name: e.label,
      ...(t === void 0 ? {} : { account: t }),
      rows: n,
      unchecked: a,
    }),
    s = r
      .map((e) =>
        o(
          e,
          t.filter((t) => t.row.account === e),
        ),
      )
      .filter((e) => !n || e.rows.length > 0);
  if (!e.error) return s;
  let [c = o(i ? void 0 : r[0], []), ...l] = s;
  return [{ ...c, error: e.error }, ...l];
}
function bt(e, t, n, r) {
  let i = t[n],
    a = t[n === `toast` ? `toast` : `sidebar`].names ?? {},
    o = new Set(i.hidden),
    s = r.onlyCurrentModel ? e.currentModelProviderIds : void 0,
    c = r.onlyCurrentModel ? e.currentModelRowPrefixes : void 0;
  return vt(e.providers, (e) => e.providerId, i.providerOrder)
    .filter((e) => !o.has(e.providerId) && (s === void 0 || s.includes(e.providerId)))
    .flatMap((e) => {
      let t = c?.[e.providerId];
      return yt(
        e,
        vt(e.rows, (e) => e.id, i.rowOrder[e.providerId] ?? [])
          .filter((e) => !o.has(e.id))
          .filter((e) => t === void 0 || t.some((t) => e.id.startsWith(t)))
          .filter((e) => r.detail === `detailed` || e.prominence === `primary`)
          .map((e) => _t(e, a)),
        e.rows.length > 0,
      );
    });
}
function xt(e, t) {
  let n = e[`*`],
    r = t.rows.some(({ row: e }) => e.percentRemaining !== void 0 && e.window === n);
  return e[t.providerId] ?? (n !== void 0 && r ? n : `lowest`);
}
function St(e, t = `lowest`) {
  let n = e.rows.filter((e) => e.row.percentRemaining !== void 0),
    r = n.find((e) => t !== `lowest` && e.row.window === t);
  if (r) return r;
  let i = n.filter((e) => e.row.prominence === `primary`);
  return (
    [...(i.length > 0 ? i : n)].sort(
      (e, t) => e.row.percentRemaining - t.row.percentRemaining,
    )[0] ?? e.rows[0]
  );
}
function Ct(e, t) {
  return e.flatMap((n) => {
    let r = n.rows.find(({ row: e }) => e.id === `openai.codex_credits`);
    if (!r) return [n];
    let i = {
        ...n,
        id: `${n.id}.codex_credits`,
        name: r.label,
        title: n.account ? `${r.label} (${n.account})` : r.label,
        rows: [r],
      },
      a = e.find((e) => e.providerId === n.providerId && e.error)?.error;
    return (a && (i.error = a), St(n, xt(t, n)) === r ? [i] : [n, i]);
  });
}
function wt(e, t) {
  return t ? e.map((e) => (e.percent === void 0 ? e : { ...e, paceLevel: t })) : e;
}
function Tt(e) {
  return e.segments.map((e) => e.text).join(``);
}
function Et(e, t, n, r) {
  let i = `${` `.repeat(e)}${I(t) > n ? Me(t, n) : t}`,
    a = r - I(i);
  return `${i}${` `.repeat(a >= 1 ? a : 2)}`;
}
var Dt = `┃`,
  Ot = 3;
function kt(e, t, n, r, i) {
  let [a, o] = be(e, pe(i, t), n),
    s = [
      { text: a, role: `bar`, percent: t },
      { text: o, role: `empty`, percent: t },
    ];
  if (r === void 0 || e === `none` || n < Ot) return s;
  let c = xe(me(i, r), n),
    l = [],
    u = 0;
  for (let e of s) {
    let t = [...e.text],
      n = c - u;
    ((u += t.length),
      n < 0 || n >= t.length
        ? l.push(e)
        : l.push(
            { ...e, text: t.slice(0, n).join(``) },
            { text: Dt, role: `label` },
            { ...e, text: t.slice(n + 1).join(``) },
          ));
  }
  return l.filter((e) => e.text !== ``);
}
function At(e, t) {
  let n = et(e, t);
  if (n) return { text: n, role: `error` };
  if (e.unchecked) return { text: `not checked yet`, role: `value` };
}
function jt(e, t) {
  return {
    words: e.words,
    nowMs: e.nowMs,
    names: `words`,
    percent: t,
    codexCredits: `compact`,
    evenUse: e.layout.evenUse,
    pace: e.runsOut ? `runsOut` : void 0,
  };
}
function Mt(e, t) {
  return e.map((e) => ({ group: e, rows: e.rows.map((n) => V(n, e, t)) }));
}
var Nt = `⚠`;
function Pt(e, t) {
  let n = [],
    r = t;
  for (let t of e) {
    if (r <= 0) break;
    let e = I(t.text) > r ? Me(t.text, r) : t.text;
    (n.push({ ...t, text: e }), (r -= I(e)));
  }
  return n;
}
function G(e, t) {
  let n = Pt(e, t),
    r = e.find((e) => e.role === `error`);
  if (!r) return n;
  let i = n.find((e) => e.role === `error`),
    a = ` ${Nt}`;
  return (i && /[\p{L}\p{N}]|⚠/u.test(i.text)) || t < I(a)
    ? n
    : [
        ...Pt(
          e.filter((e) => e !== r),
          t - I(a),
        ),
        { ...r, text: a },
      ];
}
function Ft(e, t, n, r) {
  let i = r ? At(e, t) : void 0;
  return {
    id: e.providerId,
    segments: G(
      [
        { text: e.name, role: `provider`, bold: !0 },
        ...(e.account ? [{ text: ` (${e.account})`, role: `account` }] : []),
        ...(i ? [{ ...i, text: `  ${i.text}` }] : []),
      ],
      n,
    ),
  };
}
function It(e, t) {
  return {
    id: `session`,
    segments: G(
      [
        { text: `Session`, role: `label`, bold: !0 },
        { text: `  ${Oe(e)}`, role: `value` },
      ],
      t,
    ),
  };
}
function Lt(e, t) {
  let n;
  for (let t of e) {
    let e = je(t);
    e?.low && (!n || e.share < n.hit.share) && (n = { modelID: t.modelID, hit: e });
  }
  if (!n) return;
  let r = `⚠ low cache: ${n.hit.text}`,
    i = t - I(r) - 3,
    a = n.modelID;
  return {
    id: `session`,
    segments: G(
      [{ text: i >= 2 ? `${r} (${Me(a, Math.min(I(a), i)).trimEnd()})` : r, role: `warning` }],
      t,
    ),
  };
}
var Rt = 3,
  zt = 2,
  Bt = 9,
  Vt = 20;
function Ht(e) {
  let t = [...e];
  for (; t.length > 0;) {
    let e = t[t.length - 1],
      n = e.text.trimEnd();
    if (n) {
      t[t.length - 1] = { ...e, text: n };
      break;
    }
    t.pop();
  }
  return t;
}
function Ut(e, t, n, r) {
  let i = Math.max(0, Math.min(n, r - I(t)));
  return { id: e, segments: G([{ text: `${` `.repeat(i)}${t}`, role: `warning` }], r) };
}
function Wt(e) {
  let { nowMs: t, room: n, layout: r } = e,
    i = de(e.words),
    a = 4 + (i ? i.length + 1 : 0),
    o = Mt(e.groups, jt(e, `number`)),
    s = o.flatMap(({ rows: e }) => e),
    c = Math.max(0, ...s.map((e) => I(e.reset))),
    l = Math.min(Bt, Math.max(0, ...s.filter((e) => e.percent !== void 0).map((e) => I(e.name)))),
    u = zt + l + 1,
    d = u + 1 + a + (c > 0 ? 2 + c : 0),
    f = r.bar === `none` ? 0 : Math.min(Vt, n - d),
    p = f >= Rt,
    m = (t) => {
      let { percent: a } = t;
      if (a === void 0) {
        let e = Et(zt, t.name, t.id === `openai.codex_credits` ? I(t.name) : Bt, u),
          r = { text: t.value, role: `value` };
        return [{ id: t.id, segments: G([{ text: e, role: `label` }, r], n) }];
      }
      let o = `${` `.repeat(zt)}${Me(t.name, l)} `,
        s = t.value.padStart(4),
        c = wt(
          [
            { text: o, role: `label`, percent: a },
            ...(p ? kt(r.bar, a, f, t.evenLeft, e.words) : []),
            { text: `${p ? ` ` : ``}${i ? `${s} ${i}` : s}`, role: `percent`, percent: a },
            ...(t.reset ? [{ text: Je(t.reset, `  `), role: `reset`, percent: a }] : []),
          ],
          t.paceLevel,
        ),
        d = { id: t.id, segments: G(c, n) };
      return t.pace ? [d, Ut(t.id, t.pace.words, u, n)] : [d];
    },
    h = o.flatMap(({ group: e, rows: r }) => [Ft(e, t, n, !0), ...r.flatMap(m)]);
  return e.sessionTokens ? [...h, It(e.sessionTokens, n)] : h;
}
function Gt(e, t, n) {
  let r = n - I(t.text) - 1;
  if (r < 1) return G([e, { ...t, text: ` ${t.text}` }], n);
  let i = I(e.text) > r ? Me(e.text, r) : e.text,
    a = ` `.repeat(n - I(i) - I(t.text));
  return [
    { ...e, text: i },
    { ...t, text: `${a}${t.text}` },
  ];
}
function Kt(e) {
  let { nowMs: t, room: n, layout: r } = e,
    i = Mt(e.groups, jt(e, `words`)),
    a = i.flatMap(({ rows: e }) => e.flatMap((e) => (e.percent === void 0 ? [] : [e.value]))),
    o = Math.max(0, ...a.map(I)),
    s = r.bar === `none` ? 0 : n - 2 - o,
    c = (t) => {
      let { percent: i } = t,
        a = { text: t.name, role: `label`, percent: i };
      if (i === void 0) {
        let e = { text: t.value, role: `value` };
        return [{ id: t.id, segments: Gt(a, e, n) }];
      }
      let c = t.value.padStart(o),
        l =
          s >= Rt
            ? [
                ...kt(r.bar, i, s, t.evenLeft, e.words),
                { text: `  ${c}`, role: `percent`, percent: i },
              ]
            : [{ text: c.padStart(n), role: `percent`, percent: i }],
        u = t.reset ? Gt(a, { text: Ye(t.reset), role: `reset`, percent: i }, n) : G([a], n);
      return [
        { id: t.id, segments: wt(u, t.paceLevel) },
        { id: t.id, segments: wt(G(l, n), t.paceLevel) },
        ...(t.pace ? [Ut(t.id, t.pace.words, 0, n)] : []),
      ];
    },
    l = { id: ``, segments: [] },
    u = i.flatMap(({ group: e, rows: r }, i) => {
      let a = At(e, t);
      return [
        ...(i > 0 ? [l] : []),
        Ft(e, t, n, !1),
        ...(a ? [{ id: e.providerId, segments: G([a], n) }] : []),
        ...r.flatMap(c),
      ];
    });
  if (!e.sessionTokens) return u;
  let d = Gt(
    { text: `Session`, role: `label`, bold: !0 },
    { text: Oe(e.sessionTokens), role: `value` },
    n,
  );
  return [...u, ...(u.length > 0 ? [l] : []), { id: `session`, segments: d }];
}
function qt(e) {
  return (e.toastLayout === `detailed` ? Kt(e) : Wt(e)).map((e) => ({
    ...e,
    segments: Ht(e.segments),
  }));
}
function Jt(e) {
  let t = Mt(e.groups, jt(e, `words`)).flatMap(({ group: t, rows: n }) => {
    let r = At(t, e.nowMs),
      i = [
        ...(r ? [r.text] : []),
        ...n.map((e) =>
          [e.name, `${e.value}${Je(e.reset, ` `)}`, e.pace?.words].filter(Boolean).join(` `),
        ),
      ];
    return i.length > 0 ? [`${t.title}: ${i.join(` · `)}.`] : [];
  });
  return e.sessionTokens ? [...t, `Session: ${Oe(e.sessionTokens)}.`] : t;
}
function Yt(e, t, n, r) {
  return {
    groups: bt(t, n, e, n.words),
    layout: n.layout,
    words: n.words,
    nowMs: r,
    runsOut: n[e].runsOut,
  };
}
function Xt(e, t, n) {
  return {
    ...Yt(`toast`, e, t, n.nowMs),
    colors: t.colors,
    toastLayout: t.toast.layout,
    room: n.width,
    sessionTokens: t.toast.sessionTokens ? e.sessionTokens : void 0,
  };
}
function Zt(e, t) {
  let n = pe(e, t.percent ?? 0);
  return t.evenLeft === void 0 ? { fill: n } : { fill: n, even: me(e, t.evenLeft) };
}
var Qt = 48;
function $t(e, t, n, r) {
  return {
    words: e.words,
    nowMs: t,
    names: `words`,
    percent: n,
    codexCredits: `compact`,
    evenUse: e.layout.evenUse,
    pace: r,
  };
}
function en(e, t) {
  return t.percent === void 0 ? t : { ...t, level: we(e.colors, t.percent, t.paceLevel) };
}
function tn(e, t, n) {
  let r = et(t, n),
    i = new Set(e.filter((e) => e.providerId === t.providerId).map((e) => e.account)).size;
  return {
    id: t.id,
    providerId: t.providerId,
    name: t.name,
    title: i > 1 ? t.title : t.name,
    ...(t.account === void 0 ? {} : { account: t.account }),
    ...(r === void 0 ? {} : { error: r }),
    unchecked: t.unchecked,
  };
}
function nn(e, t, n) {
  let r = $t(t, n, `number`, t.sidebar.runsOut ? `runsOut` : void 0),
    i = bt(e, t, `sidebar`, t.words),
    a = i.map((e) => ({ ...tn(i, e, n), rows: e.rows.map((n) => en(t, V(n, e, r))) })),
    o = t.sidebar.sessionTokens ? e.sessionTokens : void 0;
  if (!o) return { groups: a };
  let s = Lt(o.models ?? [], Qt);
  return { groups: a, session: Oe(o), ...(s ? { lowCache: Tt(s) } : {}) };
}
function rn(e) {
  let t = $t(e, e.nowMs, `words`, e.runsOut ? `runsOut` : void 0),
    n = e.groups.map((n) => ({
      ...tn(e.groups, n, e.nowMs),
      rows: n.rows.map((r) => en(e, V(r, n, t))),
    }));
  return e.sessionTokens ? { groups: n, session: Oe(e.sessionTokens) } : { groups: n };
}
function an(e, t, n, r, i = {}) {
  let a = `pace` in i ? i.pace : t[n].runsOut ? `runsOut` : void 0,
    o = $t(t, r, i.percent ?? `usedWord`, a),
    s = bt(e, t, n, t.words);
  return (n === `statusLine` ? Ct(s, t.statusLine.window) : s).map((e) => {
    let i = St(e, xt(t[n].window, e));
    return { ...tn(s, e, r), ...(i ? { row: en(t, V(i, e, o)) } : {}) };
  });
}
function on(e) {
  return {
    providers: new Set(e.map((e) => e.providerId)).size,
    errors: new Set(e.filter((e) => e.error).map((e) => e.providerId)).size,
  };
}
function sn(e, t, n) {
  let r = e.currentModelProviderIds;
  if (r && r.length !== 0)
    return an(e, t, `statusLine`, n, { percent: `words`, pace: `all` }).find((e) =>
      r.includes(e.providerId),
    );
}
function cn(e, t, n = !1) {
  let { row: r } = e,
    i = n && r?.percent !== void 0 ? `${e.title} ${r.name}` : e.title;
  if (!r || r.percent === void 0) {
    let n = tt(r, e.error) ?? e.error ?? (e.unchecked ? t : r?.value);
    return n ? `${i} ${n}` : i;
  }
  let a = r.pace ? ` (${r.pace.words})` : ``;
  return `${i} ${r.value}${a}`;
}
function ln(e, t) {
  return t.home
    ? e.statusLine.home
    : e.statusLine.show
      ? e.statusLine.withSidePanel || !(t.panelOnScreen && e.sidebar.show)
      : !1;
}
function un(e) {
  return e.statusLine.show && e.statusLine.composerPill;
}
var dn = [`full`, `bar`, `reset`, `numbers`];
function fn(e) {
  let t = e.widths.full.length,
    n = e.room > 0 ? e.room : 1 / 0,
    r = (n) => e.widths[n].reduce((e, t) => e + t, 0) + Math.max(0, t - 1) * e.separator,
    i = e.detail === `auto` ? (dn.find((e) => r(e) <= n) ?? `numbers`) : e.detail;
  if (t === 0) return { detail: i, start: 0, count: 0, hiddenAfter: 0 };
  let a = Math.max(0, Math.min(e.start, t - 1)),
    o = a > 0 ? e.previous : 0,
    s = 0;
  for (let r = a; r < t; r++) {
    let a = (e.widths[i][r] ?? 0) + (s > 0 ? e.separator : 0),
      c = r < t - 1 ? e.next : 0;
    if (o + a + c > n) break;
    (s++, (o += a));
  }
  return ((s = Math.max(1, s)), { detail: i, start: a, count: s, hiddenAfter: t - a - s });
}
function pn(e) {
  return e === `good` ? `success` : e === `warning` ? `warning` : e === `low` ? `danger` : void 0;
}
function mn(e) {
  return e.error === void 0 ? pn(e.row?.level) : `danger`;
}
var hn = /^#[0-9a-f]{6}$/iu;
function gn(e) {
  return `var(--oq-n-${e})`;
}
function _n(e, t) {
  return e === `bar` ? gn(t) : e.startsWith(`#`) ? (hn.test(e) ? e : gn(t)) : gn(e);
}
function vn(e, t) {
  return e.colors[t] ?? dt[t];
}
function yn(e, t, n) {
  let r = we(e.colors, t, n);
  return _n(vn(e, r), dt[r]);
}
function K(e, t, n = 100, r) {
  let i = vn(e, t);
  return i === `bar` ? yn(e, n, r) : _n(i, `text`);
}
var bn = (0, e.template)(`<span class=oq-peven>`),
  xn = (0, e.template)(`<span class=oq-pbar><span class=oq-pfill>`),
  Sn = (0, e.template)(`<div class=oq-prows>`),
  Cn = (0, e.template)(`<div class=oq-pgroup><div class=oq-pname><b>`),
  wn = (0, e.template)(`<span>`),
  Tn = (0, e.template)(`<div class=oq-prow><span></span><span class=oq-pnum></span><span>`),
  En = (0, e.template)(`<div class="oq-prow oq-plain"><span></span><span>`),
  Dn = (0, e.template)(`<div class=oq-ppace>`),
  On = (0, e.template)(
    `<div class="oq-surface oq-panel"><button type=button class=oq-panel-title>`,
  ),
  kn = (0, e.template)(`<p class=oq-muted>`),
  An = (0, e.template)(`<div class=oq-psession><b></b> <span>`),
  jn = (0, e.template)(`<div>`),
  Mn = (0, e.template)(`<div class=oq-prow><span>`),
  Nn = (0, e.template)(`<span class=oq-pwide>`),
  Pn = (0, e.template)(`<span class=oq-pnum> `),
  Fn = 6e4;
function In(t) {
  let r = () => t.row.percent ?? 0,
    i = () => Zt(t.settings.words, t.row);
  return (() => {
    var a = xn(),
      o = a.firstChild;
    return (
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i().even !== void 0;
          },
          get children() {
            var n = bn();
            return (
              (0, e.effect)(
                (r) => {
                  var a = `${i().even ?? 0}%`,
                    o = K(t.settings, `label`);
                  return (
                    a !== r.e && (0, e.setStyleProperty)(n, `left`, (r.e = a)),
                    o !== r.t && (0, e.setStyleProperty)(n, `background`, (r.t = o)),
                    r
                  );
                },
                { e: void 0, t: void 0 },
              ),
              n
            );
          },
        }),
        null,
      ),
      (0, e.effect)(
        (n) => {
          var s = K(t.settings, `empty`),
            c = `${i().fill}%`,
            l = yn(t.settings, r(), t.row.paceLevel);
          return (
            s !== n.e && (0, e.setStyleProperty)(a, `background`, (n.e = s)),
            c !== n.t && (0, e.setStyleProperty)(o, `width`, (n.t = c)),
            l !== n.a && (0, e.setStyleProperty)(o, `background`, (n.a = l)),
            n
          );
        },
        { e: void 0, t: void 0, a: void 0 },
      ),
      a
    );
  })();
}
function Ln(e, t) {
  return qe(e) ? `oq-pnum oq-share` : t.reset === `percent` ? `oq-pnum oq-pafter` : `oq-pnum`;
}
function Rn(t) {
  let r = (e, n) => K(t.settings, e, n?.percent, n?.paceLevel);
  return (() => {
    var i = Sn();
    return (
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.For, {
          get each() {
            return t.groups;
          },
          children: (i, a) =>
            (() => {
              var o = Cn(),
                s = o.firstChild,
                c = s.firstChild;
              return (
                (0, e.insert)(c, () => i.name),
                (0, e.insert)(
                  s,
                  (0, e.createComponent)(n.Show, {
                    get when() {
                      return i.account;
                    },
                    children: (t) =>
                      (() => {
                        var n = wn();
                        return (
                          (0, e.insert)(n, t),
                          (0, e.effect)((t) => (0, e.setStyleProperty)(n, `color`, r(`account`))),
                          n
                        );
                      })(),
                  }),
                  null,
                ),
                (0, e.insert)(
                  s,
                  (0, e.createComponent)(n.Show, {
                    get when() {
                      return t.state(i);
                    },
                    children: (t) =>
                      (() => {
                        var n = wn();
                        return (
                          (0, e.insert)(n, t),
                          (0, e.effect)((t) =>
                            (0, e.setStyleProperty)(n, `color`, r(i.error ? `error` : `value`)),
                          ),
                          n
                        );
                      })(),
                  }),
                  null,
                ),
                (0, e.insert)(
                  o,
                  (0, e.createComponent)(n.For, {
                    get each() {
                      return i.rows;
                    },
                    children: (i) => [
                      (0, e.createComponent)(n.Show, {
                        get when() {
                          return i.percent !== void 0;
                        },
                        get fallback() {
                          return (() => {
                            var t = En(),
                              n = t.firstChild,
                              a = n.nextSibling;
                            return (
                              (0, e.insert)(n, () => i.name),
                              (0, e.insert)(a, () => i.value),
                              (0, e.effect)(
                                (t) => {
                                  var i = r(`label`),
                                    o = r(`value`);
                                  return (
                                    i !== t.e && (0, e.setStyleProperty)(n, `color`, (t.e = i)),
                                    o !== t.t && (0, e.setStyleProperty)(a, `color`, (t.t = o)),
                                    t
                                  );
                                },
                                { e: void 0, t: void 0 },
                              ),
                              t
                            );
                          })();
                        },
                        get children() {
                          var a = Tn(),
                            o = a.firstChild,
                            s = o.nextSibling,
                            c = s.nextSibling;
                          return (
                            (0, e.insert)(o, () => i.name),
                            (0, e.insert)(
                              a,
                              (0, e.createComponent)(n.Show, {
                                get when() {
                                  return t.settings.layout.bar !== `none`;
                                },
                                get fallback() {
                                  return wn();
                                },
                                get children() {
                                  return (0, e.createComponent)(In, {
                                    get settings() {
                                      return t.settings;
                                    },
                                    row: i,
                                  });
                                },
                              }),
                              s,
                            ),
                            (0, e.insert)(s, () => i.value),
                            (0, e.insert)(c, () => i.reset),
                            (0, e.effect)(
                              (n) => {
                                var a = r(`label`, i),
                                  l = r(`percent`, i),
                                  u = Ln(i.reset, t.settings.words),
                                  d = r(`reset`, i);
                                return (
                                  a !== n.e && (0, e.setStyleProperty)(o, `color`, (n.e = a)),
                                  l !== n.t && (0, e.setStyleProperty)(s, `color`, (n.t = l)),
                                  u !== n.a && (0, e.className)(c, (n.a = u)),
                                  d !== n.o && (0, e.setStyleProperty)(c, `color`, (n.o = d)),
                                  n
                                );
                              },
                              { e: void 0, t: void 0, a: void 0, o: void 0 },
                            ),
                            a
                          );
                        },
                      }),
                      (0, e.createComponent)(n.Show, {
                        get when() {
                          return i.pace;
                        },
                        children: (t) =>
                          (() => {
                            var n = Dn();
                            return (
                              (0, e.insert)(n, () => t().words),
                              (0, e.effect)((t) =>
                                (0, e.setStyleProperty)(n, `color`, r(`warning`)),
                              ),
                              n
                            );
                          })(),
                      }),
                    ],
                  }),
                  null,
                ),
                (0, e.effect)(
                  (n) => {
                    var i = a() > 0 ? `${t.gap}px` : 0,
                      s = r(`provider`);
                    return (
                      i !== n.e && (0, e.setStyleProperty)(o, `margin-top`, (n.e = i)),
                      s !== n.t && (0, e.setStyleProperty)(c, `color`, (n.t = s)),
                      n
                    );
                  },
                  { e: void 0, t: void 0 },
                ),
                o
              );
            })(),
        }),
      ),
      i
    );
  })();
}
function zn(t) {
  let { ctx: r } = t,
    [i, a] = (0, n.createSignal)(Date.now()),
    o = setInterval(() => a(Date.now()), Fn);
  (0, n.onCleanup)(() => clearInterval(o));
  let s = () => t.settings(),
    c = (e, t) => K(s(), e, t?.percent, t?.paceLevel),
    l = (0, n.createMemo)(() => {
      let e = t.snapshot();
      return e ? nn(e, s(), i()) : void 0;
    }),
    u = (0, n.createMemo)(() => {
      let e = t.snapshot();
      return e ? an(e, s(), `collapsed`, i()) : [];
    }),
    d = () => {
      if (t.open()) {
        let e = de(s().words);
        return e ? r.t(`panel.titleWord`, { word: e }) : r.t(`panel.title`);
      }
      let e = on(u()),
        n = r.plural(`panel.providers`, e.providers);
      return e.errors > 0
        ? r.t(`panel.foldedErrors`, { providers: n, errors: r.plural(`panel.errors`, e.errors) })
        : r.t(`panel.folded`, { providers: n });
    },
    f = (e) => e.error ?? (e.unchecked ? r.t(`panel.notChecked`) : void 0);
  return (() => {
    var i = On(),
      a = i.firstChild;
    return (
      (a.$$click = () => t.setOpen(!t.open())),
      (0, e.insert)(a, () => (t.open() ? `▾ ` : `▸ `), null),
      (0, e.insert)(a, d, null),
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.Show, {
          get when() {
            return t.snapshot();
          },
          get fallback() {
            return (() => {
              var t = kn();
              return ((0, e.insert)(t, () => r.t(`panel.loading`)), t);
            })();
          },
          get children() {
            return [
              (0, e.createComponent)(n.Show, {
                get when() {
                  return t.open();
                },
                get children() {
                  return [
                    (0, e.createComponent)(Rn, {
                      get groups() {
                        return l()?.groups ?? [];
                      },
                      get settings() {
                        return s();
                      },
                      state: f,
                      get gap() {
                        return s().layout.providerGap * 10;
                      },
                    }),
                    (0, e.createComponent)(n.Show, {
                      get when() {
                        return l()?.session;
                      },
                      children: (t) =>
                        (() => {
                          var i = An(),
                            a = i.firstChild,
                            o = a.nextSibling.nextSibling;
                          return (
                            (0, e.insert)(a, () => r.t(`panel.session`)),
                            (0, e.insert)(o, t),
                            (0, e.insert)(
                              i,
                              (0, e.createComponent)(n.Show, {
                                get when() {
                                  return l()?.lowCache;
                                },
                                children: (t) =>
                                  (() => {
                                    var n = jn();
                                    return (
                                      (0, e.insert)(n, t),
                                      (0, e.effect)((t) =>
                                        (0, e.setStyleProperty)(n, `color`, c(`warning`)),
                                      ),
                                      n
                                    );
                                  })(),
                              }),
                              null,
                            ),
                            (0, e.effect)(
                              (t) => {
                                var n = `${s().layout.providerGap * 10}px`,
                                  r = c(`label`),
                                  l = c(`value`);
                                return (
                                  n !== t.e && (0, e.setStyleProperty)(i, `margin-top`, (t.e = n)),
                                  r !== t.t && (0, e.setStyleProperty)(a, `color`, (t.t = r)),
                                  l !== t.a && (0, e.setStyleProperty)(o, `color`, (t.a = l)),
                                  t
                                );
                              },
                              { e: void 0, t: void 0, a: void 0 },
                            ),
                            i
                          );
                        })(),
                    }),
                  ];
                },
              }),
              (0, e.createComponent)(n.Show, {
                get when() {
                  return (0, e.memo)(() => !t.open())() && s().collapsed.show;
                },
                get children() {
                  var t = Sn();
                  return (
                    (0, e.insert)(
                      t,
                      (0, e.createComponent)(n.For, {
                        get each() {
                          return u();
                        },
                        children: (t) => [
                          (() => {
                            var r = Mn(),
                              i = r.firstChild;
                            return (
                              (0, e.insert)(i, () => t.title),
                              (0, e.insert)(
                                r,
                                (0, e.createComponent)(n.Show, {
                                  get when() {
                                    return (0, e.memo)(() => t.row?.percent !== void 0)()
                                      ? t.row
                                      : void 0;
                                  },
                                  get fallback() {
                                    return (() => {
                                      var n = Nn();
                                      return (
                                        (0, e.insert)(n, () => f(t) ?? t.row?.value ?? ``),
                                        (0, e.effect)((r) =>
                                          (0, e.setStyleProperty)(
                                            n,
                                            `color`,
                                            c(t.error ? `error` : `value`),
                                          ),
                                        ),
                                        n
                                      );
                                    })();
                                  },
                                  children: (r) => [
                                    (0, e.createComponent)(n.Show, {
                                      get when() {
                                        return s().layout.bar !== `none`;
                                      },
                                      get fallback() {
                                        return wn();
                                      },
                                      get children() {
                                        return (0, e.createComponent)(In, {
                                          get settings() {
                                            return s();
                                          },
                                          get row() {
                                            return r();
                                          },
                                        });
                                      },
                                    }),
                                    (() => {
                                      var t = Pn(),
                                        n = t.firstChild;
                                      return (
                                        (0, e.insert)(t, () => r().name, n),
                                        (0, e.insert)(t, () => r().value, null),
                                        (0, e.effect)((n) =>
                                          (0, e.setStyleProperty)(t, `color`, c(`percent`, r())),
                                        ),
                                        t
                                      );
                                    })(),
                                    (() => {
                                      var n = wn();
                                      return (
                                        (0, e.insert)(n, () => t.error ?? r().reset),
                                        (0, e.effect)(
                                          (i) => {
                                            var a = t.error ? `oq-pnum` : Ln(r().reset, s().words),
                                              o = c(t.error ? `error` : `reset`, r());
                                            return (
                                              a !== i.e && (0, e.className)(n, (i.e = a)),
                                              o !== i.t &&
                                                (0, e.setStyleProperty)(n, `color`, (i.t = o)),
                                              i
                                            );
                                          },
                                          { e: void 0, t: void 0 },
                                        ),
                                        n
                                      );
                                    })(),
                                  ],
                                }),
                                null,
                              ),
                              (0, e.effect)((n) =>
                                (0, e.setStyleProperty)(i, `color`, c(`provider`, t.row)),
                              ),
                              r
                            );
                          })(),
                          (0, e.createComponent)(n.Show, {
                            get when() {
                              return t.row?.pace;
                            },
                            children: (t) =>
                              (() => {
                                var n = Dn();
                                return (
                                  (0, e.insert)(n, () => t().words),
                                  (0, e.effect)((t) =>
                                    (0, e.setStyleProperty)(n, `color`, c(`warning`)),
                                  ),
                                  n
                                );
                              })(),
                          }),
                        ],
                      }),
                    ),
                    t
                  );
                },
              }),
            ];
          },
        }),
        null,
      ),
      (0, e.effect)(
        (n) => {
          var o = r.appearance.mode(),
            s = t.open(),
            l = c(`title`);
          return (
            o !== n.e && (0, e.setAttribute)(i, `data-mode`, (n.e = o)),
            s !== n.t && (0, e.setAttribute)(a, `aria-expanded`, (n.t = s)),
            l !== n.a && (0, e.setStyleProperty)(a, `color`, (n.a = l)),
            n
          );
        },
        { e: void 0, t: void 0, a: void 0 },
      ),
      i
    );
  })();
}
(0, e.delegateEvents)([`click`]);
function Bn(e) {
  let t = Object.entries(e).filter(([e, t]) => e !== `version` && t.fileOnly !== !0);
  return {
    defaults: Object.fromEntries(
      t.filter(([, e]) => e.default !== void 0).map(([e, t]) => [e, structuredClone(t.default)]),
    ),
    recordKeys: new Set(t.filter(([, e]) => rt.includes(e.kind)).map(([e]) => e)),
  };
}
var Vn = `providers.off`;
function Hn(e, t) {
  return !e.includes(t);
}
function Un(e, t, n) {
  return n ? e.filter((e) => e !== t) : [...new Set([...e, t])];
}
function Wn(e) {
  let t = {};
  for (let [n, r] of Object.entries(e)) {
    let e = n.split(`.`),
      i = t;
    for (let t of e.slice(0, -1)) ((i[t] ??= {}), (i = i[t]));
    i[e[e.length - 1]] = r;
  }
  return t;
}
var q = (e, t) => JSON.stringify(e) === JSON.stringify(t);
function Gn(e, t, n, r) {
  let i = { ...e };
  return (q(n, r) ? delete i[t] : (i[t] = n), i);
}
function Kn(e, t) {
  let [r, i] = (0, n.createSignal)(t),
    a = (e) => r().recordKeys.has(e),
    [s, c] = (0, n.createSignal)(),
    [l, u] = (0, n.createSignal)({}),
    [d, f] = (0, n.createSignal)({}),
    [p, m] = (0, n.createSignal)([]),
    h = () => r().defaults,
    g = new Map(),
    _ = 0,
    v = 0,
    y,
    b,
    x,
    S = new Set(),
    C,
    w = (e) => s()?.values[e] ?? h()[e],
    T = (e) => {
      let t = s();
      return t === void 0
        ? !1
        : Array.isArray(t.fromFile)
          ? t.fromFile.includes(e)
          : !q(w(e), h()[e]);
    },
    E = (e) => (it.has(e) && !T(e) ? null : w(e)),
    D = (e) => s()?.custom.find((t) => t.id === e),
    O = (e) => {
      let t = l()[e];
      if (!Object.hasOwn(l(), e)) return w(e);
      if (a(e) && o(t)) {
        let n = { ...w(e) };
        for (let [e, r] of Object.entries(t)) r === null ? delete n[e] : (n[e] = r);
        return n;
      }
      return t === null ? h()[e] : t;
    },
    k = (e, t) => {
      if (!a(e) || !o(t)) return t === void 0 ? null : t;
      let n = w(e);
      return Object.fromEntries(
        [...new Set([...Object.keys(n), ...Object.keys(t)])]
          .filter((e) => !q(n[e], t[e]))
          .map((e) => [e, t[e] ?? null]),
      );
    },
    A = (e) => d()[e] ?? D(e)?.enabled ?? !1,
    j = () => Object.keys(l()).length + Object.keys(d()).length,
    M = () => j() > 0;
  async function N() {
    let t = ++v,
      n = _,
      r = await e.settings();
    t === v && n === _ && c(r);
  }
  async function P() {
    let t = l(),
      n = d(),
      r = Object.fromEntries(
        Object.entries(n).map(([e, t]) => [
          e,
          { enabled: t, fingerprint: g.get(e) ?? D(e)?.fingerprint ?? `` },
        ]),
      );
    ((b = new Map()), (x = new Map()));
    let i = new Set();
    C = i;
    try {
      let n = await e.saveSettings({
          patch: Wn(t),
          ...(Object.keys(r).length > 0 ? { customEnabled: r } : {}),
        }),
        s = n.issues.filter((e) => e.message === at).map((e) => e.key.slice(17));
      if (s.length > 0) {
        (await N(), m(s));
        for (let e of s) g.delete(e);
        f((e) => Object.fromEntries(Object.entries(e).filter(([e]) => !s.includes(e))));
      }
      if (!n.ok) throw Error(n.issues.map((e) => `${e.key}: ${e.message}`).join(`; `));
      await N();
      let c = {};
      for (let [e, t] of b)
        if (a(e) && o(t) && i.has(e)) {
          let n = k(e, t);
          Object.keys(n).length > 0 && (c[e] = n);
        } else if (a(e) && o(t)) {
          let n = w(e),
            r = Object.entries(t).filter(([e, t]) => !q(t === null ? void 0 : t, n[e]));
          r.length > 0 && (c[e] = Object.fromEntries(r));
        } else (t === null ? T(e) : !q(t, E(e))) && (c[e] = t);
      (u(c), S.clear());
      for (let e of i) S.add(e);
      f(Object.fromEntries([...x].filter(([e, t]) => t !== (D(e)?.enabled ?? !1))));
    } finally {
      ((b = void 0), (x = void 0), (C = void 0));
    }
  }
  function F(e) {
    (S.add(e),
      C?.add(e),
      b?.set(e, null),
      u((t) => {
        let n = { ...t };
        return (T(e) ? (n[e] = null) : delete n[e], n);
      }));
  }
  return {
    saved: s,
    receive(e) {
      q(e, s()) || ((_ += 1), c(e));
    },
    reshape(e) {
      i(e);
    },
    value: O,
    unset(e) {
      return it.has(e) ? (Object.hasOwn(l(), e) ? l()[e] === null : !T(e)) : !1;
    },
    set(e, t) {
      if (S.has(e) && q(t, h()[e]) && !it.has(e)) {
        F(e);
        return;
      }
      if (b) {
        if (a(e) && o(t) && C?.has(e)) b.set(e, t);
        else if (a(e) && o(t)) {
          let n = O(e),
            r = Object.fromEntries(
              [...new Set([...Object.keys(n), ...Object.keys(t)])]
                .filter((e) => !q(n[e], t[e]))
                .map((e) => [e, t[e] ?? null]),
            );
          b.set(e, { ...b.get(e), ...r });
        } else b.set(e, t === void 0 ? null : t);
      }
      let n = k(e, t),
        r = q(it.has(e) ? (t ?? null) : t, E(e)) || (a(e) && o(n) && Object.keys(n).length === 0);
      u((t) => {
        let i = { ...t };
        return (r ? delete i[e] : (i[e] = n), i);
      });
    },
    reset: F,
    customOn: A,
    switchCustom(e, t) {
      (g.set(e, D(e)?.fingerprint ?? ``),
        x?.set(e, t),
        m((t) => t.filter((t) => t !== e)),
        f((n) => Gn(n, e, t, D(e)?.enabled)));
    },
    changedSinceReview: (e) => p().includes(e),
    discardSwitches() {
      for (let e of Object.keys(d())) g.delete(e);
      (x?.clear(), f({}));
    },
    dirty: M,
    count: j,
    changedKeys: () => Object.keys(l()),
    async load() {
      await N();
    },
    async saveNow(t, n) {
      let r = await e.saveSettings({ patch: Wn({ [t]: n }) });
      if (!r.ok) throw Error(r.issues.map((e) => `${e.key}: ${e.message}`).join(`; `));
      await N();
    },
    save() {
      return (
        y ||
        (M()
          ? ((y = P().finally(() => {
              y = void 0;
            })),
            y)
          : Promise.resolve())
      );
    },
    discard() {
      (g.clear(), S.clear(), C?.clear(), b?.clear(), x?.clear(), u({}), f({}), m([]));
    },
  };
}
function qn(e, t, n) {
  let r = e;
  for (let e of t.slice(0, -1)) (o(r[e]) || (r[e] = {}), (r = r[e]));
  let i = t[t.length - 1];
  n === void 0 ? delete r[i] : (r[i] = n);
}
function J(e, t, n) {
  let r = JSON.parse(JSON.stringify(e));
  return (qn(r, t, n), r);
}
function Jn(e, t, n) {
  return e[(Math.max(0, e.indexOf(t)) + n + e.length) % e.length];
}
function Yn(e, t, n, r) {
  let i = r.trim();
  return J(e, [t, `names`, n], i || void 0);
}
function Xn(e) {
  return e === `sidebar` || e === `toast`;
}
function Zn(e) {
  let t = e.rows.flatMap(({ row: e }) =>
      e.window && e.percentRemaining !== void 0 ? [e.window] : [],
    ),
    n = [...new Set(t)];
  return n.length > 1 ? [`lowest`, ...n] : [];
}
function Qn(e, t) {
  let n = e.rows.filter((e) => !t.includes(e.id));
  return { providerId: e.providerId, rows: n.map((e) => _t(e, {})) };
}
function $n(e, t) {
  let n = Xn(e),
    r = e === `toast` ? `toast` : `sidebar`,
    i = e === `statusLine` ? `statusLine` : `collapsed`;
  function a(n) {
    let { providerOrder: r, rowOrder: i } = n[e];
    return vt(t?.providers ?? [], (e) => e.providerId, r).map((e) => ({
      provider: e,
      rows: vt(
        e.rows.filter((t, n) => e.rows.findIndex((e) => e.id === t.id) === n),
        (e) => e.id,
        i[e.providerId] ?? [],
      ),
    }));
  }
  function o(t, n, r, i) {
    let a = n.map(({ provider: e }) => e.providerId),
      o = a.indexOf(r);
    if (o >= 0) {
      let n = i(a, o);
      return n === o ? t : J(t, [e, `providerOrder`], nr(a, r, n));
    }
    let s = n.find((e) => e.rows.some((e) => e.id === r));
    if (!s) return t;
    let c = s.rows.map((e) => e.id),
      l = c.indexOf(r),
      u = i(c, l, s);
    return u === l ? t : J(t, [e, `rowOrder`, s.provider.providerId], nr(c, r, u));
  }
  function s(r, a) {
    return (o) => {
      let s = t?.providers.find((e) => e.providerId === r),
        c = s && Qn(s, o[e].hidden),
        l = c ? Zn(c) : [];
      if (n || !c || l.length === 0) return o;
      let u = o[i].window,
        { [r]: d, ...f } = u,
        p = xt(f, c),
        m = a(l, xt(u, c));
      return J(o, [i, `window`, r], m === p ? void 0 : m);
    };
  }
  return {
    lines(t, o) {
      let s = t[e],
        c = t[r].names,
        l = t[i].window,
        u = t.words,
        d = { words: u, nowMs: o, names: `label`, percent: `words` },
        f = (e) => {
          let t = _t(e, c),
            { value: n, reset: r } = V(t, { rows: [t] }, d);
          return `${n}${Je(r, ` · `)}`;
        },
        p = (e) => !s.show || s.hidden.includes(e);
      return a(t).flatMap(({ provider: e, rows: t }) => {
        let { providerId: r } = e,
          i = Qn(e, s.hidden),
          a = { error: e.error, name: e.label },
          d = e.rows.length === 0 ? et(a, o) : void 0,
          m = n ? void 0 : St(i, xt(l, i)),
          h = {
            id: r,
            providerId: r,
            row: !1,
            last: !1,
            label: e.label,
            detail: d ?? (m ? f(m.row) : ``),
            ...(!n && Zn(i).length > 0 ? { window: xt(l, i) } : {}),
            hidden: s.hidden.includes(r),
            muted: p(r),
          };
        return n
          ? [
              h,
              ...t.map((e) => {
                let n = _t(e, c);
                return {
                  id: e.id,
                  providerId: r,
                  row: !0,
                  last: e === t.at(-1),
                  label: n.label,
                  detail: n.named
                    ? `was "${e.label}"`
                    : e.prominence === `supplementary` && u.detail !== `detailed`
                      ? `only with all rows`
                      : f(e),
                  hidden: s.hidden.includes(e.id),
                  muted: p(e.id) || s.hidden.includes(r),
                };
              }),
            ]
          : [h];
      });
    },
    toggleSurface() {
      return (t) => J(t, [e, `show`], !t[e].show);
    },
    toggleHidden(t) {
      return (n) => {
        let { hidden: r } = n[e],
          i = r.includes(t) ? r.filter((e) => e !== t) : [...r, t];
        return J(n, [e, `hidden`], i);
      };
    },
    cycleWindow(e, t) {
      return s(e, (e, n) => Jn(e, n, t));
    },
    pickWindow(e, t) {
      return s(e, (e, n) => (e.includes(t) ? t : n));
    },
    windowChoices(r, i) {
      let a = t?.providers.find((e) => e.providerId === r);
      return n || !a ? [] : Zn(Qn(a, i[e].hidden));
    },
    move(e, t) {
      return (n) => o(n, a(n), e, (e, n) => er(n + t, 0, e.length - 1));
    },
    drag(e, t) {
      return (r) => {
        let i = a(r),
          s = (e) => 1 + (n ? e.rows.length : 0);
        return o(r, i, e, (e, n, r) => {
          if (!r) return tr(n, i.map(s), t);
          let a = 1 + i.slice(0, i.indexOf(r)).reduce((e, t) => e + s(t), 0);
          return tr(
            n,
            e.map(() => 1),
            t - a,
          );
        });
      };
    },
    rename(e) {
      let i = t?.providers.flatMap((e) => e.rows) ?? [],
        a = n ? i.find((t) => t.id === e) : void 0;
      if (a)
        return {
          hint: `Type a new name, then enter · enter with nothing typed = its own name ("${a.label}") · esc stop`,
          apply: (t) => (n) => Yn(n, r, e, t),
        };
    },
  };
}
function er(e, t, n) {
  return Math.max(t, Math.min(n, e));
}
function tr(e, t, n) {
  let r = [],
    i = 0;
  for (let e of t) (r.push(i), (i += e));
  let a = er(n, 0, i - 1),
    o = r.filter((e) => e <= a).length - 1,
    s = t[e] ?? 1,
    c = r[o] ?? 0;
  return o > e ? (a >= c + (t[o] ?? 1) - s ? o : e) : o < e && a < c + s ? o : e;
}
function nr(e, t, n) {
  let r = e.filter((e) => e !== t);
  return (r.splice(n, 0, t), r);
}
var rr = [
  `good`,
  `warning`,
  `low`,
  `empty`,
  `title`,
  `provider`,
  `account`,
  `label`,
  `percent`,
  `reset`,
  `value`,
  `error`,
  `statusName`,
  `separator`,
  `arrows`,
];
function ir(e, t, n, r) {
  return {
    "layout.barWidth": e,
    "layout.indent": t,
    "layout.labelWidth": n,
    "layout.providerGap": r,
  };
}
function ar(e, t, n, r) {
  return {
    "toast.afterReply": e,
    "toast.afterQuestion": t,
    "toast.afterCompaction": n,
    "toast.whenAllFail": !0,
    "toast.resetNotice": r,
  };
}
function or(e) {
  return Object.fromEntries(rr.map((t) => [`colors.${t}`, e[t]]));
}
var sr = {
  layout: { compact: ir(6, 1, 6, 0), normal: ir(`fill`, 1, 8, 1), large: ir(`fill`, 2, 8, 2) },
  toast: {
    "only failures": ar(`off`, !1, !1, `off`),
    quiet: ar(`off`, !1, !0, `off`),
    normal: ar(`low`, !1, !0, `off`),
    "every reply": ar(`always`, !0, !0, `all`),
  },
  colors: {
    "theme colors": or({}),
    grey: or({
      good: `muted`,
      warning: `muted`,
      provider: `muted`,
      label: `muted`,
      arrows: `muted`,
    }),
  },
  words: {
    normal: { "words.percent": `left`, "words.reset": `smart`, "words.rowNames": `short` },
    short: { "words.percent": `bare`, "words.reset": `compact`, "words.rowNames": `short` },
    "spelled out": {
      "words.percent": `remaining`,
      "words.reset": `exact`,
      "words.rowNames": `full`,
    },
  },
};
function cr(e, t) {
  return Object.entries(sr[e]).find(([, e]) =>
    Object.entries(e).every(([e, n]) => t(e) === n),
  )?.[0];
}
var lr = {
    cursor: [
      `providers.cursor.plan`,
      `providers.cursor.includedApiUsd`,
      `providers.cursor.billingCycleStartDay`,
    ],
    openai: [`providers.openai.codexCliSource`],
    opencode: [`providers.opencode.monthlyLimitUsd`],
  },
  ur = (e) => e.map((e) => `colors.${e}`),
  dr = [
    { id: `places`, keys: [`sidebar.show`, `collapsed.show`, `statusLine.show`, `toast.show`] },
    { id: `sidebar`, keys: [`sidebar.sessionTokens`, `sidebar.runsOut`], editor: `sidebar` },
    { id: `collapsed`, keys: [`collapsed.runsOut`], editor: `collapsed` },
    {
      id: `statusLine`,
      keys: [
        `statusLine.withSidePanel`,
        `statusLine.composerPill`,
        `statusLine.home`,
        `statusLine.detail`,
        `statusLine.runsOut`,
        `statusLine.width`,
        `statusLine.autoScrollSeconds`,
      ],
      editor: `statusLine`,
    },
    {
      id: `toast`,
      preset: `toast`,
      keys: [
        `toast.afterReply`,
        `toast.afterQuestion`,
        `toast.afterCompaction`,
        `toast.whenAllFail`,
        `toast.resetNotice`,
        `toast.layout`,
        `toast.seconds`,
        `toast.sessionTokens`,
        `toast.runsOut`,
      ],
      editor: `toast`,
    },
    {
      id: `colors`,
      preset: `colors`,
      keys: [
        ...ur([`good`, `warning`, `low`, `empty`]),
        `colors.levelBy`,
        `colors.warningBelow`,
        `colors.lowBelow`,
        ...ur([`title`, `provider`, `account`, `label`, `percent`, `reset`, `value`]),
        ...ur([`error`, `statusName`, `separator`, `arrows`]),
      ],
    },
    {
      id: `layout`,
      preset: `layout`,
      keys: [
        `layout.bar`,
        `layout.barWidth`,
        `layout.evenUse`,
        `layout.indent`,
        `layout.labelWidth`,
        `layout.providerGap`,
        `layout.separator`,
      ],
    },
    {
      id: `words`,
      preset: `words`,
      keys: [
        `words.percent`,
        `words.reset`,
        `words.resetDecimals`,
        `words.rowNames`,
        `words.detail`,
        `words.onlyCurrentModel`,
        `words.sessionTokens`,
      ],
    },
    { id: `providers`, keys: [Vn, ...Object.values(lr).flat()] },
    {
      id: `checking`,
      keys: [
        `providers.checking.minIntervalMs`,
        `providers.checking.requestTimeoutMs`,
        `providers.checking.waitForQuotaReset`,
        `providers.pricing.source`,
        `providers.pricing.autoRefreshDays`,
      ],
    },
    {
      id: `plugin`,
      keys: [`system.oldCommands`, `system.exportFile`, `system.telemetry`],
      instant: !0,
    },
    { id: `file`, keys: [] },
    { id: `opencode`, keys: [] },
  ],
  fr = new Set([
    `statusLine.width`,
    `layout.bar`,
    `layout.barWidth`,
    `layout.indent`,
    `layout.labelWidth`,
  ]),
  pr = {
    "colors.good": `settings.sub.bars`,
    "colors.title": `settings.sub.names`,
    "colors.percent": `settings.sub.numbers`,
    "colors.statusName": `settings.sub.strip`,
  },
  mr = new Set([`colors.good`, `colors.warning`, `colors.low`]),
  hr = 6e4,
  gr = {
    "providers.checking.minIntervalMs": [1, 2, 5, 10, 15, 30].map((e) => e * hr),
    "providers.checking.requestTimeoutMs": [null, 5e3, 8e3, 12e3, 2e4, 3e4],
  };
function _r(e, t) {
  return { key: `option.${e}.${String(t)}` };
}
function vr(e, t) {
  return t === null
    ? { key: `option.${e}.unset` }
    : e === `providers.checking.minIntervalMs`
      ? { key: `option.minutes`, params: { count: t / hr } }
      : { key: `option.seconds`, params: { count: t / 1e3 } };
}
function yr(e, t, n) {
  switch (t.kind) {
    case `boolean`:
      return { kind: `switch` };
    case `choice`:
      return { kind: `select`, options: t.values.map((t) => ({ value: t, words: _r(e, t) })) };
    case `number`: {
      let r = Object.hasOwn(gr, e) ? gr[e] : void 0;
      return r
        ? {
            kind: `select`,
            options: (typeof n == `number` && !r.includes(n) ? [...r, n] : r).map((t) => ({
              value: t,
              words: vr(e, t),
            })),
          }
        : {
            kind: `number`,
            integer: t.integer,
            ...(t.min === void 0 ? {} : { min: t.min }),
            ...(t.above === void 0 ? {} : { above: t.above }),
            ...(t.max === void 0 ? {} : { max: t.max }),
            nullable: t.nullable === !0,
            ...(t.word === void 0 ? {} : { word: t.word }),
          };
    }
    case `color`:
      return {
        kind: `color`,
        options: [
          { value: void 0, words: { key: `option.color.theme` } },
          ...nt
            .filter((t) => t !== `bar` || !mr.has(e))
            .map((e) => ({ value: e, words: { key: `option.color.${e}` } })),
        ],
      };
    case `separator`:
      return { kind: `text`, maxLength: t.maxLength };
    default:
      return { kind: `none` };
  }
}
function br(e, t) {
  let n = t.trim().replace(/^\$/u, ``);
  if (!n) return e.nullable ? null : void 0;
  let r = Number(n);
  return Number.isFinite(r) &&
    (!e.integer || Number.isInteger(r)) &&
    (e.min === void 0 || r >= e.min) &&
    (e.above === void 0 || r > e.above) &&
    (e.max === void 0 || r <= e.max)
    ? r
    : void 0;
}
function xr(e) {
  if (e.min !== void 0 && e.max !== void 0)
    return { key: `settings.range.between`, params: { min: e.min, max: e.max } };
  if (e.above !== void 0) return { key: `settings.range.above`, params: { min: e.above } };
  if (e.min !== void 0) return { key: `settings.range.atLeast`, params: { min: e.min } };
}
function Sr(e, t) {
  return e.keys
    .filter((e) => Object.hasOwn(t, e) && e !== `providers.off`)
    .map((e) => ({ key: e, rule: t[e] }));
}
function Cr(e, t) {
  let n = [];
  for (let r of e) {
    let e = t[r.key],
      i = n.at(-1);
    i && e === void 0 ? i.rows.push(r) : n.push({ heading: e, rows: [r] });
  }
  return n;
}
function wr(e, t) {
  let n = new Set([`strings`, `rowOrder`, `names`, `window`]);
  return Object.entries(t)
    .filter(([t, r]) => t.startsWith(`${e}.`) && n.has(r.kind))
    .map(([e]) => e);
}
function Tr(e, t) {
  let n = e.keys.filter((e) => Object.hasOwn(t, e)),
    r = e.editor ? wr(e.editor, t).filter((e) => !e.endsWith(`.names`)) : [];
  return [...n, ...r];
}
function Er(e) {
  return Object.entries(e)
    .filter(([e, t]) => t.fileOnly === !0 || e === `version`)
    .map(([e]) => e);
}
function Dr(e) {
  return Object.keys(sr[e]);
}
function Or(e, t, n) {
  let r = (e, t) => {
    let n = e;
    for (let e of t.split(`.`)) n = typeof n == `object` && n ? n[e] : void 0;
    return n;
  };
  return n
    .filter((n) => JSON.stringify(r(e, n)) !== JSON.stringify(r(t, n)))
    .map((e) => [e, r(t, e)]);
}
var kr = (0, e.template)(`<div class="oq-window oq-settings">`),
  Ar = (0, e.template)(`<div class="settings-tab-body settings-tab-body--sectioned">`),
  jr = (0, e.template)(`<div class=oq-note> `),
  Mr = (0, e.template)(`<p class=oq-error>`),
  Nr = (0, e.template)(
    `<div class="settings-tab-header settings-tab-header--stacked"><div class=settings-tab-header-row><div class="flex flex-col gap-1 oq-shead-copy"><h2 class=settings-tab-title></h2><span class="text-11-regular text-v2-text-text-muted">`,
  ),
  Pr = (0, e.template)(`<nav class=oq-snav>`),
  Fr = (0, e.template)(
    `<div class=oq-shead-actions><span class="oq-small oq-muted"aria-live=polite>`,
  ),
  Ir = (0, e.template)(`<span class=oq-right>`),
  Lr = (0, e.template)(
    `<section class=settings-section><div class=oq-sgroup-head><div class=oq-sgroup-title><h3 class=settings-section-title></h3></div><p class=oq-sgroup-desc>`,
  ),
  Rr = (0, e.template)(`<span class=oq-chip>`),
  zr = (0, e.template)(`<div class=oq-sgroup-part><div data-component=settings-list>`),
  Br = (0, e.template)(`<h4 class=oq-subhead>`),
  Vr = (0, e.template)(`<div data-slot=settings-row-description>`),
  Hr = (0, e.template)(
    `<div data-component=settings-row class=oq-srow><div data-slot=settings-row-copy><div data-slot=settings-row-title></div></div><div data-slot=settings-row-control>`,
  ),
  Ur = (0, e.template)(`<span class=oq-d>`),
  Wr = (0, e.template)(`<span class=oq-key>`),
  Gr = (0, e.template)(`<span class="oq-chip oq-tui">`),
  Kr = (0, e.template)(`<select class=oq-select>`),
  qr = (0, e.template)(`<option>`),
  Jr = (0, e.template)(`<input class="oq-input oq-mono"type=text>`),
  Yr = (0, e.template)(`<input class="oq-input oq-number"type=number>`),
  Xr = (0, e.template)(`<span class="oq-small oq-muted">`),
  Zr = (0, e.template)(`<span class="oq-small oq-bad">`),
  Qr = (0, e.template)(`<span class=oq-ctl-line>`),
  $r = (0, e.template)(`<input class=oq-color type=color>`),
  ei = (0, e.template)(`<span class=oq-seg role=group>`),
  ti = (0, e.template)(`<button type=button>`),
  ni = (0, e.template)(
    `<div class=oq-tr><span></span><span><b></b> <span class="oq-small oq-muted"></span></span><span>`,
  ),
  ri = (0, e.template)(`<div data-component=settings-list class=oq-tree>`),
  ii = (0, e.template)(`<details class=oq-tree-box><summary>`),
  ai = (0, e.template)(`<p class=oq-note>`),
  oi = (0, e.template)(`<span class="oq-small oq-muted"> `),
  si = (0, e.template)(
    `<div class=oq-tr><input type=checkbox><span class=oq-tr-name></span><span class=oq-mv><button type=button>▲</button><button type=button>▼`,
  ),
  ci = (0, e.template)(`<b>`),
  li = (0, e.template)(`<span>`),
  ui = (0, e.template)(`<input class=oq-input type=text>`),
  di = (0, e.template)(
    `<div class=oq-sgroup-part><div class=oq-subhead-action><h4 class=oq-subhead>`,
  ),
  fi = (0, e.template)(`<p class=oq-notice>`),
  pi = (0, e.template)(`<p class="oq-notice oq-muted">`),
  mi = (0, e.template)(`<a>`),
  hi = (0, e.template)(`<pre class=oq-status>`),
  gi = (0, e.template)(
    `<div data-component=settings-row class=oq-srow><div data-slot=settings-row-copy><div data-slot=settings-row-description><span class="oq-key oq-path"></span></div></div><div data-slot=settings-row-control class=oq-actions>`,
  ),
  _i = (0, e.template)(`<span class="oq-mono oq-small">`),
  Y = `quota`,
  vi = 6e4,
  yi = (e, t) => JSON.stringify(e) === JSON.stringify(t);
function bi(e, t, r = () => !1) {
  ((0, n.createEffect)(() => {
    let n = t();
    document.activeElement !== e && (e.value = n);
  }),
    e.addEventListener(`blur`, () => {
      r() || (e.value = (0, n.untrack)(t));
    }));
}
function xi(e) {
  let [t, r] = (0, n.createSignal)(),
    [i, a] = (0, n.createSignal)(),
    [o, s] = (0, n.createSignal)(),
    c,
    l,
    u;
  return {
    schema: t,
    draft: i,
    failure: o,
    receive(e) {
      e !== u && ((u = e), (i() ?? l)?.receive(e));
    },
    load() {
      return (
        (c ??= (async () => {
          try {
            let n = await e.settingsSchema(),
              o = !yi(n.rules, t()?.rules);
            r(n);
            let c = i();
            c && o && c.reshape(Bn(n.rules));
            let u = c ?? Kn({ settings: e.settings, saveSettings: e.saveSettings }, Bn(n.rules));
            ((l = u), await u.load(), a(u), s(void 0));
          } catch (e) {
            s(e);
          } finally {
            ((l = void 0), (c = void 0));
          }
        })()),
        c
      );
    },
  };
}
function Si(e, t, n) {
  return n !== void 0 && !Object.hasOwn(N, t.key) ? n : e.t(t.key, t.params);
}
function Ci(e) {
  return [
    { id: Y, title: e.t(`settings.title`), keywords: `quota usage limits` },
    ...dr.map((t) => ({
      id: `${Y}.${t.id}`,
      title: e.t(`section.${t.id}`),
      description: e.t(`section.${t.id}.description`),
    })),
  ];
}
function wi(t) {
  let { ctx: r, data: i, state: a } = t,
    o = () => i.snapshot(t.directory(), t.sessionID()),
    [s, c] = (0, n.createSignal)(Date.now()),
    l = setInterval(() => c(Date.now()), vi);
  ((0, n.onCleanup)(() => clearInterval(l)),
    (0, n.createEffect)(() => {
      (0, n.onCleanup)(i.watch(t.directory(), t.sessionID()));
    }),
    a.load(),
    t.panel.load(),
    (0, n.createEffect)(() => {
      let e = o()?.settings;
      e && (0, n.untrack)(() => a.receive(e));
    }),
    (0, n.createEffect)(() => {
      let e = a.draft();
      e && t.setPreview(Object.fromEntries(e.changedKeys().map((t) => [t, e.value(t)])));
    }),
    (0, n.onCleanup)(() => t.setPreview(void 0)),
    (0, n.onMount)(() => {
      if (!t.target) return;
      let e = t.target;
      (0, n.createEffect)(() => {
        a.draft() &&
          queueMicrotask(() =>
            document
              .querySelector(`.oq-settings [data-action="${CSS.escape(e)}"]`)
              ?.scrollIntoView({ block: `start` }),
          );
      });
    }));
  let u = () => {
    let e = a.failure();
    if (e !== void 0)
      return typeof e == `object` && e && `type` in e && e.type === `rpc.unavailable`
        ? r.t(`settings.unavailable`)
        : r.t(`settings.error`, { message: D(e) });
  };
  return (() => {
    var i = kr();
    return (
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.Show, {
          get when() {
            return (0, e.memo)(() => !!(a.draft()?.saved() !== void 0 && a.schema()))()
              ? a.draft()
              : void 0;
          },
          get fallback() {
            return [
              (0, e.createComponent)(Ti, { ctx: r }),
              (() => {
                var t = Ar();
                return (
                  (0, e.insert)(
                    t,
                    (0, e.createComponent)(n.Show, {
                      get when() {
                        return u();
                      },
                      get fallback() {
                        return (() => {
                          var t = jr(),
                            n = t.firstChild;
                          return (
                            (0, e.insert)(
                              t,
                              (0, e.createComponent)(r.ui.Loader, { size: `large` }),
                              n,
                            ),
                            (0, e.insert)(t, () => r.t(`settings.loading`), null),
                            t
                          );
                        })();
                      },
                      children: (t) =>
                        (() => {
                          var n = Mr();
                          return ((0, e.insert)(n, t), n);
                        })(),
                    }),
                  ),
                  t
                );
              })(),
            ];
          },
          children: (n) =>
            (0, e.createComponent)(
              Di,
              (0, e.mergeProps)(t, {
                get draft() {
                  return n();
                },
                get rules() {
                  return a.schema().rules;
                },
                get path() {
                  return a.schema().path;
                },
                snapshot: o,
                nowMs: s,
              }),
            ),
        }),
      ),
      (0, e.effect)(() => (0, e.setAttribute)(i, `data-mode`, r.appearance.mode())),
      i
    );
  })();
}
function Ti(t) {
  let { ctx: r } = t,
    [i, a] = (0, n.createSignal)();
  return (
    (0, n.createEffect)(() => {
      let e = i(),
        t = e?.parentElement;
      if (!e || !t) return;
      let r = () => t.style.setProperty(`--oq-head-h`, `${e.offsetHeight}px`);
      if ((r(), typeof ResizeObserver > `u`)) return;
      let a = new ResizeObserver(r);
      (a.observe(e), (0, n.onCleanup)(() => a.disconnect()));
    }),
    (() => {
      var n = Nr(),
        i = n.firstChild,
        o = i.firstChild.firstChild,
        s = o.nextSibling;
      return (
        (0, e.use)(a, n),
        (0, e.insert)(o, () => r.t(`settings.title`)),
        (0, e.insert)(s, () => r.t(`settings.intro`)),
        (0, e.insert)(i, () => t.actions, null),
        (0, e.insert)(n, () => t.children, null),
        n
      );
    })()
  );
}
function Ei(e) {
  let t = ut;
  return Object.keys(e).filter((e) => t.includes(e.split(`.`)[0]));
}
function Di(t) {
  let { ctx: r, draft: i } = t,
    [a, o] = (0, n.createSignal)(!1),
    [s, c] = (0, n.createSignal)(),
    [l, u] = (0, n.createSignal)(!1),
    d = (e) => (i.unset(e) ? null : i.value(e)),
    f = (0, n.createMemo)(() => gt(Object.fromEntries(Ei(t.rules).map((e) => [e, i.value(e)])))),
    p = Ei(t.rules),
    m = (e) => {
      let t = f();
      for (let [n, r] of Or(t, e(t), p)) i.set(n, r);
    };
  async function h() {
    (o(!0), c(void 0));
    try {
      (await i.save(), u(!0), setTimeout(() => u(!1), 3e3));
    } catch (e) {
      c(D(e));
    } finally {
      o(!1);
    }
  }
  async function g() {
    let e = !0;
    try {
      e = await r.dialogs.confirm({
        title: r.t(`settings.discard.title`),
        description: r.t(`settings.discard.description`),
        confirm: r.t(`settings.discard`),
        danger: !0,
      });
    } catch {
      e = !0;
    }
    e && (i.discard(), c(void 0));
  }
  let _ = () => {
      let e = i.count();
      return e === 0
        ? r.t(`settings.unsaved.none`)
        : r.t(e === 1 ? `settings.unsaved.one` : `settings.unsaved.other`, { count: e });
    },
    v = (e) =>
      document
        .querySelector(`.oq-settings [data-action="${Y}.${e}"]`)
        ?.scrollIntoView({ block: `start`, behavior: `smooth` });
  return [
    (0, e.createComponent)(Ti, {
      ctx: r,
      get actions() {
        return (() => {
          var t = Fr(),
            n = t.firstChild;
          return (
            (0, e.insert)(
              n,
              (() => {
                var t = (0, e.memo)(() => !!(l() && i.count() === 0));
                return () => (t() ? r.t(`settings.saved`) : _());
              })(),
            ),
            (0, e.insert)(
              t,
              (0, e.createComponent)(r.ui.Button, {
                get disabled() {
                  return i.count() === 0 || a();
                },
                onClick: () => void g(),
                get children() {
                  return r.t(`settings.discard`);
                },
              }),
              null,
            ),
            (0, e.insert)(
              t,
              (0, e.createComponent)(r.ui.Button, {
                variant: `contrast`,
                get busy() {
                  return a();
                },
                get disabled() {
                  return i.count() === 0;
                },
                onClick: () => void h(),
                get children() {
                  return r.t(`settings.save`);
                },
              }),
              null,
            ),
            t
          );
        })();
      },
      get children() {
        return [
          (0, e.createComponent)(n.Show, {
            get when() {
              return s();
            },
            children: (t) =>
              (() => {
                var n = Mr();
                return ((0, e.insert)(n, () => r.t(`settings.saveFailed`, { message: t() })), n);
              })(),
          }),
          (() => {
            var t = Pr();
            return (
              (0, e.insert)(
                t,
                (0, e.createComponent)(n.For, {
                  each: dr,
                  children: (t) =>
                    (0, e.createComponent)(r.ui.Button, {
                      variant: `ghost-muted`,
                      size: `small`,
                      onClick: () => v(t.id),
                      get children() {
                        return r.t(`section.${t.id}`);
                      },
                    }),
                }),
              ),
              t
            );
          })(),
        ];
      },
    }),
    (() => {
      var r = Ar();
      return (
        (0, e.insert)(
          r,
          (0, e.createComponent)(n.For, {
            each: dr,
            children: (n) =>
              (0, e.createComponent)(
                Oi,
                (0, e.mergeProps)(t, { section: n, valueOf: d, shown: f, apply: m }),
              ),
          }),
        ),
        r
      );
    })(),
  ];
}
function Oi(t) {
  let { ctx: r, section: i, draft: a } = t,
    o = Object.hasOwn(N, `section.${i.id}.tui`) ? r.t(`section.${i.id}.tui`) : void 0,
    s = !i.instant && i.id !== `file` && i.id !== `opencode`,
    c = () => {
      for (let e of Tr(i, t.rules)) a.reset(e);
      i.id === `providers` && a.discardSwitches();
    },
    l = () => Cr(Sr(i, t.rules), pr),
    u = () => {
      let e = l()[0];
      return e === void 0 || e.heading !== void 0;
    };
  return (() => {
    var a = Lr(),
      d = a.firstChild.firstChild,
      f = d.firstChild,
      p = d.nextSibling;
    return (
      (0, e.insert)(f, () => r.t(`section.${i.id}`)),
      (0, e.insert)(
        d,
        (0, e.createComponent)(n.Show, {
          when: o,
          children: (t) =>
            (() => {
              var n = Rr();
              return ((0, e.insert)(n, () => r.t(`settings.tuiName`, { name: t() })), n);
            })(),
        }),
        null,
      ),
      (0, e.insert)(
        d,
        (0, e.createComponent)(n.Show, {
          when: s,
          get children() {
            var t = Ir();
            return (
              (0, e.insert)(
                t,
                (0, e.createComponent)(r.ui.Button, {
                  variant: `ghost`,
                  size: `small`,
                  onClick: c,
                  get children() {
                    return r.t(`settings.resetSection`);
                  },
                }),
              ),
              t
            );
          },
        }),
        null,
      ),
      (0, e.insert)(p, () => r.t(`section.${i.id}.description`)),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i.id === `providers`;
          },
          get children() {
            return (0, e.createComponent)(Ri, t);
          },
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i.id !== `providers`;
          },
          get children() {
            return [
              (0, e.createComponent)(n.Show, {
                get when() {
                  return (0, e.memo)(() => !!u())() && i.preset;
                },
                children: (n) =>
                  (0, e.createComponent)(X, {
                    get children() {
                      return (0, e.createComponent)(
                        Li,
                        (0, e.mergeProps)(t, {
                          get name() {
                            return n();
                          },
                        }),
                      );
                    },
                  }),
              }),
              (0, e.createComponent)(n.For, {
                get each() {
                  return l();
                },
                children: (a, o) =>
                  (0, e.createComponent)(X, {
                    get heading() {
                      return (0, e.memo)(() => !!a.heading)() && r.t(a.heading);
                    },
                    get children() {
                      return [
                        (0, e.createComponent)(n.Show, {
                          get when() {
                            return (0, e.memo)(() => !(o() !== 0 || u()))() && i.preset;
                          },
                          children: (n) =>
                            (0, e.createComponent)(
                              Li,
                              (0, e.mergeProps)(t, {
                                get name() {
                                  return n();
                                },
                              }),
                            ),
                        }),
                        (0, e.createComponent)(n.For, {
                          get each() {
                            return a.rows;
                          },
                          children: (n) =>
                            (0, e.createComponent)(
                              Ai,
                              (0, e.mergeProps)(t, {
                                get settingKey() {
                                  return n.key;
                                },
                                get rule() {
                                  return n.rule;
                                },
                              }),
                            ),
                        }),
                      ];
                    },
                  }),
              }),
            ];
          },
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i.editor;
          },
          children: (n) =>
            (0, e.createComponent)(
              Vi,
              (0, e.mergeProps)(t, {
                get surface() {
                  return n();
                },
              }),
            ),
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i.id === `plugin`;
          },
          get children() {
            return (0, e.createComponent)(Ui, t);
          },
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i.id === `file`;
          },
          get children() {
            return (0, e.createComponent)(Wi, t);
          },
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i.id === `opencode`;
          },
          get children() {
            return (0, e.createComponent)(Gi, t);
          },
        }),
        null,
      ),
      (0, e.effect)(() => (0, e.setAttribute)(a, `data-action`, `${Y}.${i.id}`)),
      a
    );
  })();
}
function X(t) {
  return (() => {
    var r = zr(),
      i = r.firstChild;
    return (
      (0, e.insert)(
        r,
        (0, e.createComponent)(n.Show, {
          get when() {
            return t.heading;
          },
          children: (t) =>
            (() => {
              var n = Br();
              return ((0, e.insert)(n, t), n);
            })(),
        }),
        i,
      ),
      (0, e.insert)(i, () => t.children),
      r
    );
  })();
}
function Z(t) {
  return (() => {
    var r = Hr(),
      i = r.firstChild,
      a = i.firstChild,
      o = i.nextSibling;
    return (
      (0, e.insert)(a, () => t.title, null),
      (0, e.insert)(a, () => t.chips, null),
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.Show, {
          get when() {
            return t.description || t.settingKey;
          },
          get children() {
            var r = Vr();
            return (
              (0, e.insert)(
                r,
                (0, e.createComponent)(n.Show, {
                  get when() {
                    return t.description;
                  },
                  children: (t) =>
                    (() => {
                      var n = Ur();
                      return ((0, e.insert)(n, t), n);
                    })(),
                }),
                null,
              ),
              (0, e.insert)(
                r,
                (0, e.createComponent)(n.Show, {
                  get when() {
                    return t.settingKey;
                  },
                  children: (t) =>
                    (() => {
                      var n = Wr();
                      return ((0, e.insert)(n, t), n);
                    })(),
                }),
                null,
              ),
              r
            );
          },
        }),
        null,
      ),
      (0, e.insert)(o, () => t.children),
      (0, e.effect)(
        (n) => {
          var i = t.changed === !0,
            a = t.nested === !0,
            o = t.action;
          return (
            i !== n.e && r.classList.toggle(`oq-changed`, (n.e = i)),
            a !== n.t && r.classList.toggle(`oq-nested`, (n.t = a)),
            o !== n.a && (0, e.setAttribute)(r, `data-action`, (n.a = o)),
            n
          );
        },
        { e: void 0, t: void 0, a: void 0 },
      ),
      r
    );
  })();
}
function ki(e, t) {
  let n = `setting.${t}.description`;
  return {
    title: Si(e, { key: `setting.${t}` }, t),
    description: Object.hasOwn(N, n) ? e.t(n) : void 0,
  };
}
function Ai(t) {
  let { ctx: r, draft: i, settingKey: a } = t,
    o = ki(r, a),
    s = t.section.instant === !0,
    [c, l] = (0, n.createSignal)(!1),
    [u, d] = (0, n.createSignal)(),
    f = (e) => {
      (d(void 0),
        s
          ? c() ||
            (l(!0),
            i
              .saveNow(a, e)
              .catch((e) => d(D(e)))
              .finally(() => l(!1)))
          : i.set(a, e));
    },
    p = (0, n.createMemo)(() => yr(a, t.rule, t.valueOf(a)), void 0, { equals: yi });
  return (0, e.createComponent)(Z, {
    ctx: r,
    action: `${Y}.${a}`,
    get title() {
      return o.title;
    },
    get description() {
      return u() ?? o.description;
    },
    get settingKey() {
      return s ? `${a} · ${r.t(`settings.savesAtOnce`)}` : a;
    },
    get changed() {
      return i.changedKeys().includes(a);
    },
    get nested() {
      return t.nested;
    },
    get chips() {
      return (0, e.createComponent)(n.Show, {
        get when() {
          return fr.has(a);
        },
        get children() {
          var t = Gr();
          return ((0, e.insert)(t, () => r.t(`settings.tuiOnly`)), t);
        },
      });
    },
    get children() {
      return (0, e.createComponent)(Mi, {
        ctx: r,
        settingKey: a,
        get title() {
          return o.title;
        },
        get control() {
          return p();
        },
        get value() {
          return t.valueOf(a);
        },
        get disabled() {
          return c();
        },
        set: f,
      });
    },
  });
}
function ji(t) {
  let r = () => t.options.findIndex((e) => yi(e.value, t.value));
  return (() => {
    var i = Kr();
    return (
      i.addEventListener(`change`, (e) => {
        let n = t.options[Number(e.currentTarget.value)];
        n && t.onPick(n.value);
      }),
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.For, {
          get each() {
            return t.options;
          },
          children: (t, n) =>
            (() => {
              var i = qr();
              return (
                (0, e.insert)(i, () => t.label),
                (0, e.effect)(() => (i.selected = n() === r())),
                (0, e.effect)(() => (i.value = String(n()))),
                i
              );
            })(),
        }),
      ),
      (0, e.effect)(
        (n) => {
          var r = t.label,
            a = t.disabled;
          return (
            r !== n.e && (0, e.setAttribute)(i, `aria-label`, (n.e = r)),
            a !== n.t && (i.disabled = n.t = a),
            n
          );
        },
        { e: void 0, t: void 0 },
      ),
      i
    );
  })();
}
function Mi(t) {
  let { ctx: n } = t,
    r = (e) => e.map((e) => ({ value: e.value, label: Si(n, e.words, String(e.value)) }));
  return (0, e.memo)(() => {
    let i = t.control;
    switch (i.kind) {
      case `switch`:
        return (0, e.createComponent)(n.ui.Switch, {
          get label() {
            return t.title;
          },
          hideLabel: !0,
          get checked() {
            return t.value === !0;
          },
          get disabled() {
            return t.disabled;
          },
          onChange: (e) => t.set(e),
        });
      case `select`:
        return (0, e.createComponent)(ji, {
          get label() {
            return t.title;
          },
          get options() {
            return r(i.options);
          },
          get value() {
            return t.value;
          },
          get disabled() {
            return t.disabled;
          },
          get onPick() {
            return t.set;
          },
        });
      case `number`:
        return (0, e.createComponent)(Ni, (0, e.mergeProps)(t, { control: i }));
      case `color`:
        return (0, e.createComponent)(
          Ii,
          (0, e.mergeProps)(t, {
            get options() {
              return r(i.options);
            },
          }),
        );
      case `text`:
        return (() => {
          var n = Jr();
          return (
            n.addEventListener(`change`, (e) => t.set(e.currentTarget.value)),
            (0, e.use)((e) => bi(e, () => String(t.value ?? ``)), n),
            (0, e.effect)(
              (r) => {
                var a = t.title,
                  o = i.maxLength;
                return (
                  a !== r.e && (0, e.setAttribute)(n, `aria-label`, (r.e = a)),
                  o !== r.t && (0, e.setAttribute)(n, `maxlength`, (r.t = o)),
                  r
                );
              },
              { e: void 0, t: void 0 },
            ),
            n
          );
        })();
      case `none`:
        return null;
    }
  });
}
function Ni(t) {
  let { ctx: r } = t,
    [i, a] = (0, n.createSignal)(!1),
    o = t.control.word,
    s = () => o !== void 0 && t.value === o,
    c = xr(t.control);
  (0, n.createEffect)(
    (0, n.on)(
      () => t.value,
      () => a(!1),
      { defer: !0 },
    ),
  );
  let l = () =>
    (() => {
      var n = Yr();
      return (
        n.addEventListener(`change`, (e) => {
          let n = br(t.control, e.currentTarget.value);
          (a(n === void 0), n !== void 0 && t.set(n));
        }),
        (0, e.use)((e) => bi(e, () => (typeof t.value == `number` ? String(t.value) : ``), i), n),
        (0, e.effect)(
          (a) => {
            var o = t.title,
              s = i(),
              l = t.control.min ?? t.control.above,
              u = t.control.max,
              d = t.control.integer ? 1 : `any`,
              f = c ? Si(r, c) : void 0;
            return (
              o !== a.e && (0, e.setAttribute)(n, `aria-label`, (a.e = o)),
              s !== a.t && (0, e.setAttribute)(n, `aria-invalid`, (a.t = s)),
              l !== a.a && (0, e.setAttribute)(n, `min`, (a.a = l)),
              u !== a.o && (0, e.setAttribute)(n, `max`, (a.o = u)),
              d !== a.i && (0, e.setAttribute)(n, `step`, (a.i = d)),
              f !== a.n && (0, e.setAttribute)(n, `placeholder`, (a.n = f)),
              a
            );
          },
          { e: void 0, t: void 0, a: void 0, o: void 0, i: void 0, n: void 0 },
        ),
        n
      );
    })();
  return (() => {
    var a = Qr();
    return (
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          when: o !== void 0,
          get children() {
            return (0, e.createComponent)(ji, {
              get label() {
                return t.title;
              },
              get options() {
                return [
                  { value: !0, label: String(o) },
                  { value: !1, label: r.t(`settings.fixed`) },
                ];
              },
              get value() {
                return s();
              },
              onPick: (e) => {
                e === !0 ? t.set(o) : s() && t.set(Pi(t.control));
              },
            });
          },
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return !s();
          },
          get children() {
            return l();
          },
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return c && !s();
          },
          get children() {
            var t = Xr();
            return ((0, e.insert)(t, () => Si(r, c)), t);
          },
        }),
        null,
      ),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return i();
          },
          get children() {
            var t = Zr();
            return ((0, e.insert)(t, () => r.t(`settings.invalid`)), t);
          },
        }),
        null,
      ),
      a
    );
  })();
}
function Pi(e) {
  return Math.min(e.max ?? 10, Math.max(e.min ?? 10, 10));
}
var Fi = /^#[0-9a-f]{6}$/iu;
function Ii(t) {
  let r = () => typeof t.value == `string` && Fi.test(t.value);
  return (() => {
    var i = Qr();
    return (
      (0, e.insert)(
        i,
        (0, e.createComponent)(ji, {
          get label() {
            return t.title;
          },
          get options() {
            return [...t.options, { value: `#`, label: t.ctx.t(`settings.custom`) }];
          },
          get value() {
            return (0, e.memo)(() => !!r())() ? `#` : t.value;
          },
          onPick: (e) => t.set(e === `#` ? `#89b4fa` : e),
        }),
        null,
      ),
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.Show, {
          get when() {
            return r();
          },
          get children() {
            var n = $r();
            return (
              n.addEventListener(`change`, (e) => t.set(e.currentTarget.value.toLowerCase())),
              (0, e.use)((e) => bi(e, () => String(t.value)), n),
              (0, e.effect)(() => (0, e.setAttribute)(n, `aria-label`, t.title)),
              n
            );
          },
        }),
        null,
      ),
      i
    );
  })();
}
function Li(t) {
  let { ctx: r, draft: i } = t,
    a = () => cr(t.name, t.valueOf),
    o = (e) => {
      for (let [n, r] of Object.entries(sr[t.name][e] ?? {}))
        Object.hasOwn(t.rules, n) && i.set(n, r);
    };
  return (0, e.createComponent)(Z, {
    ctx: r,
    get action() {
      return `${Y}.preset.${t.name}`;
    },
    get title() {
      return r.t(`preset.${t.name}`);
    },
    get description() {
      return r.t(`preset.description`);
    },
    get children() {
      var i = ei();
      return (
        (0, e.insert)(
          i,
          (0, e.createComponent)(n.For, {
            get each() {
              return Dr(t.name);
            },
            children: (n) =>
              (() => {
                var i = ti();
                return (
                  (i.$$click = () => o(n)),
                  (0, e.insert)(i, () => Si(r, { key: `preset.${t.name}.${n}` }, n)),
                  (0, e.effect)(() => (0, e.setAttribute)(i, `aria-pressed`, a() === n)),
                  i
                );
              })(),
          }),
        ),
        (0, e.effect)(() => (0, e.setAttribute)(i, `aria-label`, r.t(`preset.${t.name}`))),
        i
      );
    },
  });
}
function Ri(t) {
  let { ctx: r, draft: i } = t,
    a = () => i.value(`providers.off`) ?? [],
    o = () => i.saved()?.values[`providers.off`] ?? [],
    s = () => i.saved()?.providers ?? [],
    c = () => i.saved()?.custom ?? [],
    l = (e) => {
      if (e === `custom`) {
        let e = c().length;
        return r.t(e === 1 ? `providers.defined.one` : `providers.defined.other`, { count: e });
      }
      let n = t.snapshot()?.providers.find((t) => t.providerId === e);
      return n ? r.t(n.error ? `providers.failing` : `providers.found`) : r.t(`providers.notFound`);
    },
    u = (e) => t.snapshot()?.providers.some((t) => t.providerId === e && t.error);
  return [
    (0, e.createComponent)(X, {
      get heading() {
        return r.t(`providers.builtIn`);
      },
      get children() {
        return (0, e.createComponent)(n.For, {
          get each() {
            return s();
          },
          children: (s) => {
            let c = () => Hn(a(), s.id);
            return [
              (0, e.createComponent)(Z, {
                ctx: r,
                get action() {
                  return `${Y}.provider.${s.id}`;
                },
                get title() {
                  return s.label;
                },
                get settingKey() {
                  return s.id;
                },
                get changed() {
                  return Hn(o(), s.id) !== c();
                },
                get chips() {
                  return (() => {
                    var t = Rr();
                    return (
                      (0, e.insert)(t, () => l(s.id)),
                      (0, e.effect)(() => t.classList.toggle(`oq-bad`, u(s.id) === !0)),
                      t
                    );
                  })();
                },
                get children() {
                  return (0, e.createComponent)(r.ui.Switch, {
                    get label() {
                      return r.t(`providers.switch`, { name: s.label });
                    },
                    hideLabel: !0,
                    get checked() {
                      return c();
                    },
                    onChange: (e) => i.set(Vn, Un(a(), s.id, e)),
                  });
                },
              }),
              (0, e.createComponent)(n.Show, {
                get when() {
                  return c();
                },
                get children() {
                  return (0, e.createComponent)(n.For, {
                    get each() {
                      return (lr[s.id] ?? []).filter((e) => Object.hasOwn(t.rules, e));
                    },
                    children: (n) =>
                      (0, e.createComponent)(
                        Ai,
                        (0, e.mergeProps)(t, {
                          settingKey: n,
                          get rule() {
                            return t.rules[n];
                          },
                          nested: !0,
                        }),
                      ),
                  });
                },
              }),
            ];
          },
        });
      },
    }),
    (0, e.createComponent)(n.Show, {
      get when() {
        return c().length > 0;
      },
      get children() {
        return (0, e.createComponent)(X, {
          get heading() {
            return r.t(`providers.custom`);
          },
          get children() {
            return (0, e.createComponent)(n.For, {
              get each() {
                return c();
              },
              children: (n) => (0, e.createComponent)(zi, (0, e.mergeProps)(t, { entry: n })),
            });
          },
        });
      },
    }),
  ];
}
function zi(t) {
  let { ctx: n, draft: r, entry: i } = t,
    a = i.request,
    o = () =>
      [
        r.changedSinceReview(i.id) ? n.t(`providers.custom.changed`) : ``,
        a
          ? n.t(`providers.custom.remote`, { key: a.key, url: a.url })
          : n.t(`providers.custom.local`),
        a?.insecure ? n.t(`providers.custom.insecure`) : ``,
      ]
        .filter(Boolean)
        .join(` `);
  return (0, e.createComponent)(Z, {
    ctx: n,
    get action() {
      return `${Y}.custom.${i.id}`;
    },
    get title() {
      return i.label;
    },
    get description() {
      return o();
    },
    get settingKey() {
      return i.id;
    },
    get changed() {
      return r.customOn(i.id) !== i.enabled;
    },
    get children() {
      return (0, e.createComponent)(n.ui.Switch, {
        get label() {
          return n.t(`providers.switch`, { name: i.label });
        },
        hideLabel: !0,
        get checked() {
          return r.customOn(i.id);
        },
        onChange: (e) => r.switchCustom(i.id, e),
      });
    },
  });
}
function Bi(e, t) {
  return t === `lowest` ? e.t(`settings.window.lowest`) : B[t].short;
}
function Vi(t) {
  let { ctx: r } = t,
    i = (0, n.createMemo)(() => $n(t.surface, t.snapshot())),
    a = (0, n.createMemo)(() => i().lines(t.shown(), t.nowMs())),
    o = (0, n.createMemo)(() => a().map((e) => e.id), void 0, { equals: yi }),
    s = (e) => a().find((t) => t.id === e),
    c = t.surface === `sidebar` || t.surface === `toast`,
    l = t.surface === `collapsed` || t.surface === `statusLine`,
    u = c ? r.t(`editor.summaryNames`) : l ? r.t(`editor.summaryWindow`) : r.t(`editor.summary`),
    d = () => {
      let e = new Set(
        (t.snapshot()?.providers ?? []).flatMap((e) =>
          e.rows.flatMap((e) => (e.window && e.percentRemaining !== void 0 ? [e.window] : [])),
        ),
      );
      return [`lowest`, ...Object.keys(B).filter((t) => e.has(t))];
    },
    f = () => t.shown()[t.surface].window[`*`] ?? `lowest`;
  return (() => {
    var p = ii(),
      m = p.firstChild;
    return (
      (0, e.insert)(m, u),
      (0, e.insert)(
        p,
        (0, e.createComponent)(n.Show, {
          get when() {
            return a().length > 0;
          },
          get fallback() {
            return (() => {
              var t = ai();
              return ((0, e.insert)(t, () => r.t(`editor.empty`)), t);
            })();
          },
          get children() {
            var a = ri();
            return (
              (0, e.insert)(
                a,
                (0, e.createComponent)(n.Show, {
                  when: l,
                  get children() {
                    var n = ni(),
                      i = n.firstChild.nextSibling,
                      a = i.firstChild,
                      o = a.nextSibling.nextSibling,
                      s = i.nextSibling;
                    return (
                      (0, e.insert)(a, () => r.t(`editor.allProviders`)),
                      (0, e.insert)(o, () => r.t(`editor.allProvidersNote`)),
                      (0, e.insert)(
                        n,
                        (0, e.createComponent)(ji, {
                          get label() {
                            return r.t(`editor.allProviders`);
                          },
                          get options() {
                            return d().map((e) => ({ value: e, label: Bi(r, e) }));
                          },
                          get value() {
                            return f();
                          },
                          onPick: (e) =>
                            t.apply((n) =>
                              J(n, [t.surface, `window`, `*`], e === `lowest` ? void 0 : e),
                            ),
                        }),
                        s,
                      ),
                      n
                    );
                  },
                }),
                null,
              ),
              (0, e.insert)(
                a,
                (0, e.createComponent)(n.For, {
                  get each() {
                    return o();
                  },
                  children: (r) =>
                    (0, e.createComponent)(n.Show, {
                      get when() {
                        return s(r);
                      },
                      children: (n) =>
                        (0, e.createComponent)(
                          Hi,
                          (0, e.mergeProps)(t, { line: n, editor: i, names: c }),
                        ),
                    }),
                }),
                null,
              ),
              a
            );
          },
        }),
        null,
      ),
      p
    );
  })();
}
function Hi(t) {
  let { ctx: r, editor: i } = t,
    a = t.line,
    o = a().id,
    s = () => (a().row ? [] : i().windowChoices(o, t.shown())),
    c = () => (a().row && t.names ? i().rename(o) : void 0),
    l = t.surface === `toast` ? `toast` : `sidebar`,
    u = () => t.shown()[l].names[o] ?? ``,
    d = (e) => {
      let n = t.surface;
      return i().pickWindow(o, e)(t.shown())[n].window[o] === void 0;
    },
    f = (e) => (d(e) ? `${Bi(r, e)} (${r.t(`editor.sameAsAll`)})` : Bi(r, e));
  return (() => {
    var l = si(),
      d = l.firstChild,
      p = d.nextSibling,
      m = p.nextSibling,
      h = m.firstChild,
      g = h.nextSibling;
    return (
      d.addEventListener(`change`, () => t.apply(i().toggleHidden(o))),
      (0, e.insert)(
        p,
        (() => {
          var t = (0, e.memo)(() => !!a().row);
          return () =>
            t()
              ? a().label
              : (() => {
                  var t = ci();
                  return ((0, e.insert)(t, () => a().label), t);
                })();
        })(),
        null,
      ),
      (0, e.insert)(
        p,
        (0, e.createComponent)(n.Show, {
          get when() {
            return a().detail;
          },
          get children() {
            var t = oi();
            return (t.firstChild, (0, e.insert)(t, () => a().detail, null), t);
          },
        }),
        null,
      ),
      (0, e.insert)(
        l,
        (0, e.createComponent)(n.Show, {
          get when() {
            return c();
          },
          get fallback() {
            return (0, e.createComponent)(n.Show, {
              get when() {
                return s().length > 0;
              },
              get fallback() {
                return li();
              },
              get children() {
                return (0, e.createComponent)(ji, {
                  get label() {
                    return r.t(`editor.window`, { name: a().label });
                  },
                  get options() {
                    return s().map((e) => ({ value: e, label: f(e) }));
                  },
                  get value() {
                    return a().window;
                  },
                  onPick: (e) => t.apply(i().pickWindow(o, e)),
                });
              },
            });
          },
          children: (n) =>
            (() => {
              var i = ui();
              return (
                i.addEventListener(`change`, (e) => t.apply(n().apply(e.currentTarget.value))),
                (0, e.use)((e) => bi(e, u), i),
                (0, e.effect)(
                  (t) => {
                    var n = r.t(`editor.rename`, { name: a().label }),
                      o = a().label;
                    return (
                      n !== t.e && (0, e.setAttribute)(i, `aria-label`, (t.e = n)),
                      o !== t.t && (0, e.setAttribute)(i, `placeholder`, (t.t = o)),
                      t
                    );
                  },
                  { e: void 0, t: void 0 },
                ),
                i
              );
            })(),
        }),
        m,
      ),
      (h.$$click = () => t.apply(i().move(o, -1))),
      (g.$$click = () => t.apply(i().move(o, 1))),
      (0, e.effect)(
        (t) => {
          var n = !!a().row,
            i = !!a().muted,
            o = !!a().hidden,
            s = r.t(`editor.show`, { name: a().label }),
            c = r.t(`editor.up`, { name: a().label }),
            u = r.t(`editor.down`, { name: a().label });
          return (
            n !== t.e && l.classList.toggle(`oq-tr-row`, (t.e = n)),
            i !== t.t && l.classList.toggle(`oq-tr-muted`, (t.t = i)),
            o !== t.a && l.classList.toggle(`oq-tr-hidden`, (t.a = o)),
            s !== t.o && (0, e.setAttribute)(d, `aria-label`, (t.o = s)),
            c !== t.i && (0, e.setAttribute)(h, `aria-label`, (t.i = c)),
            u !== t.n && (0, e.setAttribute)(g, `aria-label`, (t.n = u)),
            t
          );
        },
        { e: void 0, t: void 0, a: void 0, o: void 0, i: void 0, n: void 0 },
      ),
      (0, e.effect)(() => (d.checked = !a().hidden)),
      l
    );
  })();
}
function Ui(t) {
  let { ctx: r, data: i } = t,
    [a, o] = (0, n.createSignal)(),
    [s, c] = (0, n.createSignal)(),
    [l, u] = (0, n.createSignal)(),
    [d, f] = (0, n.createSignal)(),
    [p, m] = (0, n.createSignal)(!1);
  (i.notices().then(o, (e) => u(D(e))),
    (0, n.createEffect)(() => {
      let e = t.sessionID(),
        r = !0;
      ((0, n.onCleanup)(() => {
        r = !1;
      }),
        c(void 0),
        f(void 0),
        i.status(e).then(
          (e) => {
            r && c(e);
          },
          (e) => {
            r && f(D(e));
          },
        ));
    }));
  let h = () => {
    let e = s();
    e !== void 0 &&
      r.system
        .copy(e)
        .then(() => {
          (m(!0), setTimeout(() => m(!1), 2e3));
        })
        .catch(() => {});
  };
  return [
    (0, e.createComponent)(n.Show, {
      get when() {
        return l() ?? d();
      },
      children: (t) =>
        (() => {
          var n = Mr();
          return ((0, e.insert)(n, () => r.t(`plugin.loadFailed`, { message: t() })), n);
        })(),
    }),
    (0, e.createComponent)(X, {
      get heading() {
        return r.t(`plugin.notices`);
      },
      get children() {
        return (0, e.createComponent)(n.Show, {
          get when() {
            return a();
          },
          get fallback() {
            return (() => {
              var t = fi();
              return ((0, e.insert)(t, (0, e.createComponent)(r.ui.Loader, {})), t);
            })();
          },
          children: (t) =>
            (0, e.createComponent)(n.Show, {
              get when() {
                return t().length > 0;
              },
              get fallback() {
                return (() => {
                  var t = pi();
                  return ((0, e.insert)(t, () => r.t(`plugin.noNotices`)), t);
                })();
              },
              get children() {
                return (0, e.createComponent)(n.For, {
                  get each() {
                    return t();
                  },
                  children: (t) =>
                    (() => {
                      var i = fi();
                      return (
                        (0, e.insert)(i, () => t.message, null),
                        (0, e.insert)(
                          i,
                          (0, e.createComponent)(n.Show, {
                            get when() {
                              return t.url;
                            },
                            children: (t) => [
                              ` `,
                              (() => {
                                var n = mi();
                                return (
                                  (n.$$click = (e) => {
                                    (e.preventDefault(), r.system.openExternal(t()));
                                  }),
                                  (0, e.insert)(n, t),
                                  (0, e.effect)(() => (0, e.setAttribute)(n, `href`, t())),
                                  n
                                );
                              })(),
                            ],
                          }),
                          null,
                        ),
                        i
                      );
                    })(),
                });
              },
            }),
        });
      },
    }),
    (() => {
      var t = di(),
        i = t.firstChild,
        a = i.firstChild;
      return (
        (0, e.insert)(a, () => r.t(`plugin.status`)),
        (0, e.insert)(
          i,
          (0, e.createComponent)(r.ui.Button, {
            size: `small`,
            get disabled() {
              return s() === void 0;
            },
            onClick: h,
            get children() {
              return (0, e.memo)(() => !!p())() ? r.t(`plugin.copied`) : r.t(`plugin.copy`);
            },
          }),
          null,
        ),
        (0, e.insert)(
          t,
          (0, e.createComponent)(n.Show, {
            get when() {
              return s();
            },
            get fallback() {
              return (() => {
                var t = ai();
                return ((0, e.insert)(t, () => r.t(`plugin.statusLoading`)), t);
              })();
            },
            children: (t) =>
              (() => {
                var n = hi();
                return ((0, e.insert)(n, t), n);
              })(),
          }),
          null,
        ),
        t
      );
    })(),
  ];
}
function Wi(t) {
  let { ctx: r, draft: i } = t,
    a = r.desktop,
    o = (e) => {
      if (e === `providers.custom`) {
        let e = i.saved()?.custom.length ?? 0;
        return r.t(e === 1 ? `providers.defined.one` : `providers.defined.other`, { count: e });
      }
      return r.t(`file.default`, { value: JSON.stringify(t.rules[e]?.default ?? null) });
    };
  return (0, e.createComponent)(X, {
    get children() {
      return [
        (0, e.createComponent)(n.For, {
          get each() {
            return Er(t.rules);
          },
          children: (t) => {
            let n = ki(r, t);
            return (0, e.createComponent)(Z, {
              ctx: r,
              action: `${Y}.${t}`,
              get title() {
                return n.title;
              },
              get description() {
                return n.description;
              },
              settingKey: t,
              get children() {
                var n = _i();
                return ((0, e.insert)(n, () => o(t)), n);
              },
            });
          },
        }),
        (() => {
          var i = gi(),
            o = i.firstChild,
            s = o.firstChild.firstChild,
            l = o.nextSibling;
          return (
            (0, e.insert)(s, () => t.path),
            (0, e.insert)(
              l,
              (0, e.createComponent)(n.Show, {
                get when() {
                  return c(t.path) && a;
                },
                children: (n) => [
                  (0, e.createComponent)(r.ui.Button, {
                    icon: `open-file`,
                    onClick: () =>
                      void n()
                        .launch(t.path)
                        .catch(() => {}),
                    get children() {
                      return r.t(`file.open`);
                    },
                  }),
                  (0, e.createComponent)(r.ui.Button, {
                    icon: `folder`,
                    onClick: () =>
                      void n()
                        .reveal(t.path)
                        .catch(() => {}),
                    get children() {
                      return r.t(`file.reveal`);
                    },
                  }),
                ],
              }),
              null,
            ),
            (0, e.insert)(
              l,
              (0, e.createComponent)(r.ui.Button, {
                icon: `copy`,
                onClick: () => void r.system.copy(t.path).catch(() => {}),
                get children() {
                  return r.t(`file.copyPath`);
                },
              }),
              null,
            ),
            i
          );
        })(),
      ];
    },
  });
}
function Gi(t) {
  let { ctx: n } = t;
  return (0, e.createComponent)(X, {
    get children() {
      return [
        (0, e.createComponent)(Z, {
          ctx: n,
          action: `${Y}.opencode.panel`,
          get title() {
            return n.t(`opencode.panel`);
          },
          get description() {
            return n.t(`opencode.panel.description`);
          },
          get children() {
            return (0, e.createComponent)(n.ui.Switch, {
              get label() {
                return n.t(`opencode.panel`);
              },
              hideLabel: !0,
              get checked() {
                return t.panel.open();
              },
              onChange: (e) => t.panel.set(e),
            });
          },
        }),
        (0, e.createComponent)(Z, {
          ctx: n,
          action: `${Y}.opencode.theme`,
          get title() {
            return n.t(`opencode.theme`);
          },
          get description() {
            return n.t(`opencode.theme.description`);
          },
          get children() {
            return (0, e.createComponent)(n.ui.Button, {
              onClick: () => n.layout?.settings(`appearance`),
              get children() {
                return n.t(`opencode.openSettings`);
              },
            });
          },
        }),
      ];
    },
  });
}
(0, e.delegateEvents)([`click`]);
var Ki = { quota: 0, other: 0 },
  qi = 1,
  Ji = 12,
  Yi = (e) => Number.isFinite(e) && e > 0;
function Xi(e, t, n) {
  let r = Math.round(n);
  return !Yi(r) || e[t] === r ? e : { ...e, [t]: r };
}
function Zi(e, t) {
  if (t === void 0) return;
  let n = e - t;
  return Math.abs(n) < qi ? void 0 : n;
}
function Qi(e) {
  let { shows: t, held: n, current: r, widths: i } = e;
  return n === t
    ? { widths: i, narrowerBy: void 0 }
    : t === `other`
      ? n === `quota`
        ? { widths: i, narrowerBy: Zi(r, Yi(i.other) ? i.other : void 0) }
        : { widths: Yi(i.other) ? i : Xi(i, `other`, r), narrowerBy: void 0 }
      : {
          widths: n === `other` || !Yi(i.other) ? Xi(i, `other`, r) : i,
          narrowerBy: Zi(r, Yi(i.quota) ? i.quota : 0),
        };
}
function $i(e, t, n) {
  return n ? e - t : e + t;
}
function ea(e, t, n) {
  if (e.length < t) return !1;
  let r = e.slice(-t);
  return Math.max(...r) - Math.min(...r) <= n;
}
var ta = (e) => e.width > 0 && e.height > 0;
function na(e, t, n) {
  if (![e, t, n].every(ta)) return !1;
  let r = n.left >= t.right - qi ? t.right : n.right <= t.left + qi ? t.left : void 0;
  return r !== void 0 && Math.abs(e.left + e.width / 2 - r) <= Ji;
}
var ra = `[data-slot="session-side-panel-presence"]`,
  ia = `[data-slot="session-chat-panel"]`,
  aa = `:scope > div > [data-component="resize-handle"][data-direction="horizontal"]`,
  oa = `[data-slot="session-side-pane"]`,
  sa = `.oq-panel`,
  ca = 4,
  la = 0.5,
  ua = 2e3,
  da = !1,
  fa = (e) => {
    let t = e.getBoundingClientRect();
    return t.width > 0 && t.height > 0;
  },
  pa = (e) => {
    let t = [...e.querySelectorAll(sa)].some((e) => !e.closest(`.hidden`));
    return `${e.querySelectorAll(oa).length}:${t ? `quota` : `-`}`;
  };
function ma() {
  try {
    let e = [...document.querySelectorAll(ra)].filter(fa),
      t = e[0];
    if (e.length !== 1 || !t) return;
    let n = t.parentElement?.querySelector(`:scope > ${ia}`);
    if (!n) return;
    let r = t.getBoundingClientRect(),
      i = n.getBoundingClientRect(),
      a = [...n.querySelectorAll(aa)].find((e) => na(e.getBoundingClientRect(), i, r));
    if (!a) return;
    let o = t.querySelectorAll(oa),
      [s] = o;
    return {
      divider: a,
      width: r.width,
      element: t,
      quotaAlone: o.length === 1 && !!s && [...s.querySelectorAll(sa)].some(fa),
    };
  } catch {
    return;
  }
}
function ha(e) {
  if (typeof requestAnimationFrame > `u`) return () => {};
  let t = performance.now(),
    n = [],
    r = 0,
    i = !1,
    a = () => {
      if (i) return;
      let o = ma();
      if (o) {
        if ((n.push(o.width), ea(n, ca, la))) {
          e(o);
          return;
        }
      } else n.length = 0;
      performance.now() - t < ua && (r = requestAnimationFrame(a));
    };
  return (
    (r = requestAnimationFrame(a)),
    () => {
      ((i = !0), cancelAnimationFrame(r));
    }
  );
}
function ga(e, t) {
  if (typeof MutationObserver > `u` || typeof requestAnimationFrame > `u`) return () => {};
  let n = e.element,
    r = pa(n),
    i = !1,
    a = 0,
    o = () => {
      i = !1;
      let e = pa(n);
      e !== r && ((r = e), t());
    };
  try {
    let e = new MutationObserver(() => {
      i || ((i = !0), (a = requestAnimationFrame(o)));
    });
    return (
      e.observe(n, { childList: !0, subtree: !0, attributes: !0, attributeFilter: [`class`] }),
      () => {
        (e.disconnect(), cancelAnimationFrame(a));
      }
    );
  } catch {
    return () => {};
  }
}
function _a(e, t) {
  let { divider: n } = e;
  if (n.hasAttribute(`data-dragging`)) return !1;
  try {
    let e = n.getBoundingClientRect(),
      r = e.left + e.width / 2,
      i = e.top + e.height / 2,
      a = $i(r, t, getComputedStyle(n).direction === `rtl`),
      o = (e, t) =>
        new MouseEvent(e, {
          bubbles: !0,
          cancelable: !0,
          view: window,
          button: 0,
          detail: 1,
          clientX: t,
          clientY: i,
        });
    da = !0;
    try {
      (n.dispatchEvent(
        new PointerEvent(`pointerdown`, { bubbles: !0, button: 0, clientX: r, clientY: i }),
      ),
        n.dispatchEvent(o(`mousedown`, r)),
        document.dispatchEvent(o(`mousemove`, a)));
    } finally {
      (document.dispatchEvent(o(`mouseup`, a)),
        document.dispatchEvent(new PointerEvent(`pointerup`, { bubbles: !0 })),
        (da = !1));
    }
    return !0;
  } catch {
    return !1;
  }
}
function va(e, t) {
  if (typeof document > `u`) return () => {};
  let n = () => {},
    r = () => {
      (n(), (n = ha(t)));
    },
    i = (t) => {
      !da &&
        t.target instanceof Element &&
        ma()?.divider?.contains(t.target) &&
        (e(), document.addEventListener(`mouseup`, r, { once: !0, capture: !0 }));
    };
  return (
    document.addEventListener(`mousedown`, i, !0),
    () => {
      (document.removeEventListener(`mousedown`, i, !0),
        document.removeEventListener(`mouseup`, r, !0),
        n());
    }
  );
}
function ya(e) {
  try {
    let { Schema: t } = require("effect"),
      n = t.Struct({ quota: t.Finite, other: t.Finite });
    return e.storage.store(`side-width`, { schema: n, initial: { ...Ki } });
  } catch {
    let [e, t] = (0, n.createSignal)({ ...Ki });
    return {
      get value() {
        return e();
      },
      ready: () => !0,
      set: t,
    };
  }
}
var ba = (e) => typeof e.width == `function` && typeof e.resize == `function`;
function xa(e, t) {
  try {
    let n = e.layout?.side;
    if (!n || !ba(n)) return;
    let r = n.width(t);
    return r !== void 0 && typeof r != `number`
      ? void 0
      : { get: () => n.width(t), set: (e) => n.resize(t, e) };
  } catch {
    return;
  }
}
function Sa(e, t, r) {
  let i = ya(e),
    a = () => i.value ?? Ki,
    o = new Map(),
    s,
    c,
    l,
    u = !1,
    d = (e) => {
      u ||
        ((u = !0),
        console.warn(`[opencode-quota] the side panel's width is left to OpenCode: ${String(e)}`));
    };
  if (r) {
    let t = !1;
    (0, n.createEffect)(() => {
      try {
        if (t || !i.ready() || !e.layout.ready()) return;
        t = !0;
        let n = a().quota;
        n > 0 && r.get() === void 0 && r.set(n);
      } catch (e) {
        console.warn(`[opencode-quota] Desktop's panel width API failed: ${String(e)}`);
      }
    });
  } else
    ((0, n.createEffect)(() => {
      try {
        if (!i.ready()) return;
        c ??= va(
          () => {
            (s?.(), (s = void 0));
          },
          (t) => {
            try {
              let n = e.sessions?.current();
              if (!n?.server.builtin) return;
              let r = t.quotaAlone ? `quota` : `other`;
              (o.set(n.key, r), i.set(Xi(a(), r, t.width)), l?.());
            } catch (e) {
              d(e);
            }
          },
        );
        let r = e.layout,
          u = e.sessions?.current();
        if (!r || !u?.server.builtin || r.narrow() || !r.side.opened(u)) return;
        let f = r.state(t, u) === `visible`,
          p = () => {},
          m,
          h = () => {
            (s?.(), (s = ha(g)));
          },
          g = (e) => {
            try {
              f && e.element !== m && (p(), (m = e.element), (p = ga(e, h)));
              let t = f && e.quotaAlone ? `quota` : `other`,
                n = a(),
                r = Math.round(e.width),
                s = Qi({ shows: t, held: o.get(u.key), current: r, widths: n });
              if (s.narrowerBy !== void 0 && !_a(e, s.narrowerBy)) return;
              (o.set(u.key, t), s.widths !== n && i.set(s.widths));
            } catch (e) {
              d(e);
            }
          };
        ((l = h),
          h(),
          (0, n.onCleanup)(() => {
            ((l = void 0), s?.(), (s = void 0), p());
          }));
      } catch (e) {
        d(e);
      }
    }),
      (0, n.onCleanup)(() => c?.()));
}
var Ca = (0, e.template)(`<button type=button class=oq-sitem><span class=oq-sname>`),
  wa = (0, e.template)(`<span>`),
  Ta = (0, e.template)(`<span>(<!>)`),
  Ea = (0, e.template)(`<button type=button class=oq-sarrow>‹ `),
  Da = (0, e.template)(`<button type=button class=oq-sarrow>`),
  Oa = (0, e.template)(
    `<div class="oq-surface oq-strip-bottom"><div class=oq-smeasure aria-hidden=true><span class=oq-ssep></span><span class=oq-sarrow data-marker=previous>‹ </span><span class=oq-sarrow data-marker=next>`,
  ),
  ka = (0, e.template)(`<div>`),
  Aa = (0, e.template)(`<span class=oq-ssep>`),
  ja = 6e4,
  Ma = 24,
  Na = `⚠`;
function Pa(t) {
  let r = () => t.group.row,
    i = (e) => K(t.settings, e, r()?.percent, r()?.paceLevel),
    a = () =>
      t.settings.layout.bar !== `none` &&
      (t.detail === `full` || t.detail === `bar` || t.detail === `one`),
    o = () => t.detail === `full` || t.detail === `reset` || t.detail === `one`,
    s = () =>
      tt(r(), t.group.error) ??
      t.group.error ??
      (t.group.unchecked ? t.ctx.t(`panel.notChecked`) : (r()?.value ?? ``));
  return (() => {
    var c = Ca(),
      l = c.firstChild;
    return (
      (c.$$click = () => t.onClick()),
      (0, e.insert)(l, () => t.group.title),
      (0, e.insert)(
        c,
        (0, e.createComponent)(n.Show, {
          get when() {
            return (0, e.memo)(() => r()?.percent !== void 0)() ? r() : void 0;
          },
          get fallback() {
            return (() => {
              var n = wa();
              return (
                (0, e.insert)(n, s),
                (0, e.effect)((r) =>
                  (0, e.setStyleProperty)(n, `color`, i(t.group.error ? `error` : `value`)),
                ),
                n
              );
            })();
          },
          children: (r) => [
            (0, e.createComponent)(n.Show, {
              get when() {
                return t.detail === `one`;
              },
              get children() {
                var t = wa();
                return (
                  (0, e.insert)(t, () => r().name),
                  (0, e.effect)((n) => (0, e.setStyleProperty)(t, `color`, i(`label`))),
                  t
                );
              },
            }),
            (0, e.createComponent)(n.Show, {
              get when() {
                return a();
              },
              get children() {
                var n = wa();
                return (
                  (0, e.insert)(
                    n,
                    (0, e.createComponent)(In, {
                      get settings() {
                        return t.settings;
                      },
                      get row() {
                        return r();
                      },
                    }),
                  ),
                  (0, e.effect)(() =>
                    (0, e.className)(n, t.detail === `one` ? `oq-sbarbox oq-wide` : `oq-sbarbox`),
                  ),
                  n
                );
              },
            }),
            (() => {
              var t = wa();
              return (
                (0, e.insert)(t, () => r().value),
                (0, e.effect)((n) => (0, e.setStyleProperty)(t, `color`, i(`percent`))),
                t
              );
            })(),
            (0, e.createComponent)(n.Show, {
              get when() {
                return t.group.error;
              },
              get fallback() {
                return (0, e.createComponent)(n.Show, {
                  get when() {
                    return (0, e.memo)(() => !!o())() && r().reset;
                  },
                  get children() {
                    var t = wa();
                    return (
                      (0, e.insert)(t, () => r().reset),
                      (0, e.effect)(
                        (n) => {
                          var a = qe(r().reset) ? `oq-share` : void 0,
                            o = i(`reset`);
                          return (
                            a !== n.e && (0, e.className)(t, (n.e = a)),
                            o !== n.t && (0, e.setStyleProperty)(t, `color`, (n.t = o)),
                            n
                          );
                        },
                        { e: void 0, t: void 0 },
                      ),
                      t
                    );
                  },
                });
              },
              children: (t) =>
                (() => {
                  var n = wa();
                  return (
                    (0, e.insert)(
                      n,
                      (() => {
                        var n = (0, e.memo)(() => !!o());
                        return () => (n() ? t() : Na);
                      })(),
                    ),
                    (0, e.effect)((t) => (0, e.setStyleProperty)(n, `color`, i(`error`))),
                    n
                  );
                })(),
            }),
            (0, e.createComponent)(n.Show, {
              get when() {
                return r().pace;
              },
              children: (t) =>
                (() => {
                  var n = Ta(),
                    r = n.firstChild.nextSibling;
                  return (
                    r.nextSibling,
                    (0, e.insert)(n, () => t().words, r),
                    (0, e.effect)((t) => (0, e.setStyleProperty)(n, `color`, i(`warning`))),
                    n
                  );
                })(),
            }),
          ],
        }),
        null,
      ),
      (0, e.effect)((t) => (0, e.setStyleProperty)(l, `color`, i(`statusName`))),
      c
    );
  })();
}
function Fa(t) {
  let { ctx: r } = t,
    [i, a] = (0, n.createSignal)(0),
    [o, s] = (0, n.createSignal)(0),
    [c, l] = (0, n.createSignal)(Date.now()),
    [u, d] = (0, n.createSignal)(),
    [f, p] = (0, n.createSignal)({ separator: 0, previous: 0, next: 0 }),
    m = setInterval(() => l(Date.now()), ja);
  (0, n.onCleanup)(() => clearInterval(m));
  let h = () => t.settings(),
    g = () => h().statusLine.detail === `one`,
    _ = (0, n.createMemo)(() => {
      let e = t.snapshot();
      return e
        ? g()
          ? an(e, h(), `statusLine`, c(), { percent: `words` }).slice(0, 1)
          : an(e, h(), `statusLine`, c())
        : [];
    }),
    [v, y] = (0, n.createSignal)(!1);
  document.fonts?.ready.then(() => y(!0));
  let [b, x] = (0, n.createSignal)(),
    [S, C] = (0, n.createSignal)();
  ((0, n.createEffect)(() => {
    let e = b();
    if (!e) return;
    let t = () => a(Math.max(0, Math.floor(e.getBoundingClientRect().width) - Ma));
    if ((t(), typeof ResizeObserver > `u`)) return;
    let r = new ResizeObserver(t);
    (r.observe(e), (0, n.onCleanup)(() => r.disconnect()));
  }),
    (0, n.createEffect)(() => {
      let e = S();
      if ((_(), h(), i(), v(), !e || g())) return;
      let t = (e) => (e ? e.getBoundingClientRect().width : 0),
        n = {};
      for (let r of dn) {
        let i = e.querySelectorAll(`[data-detail="${r}"] > .oq-sitem`);
        n[r] = Array.from(i, (e) => t(e));
      }
      (d(n),
        p({
          separator: t(e.querySelector(`.oq-ssep`)),
          previous: t(e.querySelector(`[data-marker='previous']`)),
          next: t(e.querySelector(`[data-marker='next']`)),
        }));
    }));
  let w = () => {
      let e = u();
      if (g() || !e || e.full.length !== _().length) return;
      let t = h().statusLine.detail;
      return fn({ widths: e, ...f(), room: i(), start: o(), detail: t === `one` ? `auto` : t });
    },
    T = () => {
      let e = w();
      return g() || !e ? _() : _().slice(e.start, e.start + e.count);
    },
    E = () => (g() ? `one` : (w()?.detail ?? `full`)),
    D = () => _().length,
    O = (e) => s(Math.max(0, Math.min(D() - 1, o() + e))),
    k = (e) => K(h(), e),
    A = () => h().layout.separator;
  (0, n.createEffect)(() => {
    let e = h().statusLine.autoScrollSeconds;
    if (!e) return;
    let t = setInterval(() => {
      let e = w();
      e && s(e.hiddenAfter > 0 ? e.start + e.count : 0);
    }, e * 1e3);
    (0, n.onCleanup)(() => clearInterval(t));
  });
  let j = () => h().statusLine.width;
  return (() => {
    var i = Oa(),
      a = i.firstChild,
      o = a.firstChild,
      s = o.nextSibling.nextSibling;
    return (
      i.addEventListener(`wheel`, (e) => {
        (e.deltaY !== 0 || e.deltaX !== 0) && O((e.deltaY || e.deltaX) > 0 ? 1 : -1);
      }),
      (0, e.use)(x, i),
      (0, e.use)(C, a),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.For, {
          each: dn,
          children: (t) =>
            (() => {
              var i = ka();
              return (
                (0, e.setAttribute)(i, `data-detail`, t),
                (0, e.insert)(
                  i,
                  (0, e.createComponent)(n.For, {
                    get each() {
                      return (0, e.memo)(() => !!g())() ? [] : _();
                    },
                    children: (n) =>
                      (0, e.createComponent)(Pa, {
                        ctx: r,
                        group: n,
                        detail: t,
                        get settings() {
                          return h();
                        },
                        onClick: () => void 0,
                      }),
                  }),
                ),
                i
              );
            })(),
        }),
        o,
      ),
      (0, e.insert)(o, A),
      (0, e.insert)(s, () => ` +${D()} ›`),
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.Show, {
          get when() {
            return (w()?.start ?? 0) > 0;
          },
          get children() {
            var t = Ea();
            return (
              (t.$$click = () => O(-1)),
              (0, e.effect)(
                (n) => {
                  var i = k(`arrows`),
                    a = r.t(`strip.previous`);
                  return (
                    i !== n.e && (0, e.setStyleProperty)(t, `color`, (n.e = i)),
                    a !== n.t && (0, e.setAttribute)(t, `aria-label`, (n.t = a)),
                    n
                  );
                },
                { e: void 0, t: void 0 },
              ),
              t
            );
          },
        }),
        null,
      ),
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.For, {
          get each() {
            return T();
          },
          children: (i, a) => [
            (0, e.createComponent)(n.Show, {
              get when() {
                return a() > 0;
              },
              get children() {
                var t = Aa();
                return (
                  (0, e.insert)(t, A),
                  (0, e.effect)((n) => (0, e.setStyleProperty)(t, `color`, k(`separator`))),
                  t
                );
              },
            }),
            (0, e.createComponent)(Pa, {
              ctx: r,
              group: i,
              get detail() {
                return E();
              },
              get settings() {
                return h();
              },
              get onClick() {
                return t.openWindow;
              },
            }),
          ],
        }),
        null,
      ),
      (0, e.insert)(
        i,
        (0, e.createComponent)(n.Show, {
          get when() {
            return (w()?.hiddenAfter ?? 0) > 0;
          },
          get children() {
            var t = Da();
            return (
              (t.$$click = () => O(1)),
              (0, e.insert)(t, () => ` +${w()?.hiddenAfter ?? 0} ›`),
              (0, e.effect)(
                (n) => {
                  var i = k(`arrows`),
                    a = r.t(`strip.next`);
                  return (
                    i !== n.e && (0, e.setStyleProperty)(t, `color`, (n.e = i)),
                    a !== n.t && (0, e.setAttribute)(t, `aria-label`, (n.t = a)),
                    n
                  );
                },
                { e: void 0, t: void 0 },
              ),
              t
            );
          },
        }),
        null,
      ),
      (0, e.effect)(
        (t) => {
          var n = r.appearance.mode(),
            a = j() > 0 ? `${j()}ch` : void 0;
          return (
            n !== t.e && (0, e.setAttribute)(i, `data-mode`, (t.e = n)),
            a !== t.t && (0, e.setStyleProperty)(i, `max-width`, (t.t = a)),
            t
          );
        },
        { e: void 0, t: void 0 },
      ),
      i
    );
  })();
}
(0, e.delegateEvents)([`click`]);
var Ia = `
.oq-window {
  --oq-text: var(--text-strong, #0b0b0b);
  --oq-text-2: var(--text-base, #52514e);
  --oq-muted: var(--text-weak, #8a8984);
  --oq-line: var(--border-weak-base, #e7e6e2);
  --oq-raised: var(--surface-raised-base, #ffffff);
  --oq-hover: var(--surface-base-hover, #f1f1ef);
  --oq-empty: #ebeae6;
  --oq-good: var(--icon-success-base, #0ca30c);
  --oq-warning: var(--icon-warning-base, #d99a0b);
  --oq-low: var(--icon-critical-base, #d03b3b);
  --oq-low-bg: color-mix(in srgb, var(--oq-low) 10%, transparent);
  --oq-s0: #2a78d6;
  --oq-s1: #eb6834;
  --oq-s2: #1baf7a;
  --oq-s3: #e3a008;
  --oq-s4: #9a6bd8;
  --oq-s5: #9b9a95;
  --oq-t0: #8f8e8a;
  --oq-t1: #c4c3be;
  --oq-t2: #5c5b57;
  --oq-t3: #1f1f1d;
  color: var(--oq-text);
  font-size: 13px;
  line-height: 1.45;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.oq-window[data-mode="dark"] {
  --oq-text: var(--text-strong, #ededec);
  --oq-text-2: var(--text-base, #b5b4b0);
  --oq-muted: var(--text-weak, #8a8984);
  --oq-line: var(--border-weak-base, #2f2f2d);
  --oq-raised: var(--surface-raised-base, #1d1d1c);
  --oq-hover: var(--surface-base-hover, #262625);
  --oq-empty: #353533;
  --oq-s0: #4a90e2;
  --oq-s1: #f07b4b;
  --oq-s2: #2cc28c;
  --oq-s3: #f0b429;
  --oq-s4: #a985e0;
  --oq-s5: #8a8984;
  --oq-t0: #8f8e8a;
  --oq-t1: #5c5b57;
  --oq-t2: #c4c3be;
  --oq-t3: #f2f2f0;
}
.oq-c0 { --oq-c: var(--oq-s0); } .oq-c1 { --oq-c: var(--oq-s1); } .oq-c2 { --oq-c: var(--oq-s2); }
.oq-c3 { --oq-c: var(--oq-s3); } .oq-c4 { --oq-c: var(--oq-s4); } .oq-c5 { --oq-c: var(--oq-s5); }
.oq-good { --oq-c: var(--oq-good); } .oq-warning { --oq-c: var(--oq-warning); } .oq-low { --oq-c: var(--oq-low); }
.oq-type-input { --oq-c: var(--oq-t0); } .oq-type-cacheRead { --oq-c: var(--oq-t1); }
.oq-type-cacheWrite { --oq-c: var(--oq-t2); } .oq-type-output { --oq-c: var(--oq-t3); }
.oq-muted { color: var(--oq-muted); }
.oq-small { font-size: 12px; }
.oq-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--oq-c); flex: none; }
.oq-mark { color: var(--oq-c); font-size: 10px; }

.oq-head { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; }
.oq-head .oq-right { margin-left: auto; display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.oq-seg { display: inline-flex; gap: 2px; padding: 2px; border-radius: 8px; background: var(--oq-hover); }
.oq-seg button { border: 0; background: transparent; color: var(--oq-text-2); font: inherit; font-size: 12px;
  padding: 3px 9px; border-radius: 6px; cursor: pointer; white-space: nowrap; }
.oq-seg button:hover { color: var(--oq-text); }
.oq-seg button[aria-pressed="true"] { background: var(--oq-raised); color: var(--oq-text);
  box-shadow: 0 0 0 1px var(--oq-line); }
.oq-seg button:disabled { opacity: .4; cursor: default; }
/* The app's scroll box keeps room for its scrollbar, so a long view does not narrow the header. */
[data-scrollable]:has(> .oq-window) { scrollbar-gutter: stable; }
/* "Between"'s dates in the dialog's title row, before the close button, no taller than the title. */
.oq-title-slot { order: 1; align-self: center; margin: -5px 12px -5px auto; }
[data-slot="dialog-header"]:has(> .oq-title-slot) > [data-slot="dialog-close-button"] { order: 2; }
.oq-window.oq-title-dates { display: block; }
/* A toast's text keeps its line breaks (\`toasts.ts\` marks it). A quota toast's text is hidden from
   sight, not from assistive tech, while our rows (\`.oq-toast-rows\`) stand in for it. */
.toast-v2 [data-description][data-oq-lines] { white-space: pre-line; }
.toast-v2 [data-description][data-oq-rows] { position: absolute; width: 1px; height: 1px; margin: -1px;
  padding: 0; border: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
/* The app measures a toast before our rows are drawn, and an expanded stack fixes each toast at that
   height; a toast with rows takes its own. The app's toast is at most min(420px, 100dvh - 96px), and
   its title and padding take about 52px of that, so more rows than fit scroll. */
.toast-v2[data-expanded="true"]:has([data-oq-rows]) { height: auto !important; }
.oq-between { display: flex; align-items: center; justify-content: flex-end; gap: 6px; font-size: 12px; color: var(--oq-text-2); }
.oq-between input { font: inherit; color: var(--oq-text); background: var(--oq-raised);
  border: 1px solid var(--oq-line); border-radius: 6px; padding: 2px 6px; color-scheme: light dark; }
.oq-note { font-size: 12px; color: var(--oq-text-2); }

.oq-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(380px, 1fr)); gap: 12px; }
.oq-card { background: var(--oq-raised); border: 1px solid var(--oq-line); border-radius: 12px; padding: 12px 14px 8px; }
.oq-card.oq-current { box-shadow: 0 0 0 2px color-mix(in srgb, var(--oq-s0) 35%, transparent); }
.oq-card-head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; margin-bottom: 6px; }
.oq-card-head .oq-name { font-weight: 600; font-size: 14px; }
.oq-card-head .oq-age { font-size: 11.5px; color: var(--oq-muted); white-space: nowrap; }
.oq-chip { display: inline-flex; font-size: 11px; padding: 1px 7px; border-radius: 99px;
  background: var(--oq-hover); color: var(--oq-text-2); white-space: nowrap; }
.oq-chip.oq-current-chip { margin-left: auto; color: var(--oq-s0); background: color-mix(in srgb, var(--oq-s0) 12%, transparent); }
.oq-error { font-size: 12px; color: var(--oq-low); background: var(--oq-low-bg); border-radius: 8px; padding: 6px 10px; margin: 4px 0 6px; }
.oq-row { display: grid; grid-template-columns: minmax(80px, 140px) 1fr auto; gap: 4px 12px; align-items: center; padding: 7px 0; }
.oq-row + .oq-row { border-top: 1px dashed var(--oq-line); }
.oq-row .oq-label { font-size: 12.5px; color: var(--oq-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.oq-row .oq-value { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.oq-row .oq-sub { grid-column: 2 / 4; display: flex; gap: 10px; font-size: 11.5px; color: var(--oq-muted); }
.oq-row .oq-pace { margin-left: auto; }
.oq-row .oq-pace.oq-fast { color: var(--oq-low); }
.oq-row.oq-plain .oq-value { grid-column: 2 / 4; text-align: left; }
.oq-bar { position: relative; height: 8px; border-radius: 4px; background: var(--oq-empty); }
.oq-bar .oq-fill { position: absolute; inset: 0 auto 0 0; border-radius: 4px; background: var(--oq-c); }
.oq-bar .oq-even { position: absolute; top: -3px; bottom: -3px; width: 2px; margin-left: -1px; border-radius: 1px;
  background: var(--oq-text); box-shadow: 0 0 0 1.5px var(--oq-raised); }
.oq-strip { display: flex; flex-wrap: wrap; gap: 6px 20px; align-items: center; background: var(--oq-raised);
  border: 1px solid var(--oq-line); border-radius: 12px; padding: 8px 14px; font-size: 12.5px; }
.oq-strip b { font-weight: 500; font-variant-numeric: tabular-nums; }
.oq-legend { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: 12px; color: var(--oq-text-2); }
.oq-legend i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 5px; background: var(--oq-c); }
.oq-legend .oq-even-key { width: 2px; background: var(--oq-text); }
.oq-legend b { font-weight: 500; color: var(--oq-text); }

.oq-top { display: grid; grid-template-columns: minmax(220px, 280px) 1fr; gap: 32px; }
.oq-total { font-size: 32px; font-weight: 600; letter-spacing: -.5px; font-variant-numeric: tabular-nums; }
.oq-providers { margin-top: 18px; display: grid; gap: 14px; }
.oq-provider .oq-l1 { display: flex; align-items: baseline; gap: 6px; }
.oq-provider .oq-l1 .oq-amount { margin-left: auto; font-variant-numeric: tabular-nums; }
.oq-provider .oq-l2 { color: var(--oq-text-2); font-size: 12px; margin-left: 14px; }
.oq-section { font-size: 14px; font-weight: 500; margin: 8px 0 0; display: flex; align-items: center; gap: 10px; }
.oq-section .oq-seg { margin-left: auto; }
.oq-totals { display: grid; grid-template-columns: repeat(auto-fit, minmax(110px, 1fr)); gap: 8px; }
.oq-totals .oq-k { color: var(--oq-text-2); font-size: 12px; }
.oq-totals .oq-v { font-size: 17px; margin-top: 2px; font-variant-numeric: tabular-nums; }
.oq-types { display: flex; gap: 2px; height: 6px; max-width: 470px; }
.oq-types span { height: 6px; border-radius: 2px; background: var(--oq-c); }
.oq-table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; }
.oq-table th { text-align: right; color: var(--oq-text-2); font-weight: 400; font-size: 12px; padding: 6px 0 8px;
  border-bottom: 1px solid var(--oq-line); }
.oq-table td { text-align: right; padding: 9px 0 10px; border-bottom: 1px solid var(--oq-line); }
.oq-table th + th, .oq-table td + td { padding-left: 18px; }
.oq-table th:nth-child(-n+2), .oq-table td:nth-child(-n+2) { text-align: left; }
.oq-table td:first-child { color: var(--oq-muted); font-size: 12px; width: 28px; }
.oq-table td.oq-warning { color: var(--oq-c); }
.oq-table tr.oq-click { cursor: pointer; }
.oq-table tr.oq-click:hover td { background: var(--oq-hover); }
.oq-rowbar { height: 2px; border-radius: 2px; margin-top: 5px; background: var(--oq-c, var(--oq-text-2)); }
.oq-chart { position: relative; }
.oq-chart-side { display: flex; flex-direction: column; min-width: 0; }
.oq-chart-fill { position: relative; flex: 1 1 auto; min-height: 220px; max-height: 480px; margin-top: 8px; }
.oq-chart-fill > .oq-chart { position: absolute; inset: 0; }
.oq-chart svg { display: block; width: 100%; height: auto; overflow: visible; }
.oq-chart .oq-axis { font-size: 10px; fill: var(--oq-muted); }
.oq-chart .oq-gridline { stroke: var(--oq-line); }
.oq-chart .oq-area { fill: var(--oq-c); fill-opacity: .14; }
.oq-chart .oq-edge { fill: none; stroke: var(--oq-c); stroke-width: 2; stroke-linejoin: round; }
.oq-chart .oq-cross { stroke: var(--oq-text-2); stroke-dasharray: 3 3; }
.oq-tip { position: absolute; top: 8px; pointer-events: none; min-width: 170px; z-index: 2; background: var(--oq-raised);
  border: 1px solid var(--oq-line); border-radius: 8px; padding: 8px 10px; font-size: 12px;
  box-shadow: 0 6px 18px rgba(0, 0, 0, .14); }
.oq-tip .oq-tip-row { display: flex; gap: 8px; align-items: center; }
.oq-tip .oq-tip-row b { margin-left: auto; font-weight: 500; font-variant-numeric: tabular-nums; }
.oq-tip .oq-tip-total { border-top: 1px solid var(--oq-line); margin-top: 4px; padding-top: 4px; }
.oq-kv { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
.oq-kv .oq-k { font-size: 12px; color: var(--oq-text-2); }
.oq-kv .oq-v { font-size: 16px; margin-top: 2px; font-variant-numeric: tabular-nums; }
.oq-pair { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }

.oq-surface {
  --oq-n-text: var(--text-strong, #0b0b0b);
  --oq-n-muted: var(--text-weak, #8a8984);
  --oq-n-accent: var(--text-interactive-base, #2a78d6);
  --oq-n-green: var(--icon-success-base, #0ca30c);
  --oq-n-yellow: var(--icon-warning-base, #d99a0b);
  --oq-n-red: var(--icon-critical-base, #d03b3b);
  --oq-n-blue: var(--icon-info-base, #2a78d6);
  color: var(--oq-n-text);
  font-size: 12px;
  line-height: 1.45;
}
.oq-surface[data-mode="dark"] {
  --oq-n-text: var(--text-strong, #ededec);
  --oq-n-muted: var(--text-weak, #8a8984);
  --oq-n-accent: var(--text-interactive-base, #4a90e2);
  --oq-n-blue: var(--icon-info-base, #4a90e2);
}
.oq-surface button { border: 0; background: transparent; font: inherit; color: inherit; padding: 0; cursor: pointer; }
.oq-panel { padding: 10px 12px; overflow: auto; height: 100%; box-sizing: border-box; }
.oq-panel .oq-muted { color: var(--oq-n-muted); }
.oq-panel-title { font-weight: 600; margin-bottom: 8px; }
/* The rows of every provider share the columns of one grid: label (as wide as the widest, at most
   40% of the room), bar, percent and reset time. Groups and rows are subgrids of it. */
.oq-prows { display: grid; grid-template-columns: fit-content(40%) minmax(30px, 1fr) max-content max-content;
  column-gap: 6px; align-items: center; font-variant-numeric: tabular-nums; }
.oq-pgroup, .oq-prow { grid-column: 1 / -1; display: grid; grid-template-columns: subgrid; align-items: center; }
.oq-pname { grid-column: 1 / -1; display: flex; gap: 6px; align-items: baseline; flex-wrap: wrap; margin-bottom: 2px; }
.oq-prow { white-space: nowrap; margin: 2px 0; }
.oq-prow > span { min-width: 0; }
.oq-prow > span:first-child { overflow: hidden; text-overflow: ellipsis; }
.oq-prow.oq-plain > span + span, .oq-prow .oq-pwide { grid-column: 2 / -1; overflow: hidden; text-overflow: ellipsis; }
.oq-pnum { text-align: right; font-variant-numeric: tabular-nums; }
/* In the "percent" reset style the reset starts after the percent: its time share ("/91% 4d") right
   after it, a time without one a gap after it. */
.oq-share { margin-left: -6px; text-align: left; }
.oq-pafter { text-align: left; }
.oq-pbar { position: relative; height: 6px; border-radius: 3px; }
.oq-pfill { position: absolute; inset: 0 auto 0 0; border-radius: 3px; }
.oq-peven { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; border-radius: 1px; }
.oq-ppace { grid-column: 2 / -1; font-size: 11.5px; }
.oq-toast-rows { min-width: 0; max-height: min(366px, 100dvh - 150px); overflow-y: auto; }
.oq-strip-bottom { position: relative; display: flex; align-items: center; justify-content: flex-end;
  flex: 0 0 auto; align-self: stretch; box-sizing: border-box; width: 100%; min-width: 0; height: 26px;
  overflow: hidden; white-space: nowrap; padding: 0 12px; margin-left: auto;
  font-size: 12px; font-variant-numeric: tabular-nums; }
.oq-sitem { display: inline-flex; align-items: center; gap: 6px; min-width: 0; padding: 0; border: 0;
  background: none; color: inherit; font: inherit; cursor: pointer; }
.oq-sitem .oq-sname { overflow: hidden; text-overflow: ellipsis; }
.oq-sitem:hover .oq-sname { text-decoration: underline; }
.oq-sbarbox { display: block; flex: none; width: 40px; }
.oq-sbarbox.oq-wide { width: 80px; }
.oq-sbarbox .oq-pbar { display: block; width: 100%; }
.oq-ssep { flex: none; white-space: pre; }
.oq-sarrow { flex: none; padding: 0; border: 0; background: none; font: inherit; white-space: pre; cursor: pointer; }
.oq-smeasure { position: absolute; top: 0; left: 0; visibility: hidden; pointer-events: none; }
.oq-smeasure > div { display: flex; width: max-content; }
/* The Settings page uses OpenCode's own Settings markup (page header, sections, list cards, rows),
   so the app's styles give it its look. These :where() rules weigh nothing, so the app's win; they
   keep the page laid out if the app renames its classes. The one on Tailwind's
   .text-v2-text-text-muted beats the app's (Tailwind's sits in a cascade layer) with the same color. */
:where(.oq-settings) :where(.settings-tab-header) { position: sticky; top: 0; z-index: 10;
  background: var(--v2-background-bg-base, var(--background-base, var(--oq-raised))); padding: 24px 0 16px; }
:where(.oq-settings) :where(.settings-tab-header--stacked) { display: flex; flex-direction: column; gap: 24px; }
:where(.oq-settings) :where(.settings-tab-header-row) { display: flex; justify-content: space-between; align-items: center; gap: 16px; }
:where(.oq-settings) :where(.settings-tab-title) { font-size: 15px; font-weight: 640; line-height: 20px;
  color: var(--v2-text-text-base, var(--oq-text)); }
:where(.oq-settings) :where(.text-v2-text-text-muted) { color: var(--v2-text-text-muted, var(--oq-muted)); }
:where(.oq-settings) :where(.settings-tab-body) { display: flex; flex-direction: column; gap: 32px; padding: 24px 0 80px; }
:where(.oq-settings) :where(.settings-section) { display: flex; flex-direction: column; gap: 16px; }
:where(.oq-settings) :where(.settings-section-title) { font-size: 13px; font-weight: 530; line-height: 16px;
  color: var(--v2-text-text-base, var(--oq-text)); padding: 0; }
:where(.oq-settings) :where([data-component="settings-list"]) { background-color: var(--v2-background-bg-layer-01, var(--oq-raised));
  box-shadow: inset 0 0 0 .5px var(--v2-border-border-muted, var(--oq-line)); border-radius: 8px; padding-inline: 20px; }
:where(.oq-settings) :where([data-component="settings-row"]) { display: flex; flex-wrap: wrap; align-items: center; gap: 16px;
  padding-block: 20px; border-bottom: .5px solid var(--v2-border-border-base, var(--oq-line)); }
:where(.oq-settings) :where([data-component="settings-row"]:last-child) { border-bottom: none; }
:where(.oq-settings) :where([data-slot="settings-row-copy"]) { display: flex; flex-direction: column; flex: 1; gap: 8px; min-width: 0; }
:where(.oq-settings) :where([data-slot="settings-row-title"]) { font-size: 13px; font-weight: 530; line-height: 16px;
  color: var(--v2-text-text-base, var(--oq-text)); }
:where(.oq-settings) :where([data-slot="settings-row-description"]) { color: var(--v2-text-text-muted, var(--oq-text-2));
  margin-block: -3.5px; font-size: 13px; font-weight: 440; line-height: 20px; }
:where(.oq-settings) :where([data-slot="settings-row-control"]) { display: flex; justify-content: flex-end; flex-shrink: 0; }
.oq-settings { gap: 0; }
.oq-settings h2, .oq-settings h3, .oq-settings h4 { margin: 0; }
.oq-settings [data-action] { scroll-margin-top: calc(var(--oq-head-h, 0px) + 24px); }
.oq-settings .oq-bad { color: var(--oq-low); }
.oq-settings .oq-mono, .oq-settings .oq-key, .oq-settings .oq-status { font-family: var(--font-family-mono, ui-monospace, SFMono-Regular, Menlo, monospace); }
.oq-shead-copy { flex: 1; min-width: 0; }
.oq-shead-actions { display: flex; align-items: center; justify-content: flex-end; flex-wrap: wrap; gap: 8px; }
.oq-snav { display: flex; flex-wrap: wrap; gap: 2px; margin-left: -8px; }
.oq-sgroup-head { display: flex; flex-direction: column; gap: 4px; }
.oq-sgroup-title { display: flex; align-items: center; gap: 8px; min-height: 24px; }
.oq-sgroup-title .oq-right { margin-left: auto; }
.oq-sgroup-desc { margin: 0; font-size: 12px; line-height: 16px; color: var(--v2-text-text-muted, var(--oq-text-2)); }
.oq-sgroup-part { display: flex; flex-direction: column; gap: 8px; }
.oq-sgroup-part > [data-component="settings-list"]:empty { display: none; }
.oq-subhead { margin: 0; font-size: 12px; font-weight: 530; line-height: 16px; color: var(--v2-text-text-muted, var(--oq-muted)); }
.oq-subhead-action { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.oq-srow [data-slot="settings-row-title"] { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.oq-srow.oq-changed [data-slot="settings-row-title"]::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: var(--oq-s0); }
.oq-srow.oq-nested { padding-left: 20px; }
.oq-srow .oq-d, .oq-srow .oq-key { display: block; }
.oq-key { font-size: 11px; line-height: 16px; color: var(--v2-text-text-muted, var(--oq-muted)); }
.oq-srow .oq-d + .oq-key { margin-top: 2px; }
.oq-ctl-line { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.oq-chip.oq-tui { color: var(--oq-warning); background: color-mix(in srgb, var(--oq-warning) 14%, transparent); }
.oq-select, .oq-input { box-sizing: border-box; height: 28px; font: inherit; font-size: 13px; color: var(--v2-text-text-base, var(--oq-text));
  background: var(--v2-background-bg-base, var(--oq-raised)); border: 0; border-radius: 6px; padding: 0 8px;
  box-shadow: var(--v2-elevation-button-neutral, 0 0 0 1px var(--oq-line)); color-scheme: light dark; }
.oq-select { min-width: 140px; max-width: 280px; cursor: pointer; }
.oq-input.oq-number { width: 96px; }
.oq-input[aria-invalid="true"] { box-shadow: 0 0 0 1px var(--oq-low); }
.oq-color { width: 34px; height: 28px; padding: 0; border: 0; border-radius: 6px; background: none; cursor: pointer;
  box-shadow: var(--v2-elevation-button-neutral, 0 0 0 1px var(--oq-line)); }
.oq-tree-box summary { cursor: pointer; font-size: 13px; color: var(--v2-text-text-muted, var(--oq-text-2)); padding: 4px 0; }
.oq-tree-box > [data-component="settings-list"] { margin-top: 8px; }
.oq-tr { display: grid; grid-template-columns: 26px 1fr 180px 54px; align-items: center; gap: 8px; padding: 8px 0;
  border-bottom: .5px solid var(--v2-border-border-base, var(--oq-line)); font-size: 13px; }
.oq-tr:last-child { border-bottom: 0; }
.oq-tr input[type="checkbox"] { cursor: pointer; }
.oq-tr .oq-select, .oq-tr .oq-input { min-width: 0; width: 100%; max-width: none; height: 24px; padding: 0 6px; font-size: 12px; }
.oq-tr.oq-tr-row { padding-left: 26px; color: var(--v2-text-text-muted, var(--oq-text-2)); }
.oq-tr.oq-tr-muted .oq-tr-name { opacity: .45; }
.oq-tr.oq-tr-hidden .oq-tr-name { text-decoration: line-through; }
.oq-mv { display: flex; gap: 2px; }
.oq-mv button { border: 0; background: transparent; font: inherit; cursor: pointer; color: var(--oq-muted); padding: 0 4px; }
.oq-mv button:hover { color: var(--oq-text); }
.oq-notice { margin: 0; padding: 16px 0; font-size: 13px; line-height: 20px; border-bottom: .5px solid var(--v2-border-border-base, var(--oq-line)); }
.oq-notice:last-child { border-bottom: 0; }
.oq-notice a { color: var(--v2-text-text-accent, var(--oq-s0)); }
.oq-status { margin: 0; padding: 16px 20px; font-size: 11.5px; line-height: 1.5; white-space: pre-wrap; overflow-x: auto;
  background: var(--v2-background-bg-layer-01, var(--oq-raised)); box-shadow: inset 0 0 0 .5px var(--v2-border-border-muted, var(--oq-line));
  border-radius: 8px; }
.oq-path { word-break: break-all; }
.oq-actions { display: flex; flex-wrap: wrap; gap: 8px; }
`;
function La(e, t) {
  return gt({ ...e?.settings?.values, ...t });
}
var Ra = 1e3,
  za = 3e3,
  Ba = 1,
  Va = 3;
function Ha(e) {
  return Math.min(60, e - 6) - 6 - Va;
}
function Ua(e, t, n) {
  return t === `compaction`
    ? e.toast.afterCompaction
    : t === `question`
      ? e.toast.afterQuestion
      : e.toast.afterReply === `always` || (e.toast.afterReply === `low` && n);
}
function Wa(e, t) {
  if (!e.toast.show) return !1;
  let n = e.toast.resetNotice;
  return n === `all` || (n === `weekly` && t.window === `week`);
}
function Ga(e, t, n, r) {
  let i = t.providers.find((t) => t.providerId === e.providerId),
    a = i?.rows.find((t) => t.id === e.rowId && t.account === e.account);
  if (!i || !a) return;
  let o = _t({ ...a, percentRemaining: e.percentRemaining }, n.toast.names),
    s = { words: n.words, nowMs: r, names: `label`, percent: `words` },
    c = V(o, { rows: [o] }, s),
    l = e.account ? `${i.label} (${e.account})` : i.label;
  return `${B[e.window].label} quota reset: ${l} ${c.name} is available again (${c.value}).`;
}
function Ka(e) {
  let t = e.now ?? Date.now,
    n = t(),
    r = new Set(),
    i = new Set(),
    a = 0,
    o = [],
    s;
  function c() {
    if (a > 0 || o.length === 0) return;
    let n = o.flatMap(({ notice: n, snapshot: r }) => {
      let i = e.display(r);
      if (!Wa(i, n)) return [];
      let a = Ga(n, r, i, t());
      return a ? [a] : [];
    });
    ((o = []),
      n.length !== 0 &&
        e.show({
          variant: `success`,
          title: `Quota available`,
          message: n.join(`
`),
          duration: e.display().toast.seconds * 1e3,
        }));
  }
  function l(t, n, r) {
    let i = qt(n),
      a = i.map(Tt).join(`
`);
    a && e.show({ variant: t, message: a, duration: r * 1e3 }, i, n);
  }
  function u(n, r) {
    return Xt(n, r, { nowMs: t(), width: Ha(e.terminalWidth()) });
  }
  function d(t) {
    if (s === t) {
      if ((t.next?.onScreen() && ((t.shown = t.next), (t.next = void 0)), t.next === void 0)) {
        if (!t.shown?.onScreen()) return;
        t.next = e.show({ ...t.toast, duration: za }, t.lines);
      }
      t.timer = setTimeout(() => d(t), Ra);
    }
  }
  function f() {
    let t = s;
    ((s = void 0),
      t &&
        (clearTimeout(t.timer),
        (t.shown?.onScreen() || t.next?.onScreen()) &&
          e.show({ ...t.toast, duration: Ba }, t.lines)));
  }
  async function p(t, n) {
    let r = await e.quota.refresh(`turn`, n),
      a = e.display(r);
    if (!r || !a.toast.show) return;
    let o = u(r, a),
      s = r.providers.length > 0 && r.providers.every((e) => e.error),
      c = e.allFailKey?.(n) ?? ``;
    if (
      (s || i.delete(c),
      Ua(
        a,
        t,
        o.groups.some((e) =>
          e.rows.some(
            ({ row: e }) =>
              e.percentRemaining !== void 0 && Se(e.percentRemaining, a.colors) !== `good`,
          ),
        ),
      ))
    )
      l(`info`, o, a.toast.seconds);
    else if (s && a.toast.whenAllFail && !i.has(c)) {
      i.add(c);
      let e = o.groups.filter((e) => e.error);
      l(`error`, { ...o, groups: e, sessionTokens: void 0 }, a.toast.seconds);
    }
  }
  return {
    async afterTurn(t, n) {
      if (!e.isChildSession(n)) {
        a += 1;
        try {
          await p(t, n);
        } finally {
          (--a, c());
        }
      }
    },
    showResetNotices(t) {
      let i = e.display(t);
      for (let e of t.resetNotices)
        r.has(e.id) ||
          (r.add(e.id), !(!Wa(i, e) || e.atMs < n) && o.push({ notice: e, snapshot: t }));
      c();
    },
    preview(t) {
      let n = e.quota.snapshot(t),
        r = e.display(n),
        i = n && r.toast.show ? qt(u(n, r)) : [],
        a = i.map(Tt).join(`
`);
      if (!a) {
        f();
        return;
      }
      let o = s;
      clearTimeout(o?.timer);
      let c = { variant: `info`, message: a, duration: r.toast.seconds * 1e3 },
        l = { toast: c, lines: i, shown: void 0, next: void 0, timer: void 0 };
      (o?.shown?.onScreen() && o.next !== void 0 && !o.next.onScreen()
        ? ((l.shown = o.shown), (l.next = o.next))
        : (l.next = e.show(c, i)),
        (s = l),
        queueMicrotask(() => d(l)));
    },
    closePreview: f,
    cancel() {
      for (let { notice: e } of o) r.delete(e.id);
      o = [];
    },
  };
}
function qa(e) {
  let t = e.data?.sessionID;
  return typeof t == `string` && t ? t : void 0;
}
function Ja(e) {
  let t = e.data?.id;
  return typeof t == `string` ? t : void 0;
}
function Ya(e, t) {
  let n = new Set(),
    r = (e, n) => {
      let r = qa(e);
      r && t.afterTurn(n, r, e);
    },
    i = [
      e(`session.execution.succeeded`, (e) => r(e, `reply`)),
      e(`session.compaction.ended`, (e) => r(e, `compaction`)),
      e(`session.step.ended`, (e) => {
        let n = qa(e);
        n && t.stepEnded(n, e);
      }),
      e(`session.tool.input.started`, (e) => {
        let t = Ja(e);
        e.data?.name === `question` && t && n.add(t);
      }),
      e(`session.tool.success`, (e) => {
        let t = Ja(e);
        t && n.delete(t) && r(e, `question`);
      }),
      e(`session.tool.failed`, (e) => {
        let t = Ja(e);
        t && n.delete(t);
      }),
    ];
  return () => {
    for (let e of i) e();
    n.clear();
  };
}
var Xa = (0, e.template)(`<div class="oq-surface oq-toast-rows"aria-hidden=true>`),
  Za = (0, e.template)(`<div class=oq-psession style=margin-top:6px><b></b> <span>`),
  Qa = 6;
function $a(t, r, i) {
  return (0, n.createRoot)((a) => {
    let o = (e) => e.error ?? (e.unchecked ? t.t(`panel.notChecked`) : void 0);
    return {
      element: (() => {
        var a = Xa();
        return (
          (0, e.insert)(
            a,
            (0, e.createComponent)(Rn, {
              get groups() {
                return r.groups;
              },
              settings: i,
              state: o,
              gap: Qa,
            }),
            null,
          ),
          (0, e.insert)(
            a,
            (0, e.createComponent)(n.Show, {
              get when() {
                return r.session;
              },
              children: (n) =>
                (() => {
                  var r = Za(),
                    a = r.firstChild,
                    o = a.nextSibling.nextSibling;
                  return (
                    (0, e.insert)(a, () => t.t(`panel.session`)),
                    (0, e.insert)(o, n),
                    (0, e.effect)(
                      (t) => {
                        var n = K(i, `label`),
                          r = K(i, `value`);
                        return (
                          n !== t.e && (0, e.setStyleProperty)(a, `color`, (t.e = n)),
                          r !== t.t && (0, e.setStyleProperty)(o, `color`, (t.t = r)),
                          t
                        );
                      },
                      { e: void 0, t: void 0 },
                    ),
                    r
                  );
                })(),
            }),
            null,
          ),
          (0, e.effect)(() => (0, e.setAttribute)(a, `data-mode`, t.appearance.mode())),
          a
        );
      })(),
      dispose: a,
    };
  });
}
var eo = 200,
  to = 60,
  no = 2e3,
  ro = `data-oq-lines`,
  io = `data-oq-rows`,
  ao = { info: `default`, success: `success`, warning: `default`, error: `error` };
function oo(e, t, r = La, i = (t, n) => $a(e, t, n)) {
  let a = Date.now(),
    o = new Map(),
    s = new Set(),
    c,
    l = new WeakMap(),
    u = (e) => {
      let n = l.get(e);
      return (n && t.snapshot(n.directory)) || e;
    },
    d = !1,
    f = new Set(),
    p = 0,
    m = (e, n) => {
      let r = t.watch(e, n),
        i = () => {
          f.delete(i) && r();
        };
      return (f.add(i), i);
    },
    h = () => {
      p += 1;
      for (let e of f) e();
    },
    g = new Set(),
    _,
    v = (e) => {
      (g.delete(e), e.rows.dispose(), e.rows.element.remove(), e.description.removeAttribute(io));
    },
    y = () => {
      for (let e of g) (e.description.isConnected && e.rows.element.isConnected) || v(e);
      g.size > 0 || (_?.disconnect(), (_ = void 0));
    },
    b = () => {
      for (let e of g) v(e);
      y();
    },
    x = (e, t) => {
      if (!e || typeof document > `u`) return;
      let n = e.length > no ? `${e.slice(0, no)}…` : e,
        r = 0,
        i = () => {
          if (!d) {
            for (let e of document.querySelectorAll(`.toast-v2 [data-description]`))
              if (e.textContent === n && !e.hasAttribute(io)) return t(e);
            ((r += 1), r < to && requestAnimationFrame(i));
          }
        };
      requestAnimationFrame(i);
    },
    S = (e, t, n) => {
      let r;
      try {
        r = i(t, n);
      } catch (e) {
        O(e);
        return;
      }
      (e.after(r.element),
        e.setAttribute(io, ``),
        g.add({ description: e, rows: r }),
        !_ &&
          ((_ = new MutationObserver(y)),
          _.observe(document.body, { childList: !0, subtree: !0 })));
    },
    C = () => {
      let t = e.servers;
      if (t)
        return t
          .list()
          .map((e) => t.get(e))
          .find((e) => e?.builtin);
    },
    w = () => C()?.data,
    T = (t) => (e.sessions?.list() ?? []).some((e) => e.id === t && e.server.builtin),
    E = (e) => {
      try {
        return !!w()?.session.get(e)?.parentID;
      } catch {
        return !1;
      }
    },
    D = Ka({
      show(t, n, r) {
        if (d || !e.toast) return;
        let i = r
          ? Jt(r).join(`
`)
          : t.message;
        if (
          (e.toast.show({
            title: e.t(t.variant === `success` ? `toast.resetTitle` : `toast.title`),
            description: i,
            variant: ao[t.variant],
            duration: t.duration,
          }),
          r)
        ) {
          let e = rn(r),
            t = { colors: r.colors, layout: r.layout, words: r.words };
          x(i, (n) => {
            (n.setAttribute(ro, ``), S(n, e, t));
          });
        } else
          i.includes(`
`) && x(i, (e) => e.setAttribute(ro, ``));
      },
      display: (e) => r(e ? u(e) : c),
      terminalWidth: () => eo,
      quota: {
        snapshot: (e) => t.snapshot(e && o.get(e), e),
        async refresh(e, n) {
          let r = n ? o.get(n) : void 0,
            i = p,
            a = m(r, n);
          try {
            return (await t.refresh(r, n, e), i !== p || t.failure(r) ? void 0 : t.snapshot(r, n));
          } finally {
            a();
          }
        },
      },
      isChildSession: E,
      allFailKey: (e) => o.get(e) ?? ``,
    });
  function k(t) {
    let n = r(t);
    for (let r of t.resetNotices) {
      if (
        s.has(r.id) ||
        (s.add(r.id), r.atMs < a || !Wa(n, r)) ||
        (typeof document < `u` && document.hasFocus())
      )
        continue;
      let i = Ga(r, t, n, Date.now());
      i &&
        e.attention &&
        e.attention.notify({
          title: e.t(`toast.resetTitle`),
          message: i,
          id: `opencode-quota.reset.${r.id}`,
        });
    }
  }
  return (
    (0, n.createEffect)(() => {
      let e = w();
      if (!e || typeof e.on != `function`) return;
      let r = (e, t) => {
          o.set(e, t.location?.directory);
        },
        i;
      try {
        i = Ya((t, n) => e.on(t, n), {
          afterTurn(e, t, n) {
            T(t) && (r(t, n), D.afterTurn(e, t).catch(O));
          },
          stepEnded(e, n) {
            if (!T(e) || E(e)) return;
            r(e, n);
            let i = o.get(e),
              a = m(i, e);
            t.refresh(i, e, `turn`).finally(a);
          },
        });
      } catch (e) {
        O(e);
        return;
      }
      (0, n.onCleanup)(() => {
        (i(), h(), D.cancel());
      });
    }),
    (0, n.onCleanup)(() => {
      ((d = !0), h(), D.cancel(), b());
    }),
    {
      receive(e, t) {
        d || ((c = e), l.set(e, { directory: t }), k(e), D.showResetNotices(e));
      },
    }
  );
}
var so = [
  {
    id: `anthropic`,
    label: `Anthropic`,
    runtimeIds: [`anthropic`, `claude-code`, `claude-agent`],
    synonyms: [`claude`, `claude-code`],
    groupBrands: [`Claude`],
    rowKeys: [`five_hour`, `weekly`, `weekly_fable`, `extra_usage`],
  },
  {
    id: `copilot`,
    label: `Copilot`,
    runtimeIds: [`copilot`, `github-copilot`, `copilot-chat`, `github-copilot-chat`],
    synonyms: [`github-copilot`, `copilot-chat`, `github-copilot-chat`],
    rowKeys: [`allowance`, `additional_budget`],
  },
  {
    id: `openai`,
    label: `OpenAI`,
    runtimeIds: [`openai`, `chatgpt`, `codex`],
    synonyms: [],
    rowKeys: [`five_hour`, `weekly`, `monthly`, `code_review`, `codex_credits`, `status`],
  },
  {
    id: `anthropic-api`,
    label: `Claude API`,
    runtimeIds: [`anthropic`, `claude-code`, `claude-agent`],
    synonyms: [],
    rowKeys: [`balance`],
  },
  {
    id: `openrouter`,
    label: `OpenRouter`,
    runtimeIds: [`openrouter`],
    synonyms: [],
    rowKeys: [`key`],
  },
  {
    id: `cursor`,
    label: `Cursor`,
    runtimeIds: [`cursor`, `cursor-acp`],
    synonyms: [`cursor-acp`, `open-cursor`, `@rama_nigg/open-cursor`],
    liveLocalUsage: !0,
    rowKeys: [`api`, `auto_composer`],
  },
  {
    id: `commandcode`,
    label: `Command Code`,
    runtimeIds: [`commandcode`],
    synonyms: [],
    rowKeys: [`five_hour`, `weekly`],
    apiKey: { envVars: [`CMD_API_KEY`], providerKeys: [`commandcode`] },
  },
  {
    id: `alibaba-coding-plan`,
    label: `Alibaba Coding Plan`,
    runtimeIds: [`alibaba-coding-plan`, `alibaba-coding-plan-cn`, `alibaba`, `alibaba-cn`],
    synonyms: [`alibaba`, `alibaba-coding-plan-cn`],
    rowKeys: [`five_hour`, `weekly`, `monthly`],
  },
  {
    id: `alibaba-token-plan`,
    label: `Alibaba Token Plan`,
    runtimeIds: [`alibaba-token-plan`, `alibaba-token-plan-cn`],
    synonyms: [`alibaba-token-plan-cn`],
    rowKeys: [`personal.monthly`, `personal.weekly`, `personal.five_hour`, `personal.*`, `team.*`],
  },
  {
    id: `google-gemini-cli`,
    label: `Gemini CLI`,
    runtimeIds: [`google-gemini-cli`, `gemini-cli`, `gemini`, `opencode-gemini-auth`, `google`],
    synonyms: [`gemini-cli`, `google-gemini`, `opencode-gemini-auth`, `gemini`],
    rowKeys: [`pro`, `flash`, `flash_lite`, `model.*`],
  },
  {
    id: `google-agy`,
    label: `Google AGY`,
    runtimeIds: [`google-agy`, `opencode-agy-auth`, `google-agy-auth`],
    synonyms: [`opencode-agy-auth`, `google-agy-auth`],
    groupBrands: [`Google AGY`, `AGY`],
    rowKeys: [
      `gemini.weekly`,
      `gemini.five_hour`,
      `claude_gpt.weekly`,
      `claude_gpt.five_hour`,
      `*.weekly`,
      `*.five_hour`,
    ],
  },
  {
    id: `zai`,
    label: `Z.ai`,
    runtimeIds: [`zai`, `glm`, `zai-coding-plan`],
    synonyms: [],
    rowKeys: [`five_hour`, `weekly`, `mcp`],
    apiKey: {
      envVars: [`ZAI_API_KEY`, `ZAI_CODING_PLAN_API_KEY`],
      providerKeys: [`zai`, `zai-coding-plan`, `glm`],
      authKeys: [`zai-coding-plan`],
    },
  },
  {
    id: `zhipu`,
    label: `Zhipu`,
    runtimeIds: [`zhipu`, `glm-coding-plan`, `zhipu-coding-plan`, `zhipuai-coding-plan`],
    synonyms: [`glm-coding-plan`, `zhipu-coding-plan`, `zhipuai-coding-plan`],
    rowKeys: [`five_hour`, `weekly`, `mcp`],
    apiKey: {
      envVars: [`ZHIPU_API_KEY`, `ZHIPU_CODING_PLAN_API_KEY`],
      providerKeys: [`zhipu`, `zhipu-coding-plan`, `zhipuai-coding-plan`, `glm-coding-plan`],
      authKeys: [`zhipu-coding-plan`, `zhipuai-coding-plan`],
    },
  },
  {
    id: `minimax-coding-plan`,
    label: `MiniMax Token Plan`,
    runtimeIds: [`minimax-coding-plan`, `minimax`],
    synonyms: [`minimax`],
    rowKeys: [`five_hour`, `weekly`],
    apiKey: {
      displayName: `MiniMax`,
      envVars: [`MINIMAX_CODING_PLAN_API_KEY`, `MINIMAX_API_KEY`],
      providerKeys: [`minimax-coding-plan`, `minimax`],
      authKeys: [`minimax-coding-plan`],
    },
  },
  {
    id: `minimax-china-coding-plan`,
    label: `MiniMax Token Plan (CN)`,
    labelAliases: [`minimax-cn-coding-plan`],
    runtimeIds: [
      `minimax-china-coding-plan`,
      `minimax-cn-coding-plan`,
      `minimax-cn`,
      `minimax-china`,
    ],
    synonyms: [`minimax-cn`, `minimax-china`, `minimax-cn-coding-plan`],
    groupBrands: [`MiniMax Token Plan (CN)`, `MiniMax Token Plan`],
    rowKeys: [`five_hour`, `weekly`],
    apiKey: {
      displayName: `MiniMax`,
      envVars: [`MINIMAX_CHINA_CODING_PLAN_API_KEY`],
      providerKeys: [
        `minimax-china-coding-plan`,
        `minimax-cn-coding-plan`,
        `minimax-cn`,
        `minimax-china`,
      ],
      authKeys: [`minimax-china-coding-plan`, `minimax-cn-coding-plan`],
    },
  },
  {
    id: `kimi-code-plan-global`,
    label: `Kimi Code`,
    runtimeIds: [`kimi-code-plan-global`],
    synonyms: [],
    rowKeys: [`weekly`, `limit.*`],
    apiKey: {
      displayName: `Kimi`,
      envVars: [`KIMI_GLOBAL_API_KEY`],
      providerKeys: [`kimi-code-plan-global`],
    },
  },
  {
    id: `kimi-code-plan-cn`,
    label: `Kimi Code (CN)`,
    labelAliases: [`kimi-code`],
    runtimeIds: [`kimi-code-plan-cn`, `kimi-for-coding`, `kimi`, `kimi-code`],
    synonyms: [`kimi`, `kimi-for-code`, `kimi-code`, `kimi-for-coding`],
    groupBrands: [`Kimi Code (CN)`, `Kimi Code`],
    rowKeys: [`weekly`, `limit.*`],
    apiKey: {
      displayName: `Kimi`,
      envVars: [`KIMI_CN_API_KEY`, `KIMI_API_KEY`, `KIMI_CODE_API_KEY`],
      providerKeys: [`kimi-code-plan-cn`, `kimi-for-coding`, `kimi-code`, `kimi`],
    },
  },
  {
    id: `deepseek`,
    label: `DeepSeek`,
    runtimeIds: [`deepseek`],
    synonyms: [`deep-seek`],
    rowKeys: [`total_balance.*`, `granted_balance.*`, `topped_up_balance.*`, `available`],
    apiKey: { envVars: [`DEEPSEEK_API_KEY`], providerKeys: [`deepseek`], skipBrokenLogins: !0 },
  },
  { id: `xai`, label: `xAI`, runtimeIds: [`xai`], synonyms: [], rowKeys: [`credits`] },
  {
    id: `xiaomi`,
    label: `Xiaomi MiMo`,
    runtimeIds: [
      `xiaomi`,
      `xiaomi-token-plan-cn`,
      `xiaomi-token-plan-ams`,
      `xiaomi-token-plan-sgp`,
    ],
    synonyms: [`xiaomi-token-plan-cn`, `xiaomi-token-plan-ams`, `xiaomi-token-plan-sgp`],
    rowKeys: [`monthly_tokens`, `total_balance`, `cash_balance`, `gift_balance`],
  },
  {
    id: `opencode-go`,
    label: `OpenCode Go`,
    runtimeIds: [`opencode-go`],
    synonyms: [`opencode-go-subscription`],
    rowKeys: [`five_hour`, `weekly`, `monthly`],
    apiKey: {
      envVars: [`OPENCODE_API_KEY`],
      providerKeys: [`opencode-go`, `opencode`],
      keyLoginsOnly: !0,
      unsupportedTypeError: `OpenCode Go auth entry has unsupported type`,
    },
  },
  {
    id: `opencode`,
    label: `OpenCode Zen`,
    runtimeIds: [`opencode`, `opencode-zen`],
    synonyms: [`opencode-zen`],
    rowKeys: [`monthly`, `balance`, `auto_reload`],
  },
  {
    id: `ollama-cloud`,
    label: `Ollama Cloud`,
    runtimeIds: [`ollama-cloud`],
    synonyms: [],
    rowKeys: [`session`, `weekly`, `monthly`, `purchased`],
    apiKey: { envVars: [`OLLAMA_API_KEY`], providerKeys: [`ollama-cloud`], skipBrokenLogins: !0 },
  },
  {
    id: `quota-providers`,
    label: `Custom providers`,
    runtimeIds: [],
    synonyms: [],
    rowKeys: [`custom.*.*`],
  },
];
new Set(so.map(({ id: e }) => e));
function co(e) {
  return {
    label: e.label,
    labelAliases: [...(e.labelAliases ?? [])],
    runtimeIds: [...e.runtimeIds],
    synonyms: [...e.synonyms],
  };
}
var lo = Object.fromEntries(so.map((e) => [e.id, co(e)])),
  uo = Object.entries(lo);
(Object.fromEntries(uo.map(([e, t]) => [e, t.runtimeIds])),
  Object.fromEntries(so.map(({ id: e, rowKeys: t }) => [e, t])),
  Object.fromEntries(so.map(({ id: e, label: t, groupBrands: n }) => [e, n ?? [t]])));
var fo = Object.fromEntries(
    uo.flatMap(([e, t]) => [e, ...t.labelAliases].map((e) => [e, t.label])),
  ),
  po = Object.fromEntries(uo.flatMap(([e, t]) => t.synonyms.map((t) => [t, e])));
new Set(so.filter((e) => e.liveLocalUsage).map((e) => e.id));
function mo(e) {
  let t = e.trim().toLowerCase();
  return po[t] ?? t;
}
function ho(e) {
  return fo[mo(e)] ?? e;
}
var go = [`Jan`, `Feb`, `Mar`, `Apr`, `May`, `Jun`, `Jul`, `Aug`, `Sep`, `Oct`, `Nov`, `Dec`];
function _o(e, t) {
  let n = `${go[e.getMonth()]} ${e.getDate()}`;
  return e.getFullYear() === t ? n : `${n}, ${e.getFullYear()}`;
}
function vo(e) {
  if (e.sinceMs === void 0 || e.untilMs === void 0) return;
  let t = new Date(e.generatedAtMs).getFullYear(),
    n = _o(new Date(e.sinceMs), t),
    r = _o(new Date(e.untilMs), t);
  return n === r ? n : `${n} – ${r}`;
}
function yo(e, t) {
  return t === `cost` ? e : [...e].sort((e, t) => t.tokens - e.tokens);
}
function bo(e, t = {}) {
  return Object.hasOwn(t, e) ? t[e] : ho(e);
}
function xo(e, t) {
  return yo(
    e.models.filter((e) => e.tokens > 0),
    t,
  );
}
var So = 864e5;
function Co(e) {
  let t = gt(e?.settings?.values ?? {}),
    { levelBy: n, warningBelow: r, lowBelow: i } = t.colors,
    { hidden: a, providerOrder: o, rowOrder: s, names: c } = t.sidebar,
    l = { hidden: [], providerOrder: [], rowOrder: {} };
  return {
    words: e?.words ?? le,
    colors: { levelBy: n, warningBelow: Math.max(i, r), lowBelow: i },
    evenUse: t.layout.evenUse,
    rows: {
      sidebar: { hidden: a, providerOrder: o, rowOrder: s, names: c },
      collapsed: l,
      statusLine: l,
      toast: l,
    },
  };
}
function wo(e, t, n, r) {
  let { words: i } = t,
    a = { ...t.rows, sidebar: { ...t.rows.sidebar, hidden: [] } },
    o = {
      words: i,
      nowMs: n,
      names: `label`,
      percent: `words`,
      ...(i.reset === `percent` ? { times: `short` } : {}),
      evenUse: t.evenUse,
      pace: `all`,
    },
    s = new Set(e.currentModelProviderIds ?? []);
  return bt(e, a, `sidebar`, i)
    .filter((e) => r === void 0 || e.providerId === r)
    .map((r) => {
      let i = et(r, n),
        a = e.providers.find((e) => e.providerId === r.providerId)?.okAtMs,
        c = _e(a, n);
      return {
        id: r.id,
        providerId: r.providerId,
        name: r.name,
        ...(r.account === void 0 ? {} : { account: r.account }),
        ...(i === void 0 ? {} : { error: i }),
        ...(c === void 0 ? {} : { checked: c }),
        current: s.has(r.providerId),
        rows: r.rows.map((e) => {
          let n = V(e, r, o);
          if (n.percent === void 0) return n;
          let i = Date.parse(e.row.resetsAt ?? ``);
          return {
            ...n,
            level: we(t.colors, n.percent, n.paceLevel),
            ...(Number.isFinite(i) ? { resetsAtMs: i } : {}),
          };
        }),
      };
    });
}
function To(e, t) {
  let n = { weekday: `short`, hour: `2-digit`, minute: `2-digit` };
  return e - t > 6 * So ? { ...n, month: `short`, day: `numeric` } : n;
}
function Eo(e) {
  return e.providers.map((e) => [e.providerId, e.label]);
}
function Do(e, t) {
  let n = e.sessionTokens;
  if (n)
    return {
      tree: t.sessionTokens === `tree`,
      input: R(n.input),
      cached: R(n.cachedInput),
      output: R(n.output),
    };
}
var Oo = (0, e.template)(`<div class=oq-even>`),
  ko = (0, e.template)(
    `<div><span class=oq-label></span><div class=oq-bar><div class=oq-fill></div></div><span class=oq-value><span class=oq-mark></span> </span><div class=oq-sub><span>`,
  ),
  Ao = (0, e.template)(
    `<div class="oq-row oq-plain"><span class=oq-label></span><span class=oq-value>`,
  ),
  jo = (0, e.template)(`<span>`),
  Mo = (0, e.template)(`<div class=oq-grid>`),
  No = (0, e.template)(`<span><i class=oq-even-key>`),
  Po = (0, e.template)(
    `<div class=oq-legend><span class=oq-good><span class=oq-mark></span> </span><span class=oq-warning><span class=oq-mark></span> </span><span class=oq-low><span class=oq-mark></span> `,
  ),
  Fo = (0, e.template)(
    `<div class=oq-strip><span class=oq-muted></span><span> <b></b></span><span> <b></b></span><span> <b>`,
  ),
  Io = (0, e.template)(`<p>`),
  Lo = (0, e.template)(`<span class="oq-chip oq-current-chip">`),
  Ro = (0, e.template)(`<div><div class=oq-card-head><span class=oq-name>`),
  zo = (0, e.template)(`<span class=oq-chip>`),
  Bo = (0, e.template)(`<span class=oq-age>`),
  Vo = (0, e.template)(`<div class=oq-error>`),
  Ho = { good: `●`, warning: `▲`, low: `■` };
function Uo(t) {
  let { ctx: r } = t,
    i = () => t.row.evenLeft ?? 0,
    a = () => Zt(t.words, t.row),
    o = () => {
      let e = t.row.resetsAtMs;
      return e === void 0
        ? ``
        : new Intl.DateTimeFormat(r.locale.locale(), To(e, t.nowMs)).format(e);
    };
  return (0, e.createComponent)(n.Show, {
    get when() {
      return t.row.percent !== void 0;
    },
    get fallback() {
      return (() => {
        var n = Ao(),
          r = n.firstChild,
          i = r.nextSibling;
        return ((0, e.insert)(r, () => t.row.name), (0, e.insert)(i, () => t.row.value), n);
      })();
    },
    get children() {
      var s = ko(),
        c = s.firstChild,
        l = c.nextSibling,
        u = l.firstChild,
        d = l.nextSibling,
        f = d.firstChild;
      f.nextSibling;
      var p = d.nextSibling,
        m = p.firstChild;
      return (
        (0, e.insert)(c, () => t.row.name),
        (0, e.insert)(
          l,
          (0, e.createComponent)(n.Show, {
            get when() {
              return a().even !== void 0;
            },
            get children() {
              var n = Oo();
              return (
                (0, e.effect)(
                  (o) => {
                    var s = `${a().even ?? 0}%`,
                      c = r.t(`limits.evenUse`, { percent: he(t.words, i(), !0) });
                    return (
                      s !== o.e && (0, e.setStyleProperty)(n, `left`, (o.e = s)),
                      c !== o.t && (0, e.setAttribute)(n, `title`, (o.t = c)),
                      o
                    );
                  },
                  { e: void 0, t: void 0 },
                ),
                n
              );
            },
          }),
          null,
        ),
        (0, e.insert)(f, () => Ho[t.row.level ?? `good`]),
        (0, e.insert)(d, () => t.row.value, null),
        (0, e.insert)(
          m,
          (() => {
            var n = (0, e.memo)(() => !!t.row.reset);
            return () =>
              n()
                ? `${r.t(`limits.resetsIn`, { time: t.row.reset })} · ${o()}`
                : r.t(`limits.noReset`);
          })(),
        ),
        (0, e.insert)(
          p,
          (0, e.createComponent)(n.Show, {
            get when() {
              return t.row.pace;
            },
            children: (t) =>
              (() => {
                var n = jo();
                return (
                  (0, e.insert)(n, () => t().words),
                  (0, e.effect)(() =>
                    (0, e.className)(n, t().fast ? `oq-pace oq-fast` : `oq-pace`),
                  ),
                  n
                );
              })(),
          }),
          null,
        ),
        (0, e.effect)(
          (n) => {
            var r = `oq-row oq-${t.row.level ?? `good`}`,
              i = t.row.name,
              o = `${a().fill}%`;
            return (
              r !== n.e && (0, e.className)(s, (n.e = r)),
              i !== n.t && (0, e.setAttribute)(c, `title`, (n.t = i)),
              o !== n.a && (0, e.setStyleProperty)(u, `width`, (n.a = o)),
              n
            );
          },
          { e: void 0, t: void 0, a: void 0 },
        ),
        s
      );
    },
  });
}
function Wo(t) {
  let { ctx: r } = t,
    i = () => wo(t.snapshot, t.display, t.nowMs, t.providerId),
    a = () => Do(t.snapshot, t.display.words),
    o = () => t.display.colors.levelBy === `pace`,
    s = (e) => {
      let n = t.display.words,
        i = he(n, e, !0);
      return n.percent === `used`
        ? r.t(`legend.above`, { percent: i })
        : r.t(`legend.below`, { percent: i });
    };
  return [
    (0, e.createComponent)(n.Show, {
      get when() {
        return a();
      },
      children: (t) =>
        (() => {
          var n = Fo(),
            i = n.firstChild,
            a = i.nextSibling,
            o = a.firstChild,
            s = o.nextSibling,
            c = a.nextSibling,
            l = c.firstChild,
            u = l.nextSibling,
            d = c.nextSibling,
            f = d.firstChild,
            p = f.nextSibling;
          return (
            (0, e.insert)(
              i,
              (() => {
                var n = (0, e.memo)(() => !!t().tree);
                return () => (n() ? r.t(`limits.sessionTree`) : r.t(`limits.session`));
              })(),
            ),
            (0, e.insert)(a, () => r.t(`limits.input`), o),
            (0, e.insert)(s, () => t().input),
            (0, e.insert)(c, () => r.t(`limits.cached`), l),
            (0, e.insert)(u, () => t().cached),
            (0, e.insert)(d, () => r.t(`limits.output`), f),
            (0, e.insert)(p, () => t().output),
            n
          );
        })(),
    }),
    (0, e.createComponent)(n.Show, {
      get when() {
        return i().length > 0;
      },
      get fallback() {
        return (() => {
          var t = Io();
          return ((0, e.insert)(t, () => r.t(`limits.none`)), t);
        })();
      },
      get children() {
        var a = Mo();
        return (
          (0, e.insert)(
            a,
            (0, e.createComponent)(n.For, {
              get each() {
                return i();
              },
              children: (i) =>
                (() => {
                  var a = Ro(),
                    o = a.firstChild,
                    s = o.firstChild;
                  return (
                    (0, e.insert)(s, () => i.name),
                    (0, e.insert)(
                      o,
                      (0, e.createComponent)(n.Show, {
                        get when() {
                          return i.account;
                        },
                        children: (t) =>
                          (() => {
                            var n = zo();
                            return ((0, e.insert)(n, t), n);
                          })(),
                      }),
                      null,
                    ),
                    (0, e.insert)(
                      o,
                      (0, e.createComponent)(n.Show, {
                        get when() {
                          return i.checked;
                        },
                        children: (t) =>
                          (() => {
                            var n = Bo();
                            return ((0, e.insert)(n, t), n);
                          })(),
                      }),
                      null,
                    ),
                    (0, e.insert)(
                      o,
                      (0, e.createComponent)(n.Show, {
                        get when() {
                          return i.current;
                        },
                        get children() {
                          var t = Lo();
                          return ((0, e.insert)(t, () => r.t(`limits.current`)), t);
                        },
                      }),
                      null,
                    ),
                    (0, e.insert)(
                      a,
                      (0, e.createComponent)(n.Show, {
                        get when() {
                          return i.error;
                        },
                        children: (t) =>
                          (() => {
                            var n = Vo();
                            return ((0, e.insert)(n, t), n);
                          })(),
                      }),
                      null,
                    ),
                    (0, e.insert)(
                      a,
                      (0, e.createComponent)(n.For, {
                        get each() {
                          return i.rows;
                        },
                        children: (n) =>
                          (0, e.createComponent)(Uo, {
                            ctx: r,
                            row: n,
                            get words() {
                              return t.display.words;
                            },
                            get nowMs() {
                              return t.nowMs;
                            },
                          }),
                      }),
                      null,
                    ),
                    (0, e.effect)(() =>
                      (0, e.className)(a, i.current ? `oq-card oq-current` : `oq-card`),
                    ),
                    a
                  );
                })(),
            }),
          ),
          a
        );
      },
    }),
    (() => {
      var i = Po(),
        a = i.firstChild,
        c = a.firstChild;
      c.nextSibling;
      var l = a.nextSibling,
        u = l.firstChild;
      u.nextSibling;
      var d = l.nextSibling,
        f = d.firstChild;
      return (
        f.nextSibling,
        (0, e.insert)(c, () => Ho.good),
        (0, e.insert)(a, () => r.t(`legend.good`), null),
        (0, e.insert)(u, () => Ho.warning),
        (0, e.insert)(
          l,
          () =>
            r.t(o() ? `legend.warningPace` : `legend.warning`, {
              limit: s(t.display.colors.warningBelow),
            }),
          null,
        ),
        (0, e.insert)(f, () => Ho.low),
        (0, e.insert)(
          d,
          () => r.t(o() ? `legend.lowPace` : `legend.low`, { limit: s(t.display.colors.lowBelow) }),
          null,
        ),
        (0, e.insert)(
          i,
          (0, e.createComponent)(n.Show, {
            get when() {
              return t.display.evenUse;
            },
            get children() {
              var t = No();
              return (t.firstChild, (0, e.insert)(t, () => r.t(`legend.evenUse`), null), t);
            },
          }),
          null,
        ),
        i
      );
    })(),
  ];
}
var Go = [`today`, `24h`, `7d`, `30d`, `90d`, `all`, `between`];
function Ko(e) {
  if (e.scope !== `all`) {
    if (!e.sessionID) return;
    let t = { range: `session`, sessionID: e.sessionID };
    return e.scope === `session` ? { ...t, subagents: !1 } : t;
  }
  if (e.range !== `between`) return { range: e.range };
  let { from: t, to: n } = e;
  if (!(!a(t) || !a(n) || n < t)) return { range: `between`, from: t, to: n };
}
var qo = [`input`, `cacheRead`, `cacheWrite`, `output`];
function Q(e, t) {
  return t > 0 ? e / t : 0;
}
function Jo() {
  return { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
}
function Yo(e) {
  let t = Jo();
  for (let n of e) for (let e of qo) t[e] += n[e];
  return t;
}
function Xo(e) {
  return `${e.providerID}\n${e.modelID}`;
}
function Zo(e) {
  return new Map(e.providers.map((e, t) => [e.providerID, Math.min(t, 5)]));
}
function Qo(e) {
  return e.providers.map((t) => [t.providerID, bo(t.providerID, e.providerNames)]);
}
function $o(e, t) {
  return e.models.filter((e) => t === void 0 || e.providerID === t);
}
function es(e, t, n) {
  let r = new Map();
  for (let e of t)
    for (let t of e.days) {
      let e = n === `cost` ? t.costUsd : t.tokens;
      r.set(t.date, (r.get(t.date) ?? 0) + e);
    }
  return e.days.map((e) => r.get(e.date) ?? 0);
}
function ts(e, t, n) {
  let r = Zo(e),
    i = e.providers
      .map((e) => e.providerID)
      .filter((e) => t.some((t) => t.providerID === e))
      .map((i) => ({
        providerID: i,
        name: bo(i, e.providerNames),
        color: r.get(i) ?? 5,
        values: es(
          e,
          t.filter((e) => e.providerID === i),
          n,
        ),
      }));
  return { dates: e.days.map((e) => e.date), series: i };
}
function ns(e, t, n) {
  let r = $o(e, n),
    i = Zo(e),
    a = Yo(r.map((e) => e.tokensByType)),
    o = Yo(r.map((e) => e.costByType)),
    s = r.reduce((e, t) => e + t.costUsd, 0),
    c = r.reduce((e, t) => e + t.tokens, 0),
    l = r.reduce((e, t) => e + t.unpricedTokens, 0),
    u = t === `cost` ? s : c,
    d = e.providers.filter((e) => n === void 0 || e.providerID === n),
    f = t === `cost` ? d : [...d].sort((e, t) => t.tokens - e.tokens);
  return {
    mode: t,
    total: u,
    costUsd: s,
    sessions: n === void 0 ? e.totals.sessions : (f[0]?.sessions ?? 0),
    requests: n === void 0 ? e.totals.requests : (f[0]?.requests ?? 0),
    providers: f.map((n) => ({
      providerID: n.providerID,
      name: bo(n.providerID, e.providerNames),
      color: i.get(n.providerID) ?? 5,
      costUsd: n.costUsd,
      tokens: n.tokens,
      share: Q(t === `cost` ? n.costUsd : n.tokens, u),
      sessions: n.sessions,
      unpricedTokens: n.unpricedTokens,
    })),
    tokens: {
      processed: c,
      cachedInput: a.cacheRead,
      uncachedInput: a.input + a.cacheWrite,
      output: a.output,
    },
    byType: t === `cost` ? o : a,
    ...(n === void 0 ? { cacheSavingsUsd: e.totals.cacheSavingsUsd } : {}),
    unpricedShare: Q(l, c),
    chart: ts(e, r, t),
  };
}
function rs(e, t) {
  return e.models.filter((e) => e.modelID === t.modelID).length > 1
    ? `${t.providerID}/${t.modelID}`
    : t.modelID;
}
function is(e, t, n, r) {
  let i = ns(e, t, r),
    a = (e) => (t === `cost` ? e.costUsd : e.tokens);
  if (n === `model`) {
    let n = Zo(e);
    return xo(e, t)
      .filter((e) => r === void 0 || e.providerID === r)
      .map((t) => {
        let r = je(t.tokensByType);
        return {
          key: Xo(t),
          name: rs(e, t),
          color: n.get(t.providerID) ?? 5,
          value: a(t),
          costUsd: t.costUsd,
          tokens: t.tokens,
          share: Q(a(t), i.total),
          priced: t.priced,
          ...(r ? { cache: r } : {}),
        };
      });
  }
  if (n === `provider`)
    return i.providers.map((e) => ({
      key: e.providerID,
      name: e.name,
      color: e.color,
      value: a(e),
      costUsd: e.costUsd,
      tokens: e.tokens,
      share: e.share,
      priced: !(e.tokens > 0 && e.unpricedTokens >= e.tokens),
    }));
  let o = $o(e, r),
    s = es(e, o, `cost`),
    c = es(e, o, `tokens`),
    l = new Set(
      o.flatMap((e) => e.days.filter((e) => e.priced && e.tokens > 0).map((e) => e.date)),
    );
  return e.days
    .map((e, t) => {
      let n = { costUsd: s[t] ?? 0, tokens: c[t] ?? 0 };
      return {
        key: e.date,
        name: e.date,
        value: a(n),
        ...n,
        share: Q(a(n), i.total),
        priced: l.has(e.date),
      };
    })
    .filter((e) => e.tokens > 0)
    .reverse();
}
function as(e, t, n, r) {
  let i = e.models.find((e) => Xo(e) === n);
  if (!i) return;
  let a = ns(e, t, r),
    o = je(i.tokensByType);
  return {
    model: i,
    name: rs(e, i),
    providerName: bo(i.providerID, e.providerNames),
    color: Zo(e).get(i.providerID) ?? 5,
    share: Q(t === `cost` ? i.costUsd : i.tokens, a.total),
    ...(i.priced && i.tokens > 0 ? { perMillionUsd: (i.costUsd / i.tokens) * 1e6 } : {}),
    ...(o ? { cache: o } : {}),
    chart: ts(e, [i], t),
  };
}
function os(e) {
  if (!(e > 0)) return 1;
  let t = 10 ** Math.floor(Math.log10(e)),
    n = e / t;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * t;
}
function ss(e) {
  return Math.max(
    0,
    ...e.dates.map((t, n) => e.series.reduce((e, t) => e + (t.values[n] ?? 0), 0)),
  );
}
function cs(e) {
  let t = qo.reduce((t, n) => t + e[n], 0);
  return qo.map((n) => ({ type: n, value: e[n], share: Q(e[n], t) }));
}
var ls = (0, e.template)(`<div class=oq-chart><svg role=img><rect x=64 y=10 fill=transparent>`),
  us = (0, e.template)(`<svg><line class=oq-gridline x1=64></svg>`, !1, !0, !1),
  ds = (0, e.template)(`<svg><text class=oq-axis x=56 text-anchor=end></svg>`, !1, !0, !1),
  fs = (0, e.template)(`<svg><g><path class=oq-area></path><path class=oq-edge></svg>`, !1, !0, !1),
  ps = (0, e.template)(`<svg><text class=oq-axis></svg>`, !1, !0, !1),
  ms = (0, e.template)(`<svg><line class=oq-cross y1=10></svg>`, !1, !0, !1),
  hs = (0, e.template)(`<div class="oq-tip-row oq-tip-total"><b>`),
  gs = (0, e.template)(`<div class=oq-tip><div class=oq-muted>`),
  _s = (0, e.template)(`<div><span class=oq-dot></span><b>`),
  vs = 64,
  ys = 4,
  bs = 10,
  xs = 24;
function Ss(t) {
  let [r, i] = (0, n.createSignal)(),
    a = () => t.chart.dates.length,
    o = () => t.width - vs - ys,
    s = () => t.height - bs - xs,
    c = () => os(ss(t.chart)),
    l = (e) => vs + (a() === 1 ? o() / 2 : (e / (a() - 1)) * o()),
    u = (e) => bs + s() - (e / c()) * s(),
    d = () => {
      let e = t.chart.dates.map(() => 0);
      return t.chart.series.map((t) => {
        let n = e,
          r = n.map((e, n) => e + (t.values[n] ?? 0));
        e = r;
        let i = (e) => e.map((e, t) => `${l(t)},${u(e)}`),
          a = `M${i(r).join(`L`)}`;
        return { series: t, edge: a, area: `${a}L${i(n).reverse().join(`L`)}Z` };
      });
    },
    f = () => {
      let e = a() - 1;
      return [...new Set([0, Math.floor(e / 2), e])];
    },
    p = (e) => (a() === 1 ? `middle` : e === 0 ? `start` : e === a() - 1 ? `end` : `middle`),
    m = (e) => {
      let n = e.currentTarget.ownerSVGElement?.getBoundingClientRect();
      if (!n || n.width === 0) return;
      let r = t.width / n.width,
        s = (e.clientX - n.left) * r - vs,
        c = Math.round((s / o()) * (a() - 1));
      i({ index: Math.max(0, Math.min(a() - 1, c)) });
    },
    h = (e) => t.chart.series.reduce((t, n) => t + (n.values[e] ?? 0), 0),
    g = (e) => {
      let n = l(e) / t.width;
      return n > 0.6 ? { right: `${(1 - n) * 100 + 2}%` } : { left: `${n * 100 + 2}%` };
    };
  return (() => {
    var a = ls(),
      _ = a.firstChild,
      v = _.firstChild;
    return (
      (0, e.insert)(
        _,
        (0, e.createComponent)(n.For, {
          each: [0, 0.5, 1],
          children: (n) => [
            (() => {
              var r = us();
              return (
                (0, e.effect)(
                  (i) => {
                    var a = t.width - ys,
                      o = u(c() * n),
                      s = u(c() * n);
                    return (
                      a !== i.e && (0, e.setAttribute)(r, `x2`, (i.e = a)),
                      o !== i.t && (0, e.setAttribute)(r, `y1`, (i.t = o)),
                      s !== i.a && (0, e.setAttribute)(r, `y2`, (i.a = s)),
                      i
                    );
                  },
                  { e: void 0, t: void 0, a: void 0 },
                ),
                r
              );
            })(),
            (() => {
              var r = ds();
              return (
                (0, e.insert)(r, () => t.format(c() * n)),
                (0, e.effect)(() => (0, e.setAttribute)(r, `y`, u(c() * n) + 3)),
                r
              );
            })(),
          ],
        }),
        v,
      ),
      (0, e.insert)(
        _,
        (0, e.createComponent)(n.For, {
          get each() {
            return d();
          },
          children: (t) =>
            (() => {
              var n = fs(),
                r = n.firstChild,
                i = r.nextSibling;
              return (
                (0, e.effect)(
                  (a) => {
                    var o = `oq-c${t.series.color}`,
                      s = t.area,
                      c = t.edge;
                    return (
                      o !== a.e && (0, e.setAttribute)(n, `class`, (a.e = o)),
                      s !== a.t && (0, e.setAttribute)(r, `d`, (a.t = s)),
                      c !== a.a && (0, e.setAttribute)(i, `d`, (a.a = c)),
                      a
                    );
                  },
                  { e: void 0, t: void 0, a: void 0 },
                ),
                n
              );
            })(),
        }),
        v,
      ),
      (0, e.insert)(
        _,
        (0, e.createComponent)(n.For, {
          get each() {
            return f();
          },
          children: (n) =>
            (() => {
              var r = ps();
              return (
                (0, e.insert)(r, () => t.dateLabel(t.chart.dates[n] ?? ``, !1)),
                (0, e.effect)(
                  (i) => {
                    var a = l(n),
                      o = t.height - 6,
                      s = p(n);
                    return (
                      a !== i.e && (0, e.setAttribute)(r, `x`, (i.e = a)),
                      o !== i.t && (0, e.setAttribute)(r, `y`, (i.t = o)),
                      s !== i.a && (0, e.setAttribute)(r, `text-anchor`, (i.a = s)),
                      i
                    );
                  },
                  { e: void 0, t: void 0, a: void 0 },
                ),
                r
              );
            })(),
        }),
        v,
      ),
      (0, e.insert)(
        _,
        (0, e.createComponent)(n.Show, {
          get when() {
            return r();
          },
          children: (t) =>
            (() => {
              var n = ms();
              return (
                (0, e.effect)(
                  (r) => {
                    var i = l(t().index),
                      a = l(t().index),
                      o = bs + s();
                    return (
                      i !== r.e && (0, e.setAttribute)(n, `x1`, (r.e = i)),
                      a !== r.t && (0, e.setAttribute)(n, `x2`, (r.t = a)),
                      o !== r.a && (0, e.setAttribute)(n, `y2`, (r.a = o)),
                      r
                    );
                  },
                  { e: void 0, t: void 0, a: void 0 },
                ),
                n
              );
            })(),
        }),
        v,
      ),
      v.addEventListener(`mouseleave`, () => i(void 0)),
      (v.$$mousemove = m),
      (0, e.insert)(
        a,
        (0, e.createComponent)(n.Show, {
          get when() {
            return r();
          },
          children: (r) =>
            (() => {
              var i = gs(),
                a = i.firstChild;
              return (
                (0, e.insert)(a, () => t.dateLabel(t.chart.dates[r().index] ?? ``, !0)),
                (0, e.insert)(
                  i,
                  (0, e.createComponent)(n.For, {
                    get each() {
                      return [...t.chart.series].reverse();
                    },
                    children: (n) =>
                      (() => {
                        var i = _s(),
                          a = i.firstChild.nextSibling;
                        return (
                          (0, e.insert)(i, () => n.name, a),
                          (0, e.insert)(a, () => t.format(n.values[r().index] ?? 0)),
                          (0, e.effect)(() => (0, e.className)(i, `oq-tip-row oq-c${n.color}`)),
                          i
                        );
                      })(),
                  }),
                  null,
                ),
                (0, e.insert)(
                  i,
                  (0, e.createComponent)(n.Show, {
                    get when() {
                      return t.chart.series.length > 1;
                    },
                    get children() {
                      var n = hs(),
                        i = n.firstChild;
                      return (
                        (0, e.insert)(n, () => t.totalLabel, i),
                        (0, e.insert)(i, () => t.format(h(r().index))),
                        n
                      );
                    },
                  }),
                  null,
                ),
                (0, e.effect)((t) => (0, e.style)(i, g(r().index), t)),
                i
              );
            })(),
        }),
        null,
      ),
      (0, e.effect)(
        (n) => {
          var r = `0 0 ${t.width} ${t.height}`,
            i = o(),
            a = s();
          return (
            r !== n.e && (0, e.setAttribute)(_, `viewBox`, (n.e = r)),
            i !== n.t && (0, e.setAttribute)(v, `width`, (n.t = i)),
            a !== n.a && (0, e.setAttribute)(v, `height`, (n.a = a)),
            n
          );
        },
        { e: void 0, t: void 0, a: void 0 },
      ),
      a
    );
  })();
}
(0, e.delegateEvents)([`mousemove`]);
var Cs = (0, e.template)(`<div class=oq-types>`),
  ws = (0, e.template)(`<div class=oq-legend>`),
  Ts = (0, e.template)(`<span>`),
  Es = (0, e.template)(`<span><i></i> <b>`),
  Ds = (0, e.template)(`<p class=oq-note>`),
  Os = (0, e.template)(`<div class=oq-chart-fill>`),
  ks = (0, e.template)(
    `<div class=oq-window><div class="oq-muted oq-small"></div><div class=oq-kv><div><div class=oq-k></div><div class=oq-v></div></div><div><div class=oq-k></div><div class=oq-v></div></div><div><div class=oq-k></div><div class=oq-v></div></div><div><div class=oq-k></div><div class=oq-v></div></div></div><div class=oq-pair><div><div class=oq-section></div></div><div><div class=oq-section>`,
  ),
  As = (0, e.template)(
    `<div class=oq-top><div><div class=oq-total></div><div class="oq-muted oq-small"></div><div class=oq-providers></div></div><div class=oq-chart-side><div class=oq-section>`,
  ),
  js = (0, e.template)(`<div class=oq-section>`),
  Ms = (0, e.template)(`<div><div class=oq-k></div><div class=oq-v>`),
  Ns = (0, e.template)(
    `<div class=oq-totals><div><div class=oq-k></div><div class=oq-v></div></div><div><div class=oq-k></div><div class=oq-v></div></div><div><div class=oq-k></div><div class=oq-v></div></div><div><div class=oq-k></div><div class=oq-v></div></div><div><div class=oq-k></div><div class=oq-v>`,
  ),
  Ps = (0, e.template)(`<div class=oq-section><div class=oq-seg>`),
  Fs = (0, e.template)(`<th>`),
  Is = (0, e.template)(
    `<table class=oq-table><thead><tr><th>#</th><th></th><th></th><th></th><th></th></tr></thead><tbody>`,
  ),
  Ls = (0, e.template)(`<div class=oq-note>`),
  Rs = (0, e.template)(`<p>`),
  zs = (0, e.template)(
    `<div><div class=oq-l1><span class=oq-dot></span><span></span><span class="oq-muted oq-small"></span><span class=oq-amount></span></div><div class=oq-l2>`,
  ),
  Bs = (0, e.template)(`<button type=button>`),
  Vs = (0, e.template)(`<span class=oq-dot>`),
  Hs = (0, e.template)(`<span class=oq-chip>`),
  Us = (0, e.template)(`<td>`),
  Ws = (0, e.template)(`<tr><td></td><td><div class=oq-rowbar></div></td><td></td><td></td><td>`),
  Gs = [`model`, `provider`, `day`],
  Ks = 260,
  qs = 40;
function Js(e) {
  let [t = 1970, n = 1, r = 1] = e.split(`-`).map(Number);
  return new Date(t, n - 1, r);
}
function Ys(e, t) {
  return {
    value: (e) => (t === `cost` ? L(e) : R(e)),
    dateLabel: (t, n) =>
      new Intl.DateTimeFormat(
        e.locale.locale(),
        n
          ? { weekday: `short`, month: `short`, day: `numeric` }
          : { month: `short`, day: `numeric` },
      ).format(Js(t)),
  };
}
function Xs(t) {
  let r = () => cs(t.byType);
  return [
    (() => {
      var t = Cs();
      return (
        (0, e.insert)(
          t,
          (0, e.createComponent)(n.For, {
            get each() {
              return r();
            },
            children: (t) =>
              (() => {
                var n = Ts();
                return (
                  (0, e.effect)(
                    (r) => {
                      var i = `oq-type-${t.type}`,
                        a = `${t.share * 100}%`;
                      return (
                        i !== r.e && (0, e.className)(n, (r.e = i)),
                        a !== r.t && (0, e.setStyleProperty)(n, `width`, (r.t = a)),
                        r
                      );
                    },
                    { e: void 0, t: void 0 },
                  ),
                  n
                );
              })(),
          }),
        ),
        t
      );
    })(),
    (() => {
      var i = ws();
      return (
        (0, e.insert)(
          i,
          (0, e.createComponent)(n.For, {
            get each() {
              return r();
            },
            children: (n) =>
              (() => {
                var r = Es(),
                  i = r.firstChild.nextSibling,
                  a = i.nextSibling;
                return (
                  (0, e.insert)(r, () => t.ctx.t(`usage.type.${n.type}`), i),
                  (0, e.insert)(a, () => t.format(n.value)),
                  (0, e.effect)(() => (0, e.className)(r, `oq-type-${n.type}`)),
                  r
                );
              })(),
          }),
        ),
        i
      );
    })(),
  ];
}
function Zs(t) {
  let r = () => Ys(t.ctx, t.mode);
  return (0, e.createComponent)(n.Show, {
    get when() {
      return t.chart.dates.length > 1;
    },
    get fallback() {
      return (() => {
        var n = Ds();
        return ((0, e.insert)(n, () => t.ctx.t(`usage.chartNeedsDays`)), n);
      })();
    },
    get children() {
      return (0, e.createComponent)(Ss, {
        get chart() {
          return t.chart;
        },
        width: 640,
        get height() {
          return t.height;
        },
        get format() {
          return r().value;
        },
        get dateLabel() {
          return r().dateLabel;
        },
        get totalLabel() {
          return t.ctx.t(`usage.total`);
        },
      });
    },
  });
}
function Qs(t) {
  let [r, i] = (0, n.createSignal)(),
    [a, o] = (0, n.createSignal)();
  (0, n.createEffect)(() => {
    let e = a();
    if (!e) return;
    let t = () => {
      let t = Math.round(e.clientWidth),
        n = Math.round(e.clientHeight);
      t > 0 && n > 0 && i({ width: t, height: n });
    };
    if ((t(), typeof ResizeObserver > `u`)) return;
    let r = new ResizeObserver(t);
    (r.observe(e), (0, n.onCleanup)(() => r.disconnect()));
  });
  let s = () => Ys(t.ctx, t.mode);
  return (0, e.createComponent)(n.Show, {
    get when() {
      return t.chart.dates.length > 1;
    },
    get fallback() {
      return (() => {
        var n = Ds();
        return ((0, e.insert)(n, () => t.ctx.t(`usage.chartNeedsDays`)), n);
      })();
    },
    get children() {
      var i = Os();
      return (
        (0, e.use)(o, i),
        (0, e.insert)(
          i,
          (0, e.createComponent)(n.Show, {
            get when() {
              return r();
            },
            children: (n) =>
              (0, e.createComponent)(Ss, {
                get chart() {
                  return t.chart;
                },
                get width() {
                  return n().width;
                },
                get height() {
                  return n().height;
                },
                get format() {
                  return s().value;
                },
                get dateLabel() {
                  return s().dateLabel;
                },
                get totalLabel() {
                  return t.ctx.t(`usage.total`);
                },
              }),
          }),
        ),
        i
      );
    },
  });
}
function $s(t) {
  let { ctx: r } = t,
    i = () => as(t.report, t.mode, t.modelKey, t.providerId);
  return (
    (0, n.createEffect)(() => {
      i() || t.close();
    }),
    (0, e.createComponent)(n.Show, {
      get when() {
        return i();
      },
      children: (n) =>
        (0, e.createComponent)(r.ui.Dialog, {
          get title() {
            return n().name;
          },
          get description() {
            return r.t(`model.share`, {
              provider: n().providerName,
              share: z(n().share),
              what: r.t(t.mode === `cost` ? `model.what.cost` : `model.what.tokens`),
            });
          },
          size: `large`,
          get footer() {
            return (0, e.createComponent)(r.ui.Button, {
              variant: `contrast`,
              get onClick() {
                return t.close;
              },
              get children() {
                return r.t(`model.close`);
              },
            });
          },
          get children() {
            var i = ks(),
              a = i.firstChild,
              o = a.nextSibling,
              s = o.firstChild,
              c = s.firstChild,
              l = c.nextSibling,
              u = s.nextSibling,
              d = u.firstChild,
              f = d.nextSibling,
              p = u.nextSibling,
              m = p.firstChild,
              h = m.nextSibling,
              g = p.nextSibling.firstChild,
              _ = g.nextSibling,
              v = o.nextSibling,
              y = v.firstChild,
              b = y.firstChild,
              x = y.nextSibling,
              S = x.firstChild;
            return (
              (0, e.insert)(a, () => t.rangeLabel),
              (0, e.insert)(c, () => r.t(`model.cost`)),
              (0, e.insert)(
                l,
                (() => {
                  var t = (0, e.memo)(() => !!n().model.priced);
                  return () => (t() ? L(n().model.costUsd) : r.t(`usage.noPrice`));
                })(),
              ),
              (0, e.insert)(d, () => r.t(`model.tokens`)),
              (0, e.insert)(f, () => R(n().model.tokens)),
              (0, e.insert)(m, () => r.t(`model.perMillion`)),
              (0, e.insert)(
                h,
                (() => {
                  var t = (0, e.memo)(() => n().perMillionUsd === void 0);
                  return () => (t() ? `—` : L(n().perMillionUsd ?? 0));
                })(),
              ),
              (0, e.insert)(g, () => r.t(`model.cacheHit`)),
              (0, e.insert)(_, () => n().cache?.text ?? `—`),
              (0, e.insert)(
                i,
                (0, e.createComponent)(Zs, {
                  ctx: r,
                  get chart() {
                    return n().chart;
                  },
                  get mode() {
                    return t.mode;
                  },
                  height: 150,
                }),
                v,
              ),
              (0, e.insert)(b, () => r.t(`usage.costByType`)),
              (0, e.insert)(
                y,
                (0, e.createComponent)(Xs, {
                  ctx: r,
                  get byType() {
                    return n().model.costByType;
                  },
                  format: L,
                }),
                null,
              ),
              (0, e.insert)(S, () => r.t(`usage.tokensByType`)),
              (0, e.insert)(
                x,
                (0, e.createComponent)(Xs, {
                  ctx: r,
                  get byType() {
                    return n().model.tokensByType;
                  },
                  format: R,
                }),
                null,
              ),
              (0, e.effect)(() => (0, e.setAttribute)(i, `data-mode`, r.appearance.mode())),
              i
            );
          },
        }),
    })
  );
}
function ec(t) {
  let { ctx: r } = t,
    [i, a] = (0, n.createSignal)(`model`),
    o = () => ns(t.report, t.mode, t.providerId),
    s = (0, n.createMemo)(() => is(t.report, t.mode, i(), t.providerId)),
    c = (0, n.createMemo)(() => Math.max(...s().map((e) => e.value), 0)),
    l = () => Ys(r, t.mode),
    u = () => t.mode === `cost`,
    d = (e) => (u() ? R(e.tokens) : L(e.costUsd)),
    f = (e) => (i() === `day` ? l().dateLabel(e.name, !0) : e.name),
    p = (e) => (c() > 0 ? Math.max(1.5, (e.value / c()) * Ks) : 0),
    m = (n) => {
      r.dialogs.open((i) =>
        (0, e.createComponent)($s, {
          ctx: r,
          get report() {
            return t.report;
          },
          get mode() {
            return t.mode;
          },
          modelKey: n,
          get providerId() {
            return t.providerId;
          },
          get rangeLabel() {
            return t.rangeLabel;
          },
          get close() {
            return i.close;
          },
        }),
      );
    };
  return (0, e.createComponent)(n.Show, {
    get when() {
      return o().tokens.processed > 0 || o().requests > 0;
    },
    get fallback() {
      return (() => {
        var t = Rs();
        return ((0, e.insert)(t, () => r.t(`usage.empty`)), t);
      })();
    },
    get children() {
      return [
        (() => {
          var i = As(),
            a = i.firstChild,
            s = a.firstChild,
            c = s.nextSibling,
            d = c.nextSibling,
            f = a.nextSibling,
            p = f.firstChild;
          return (
            (0, e.insert)(s, () => l().value(o().total)),
            (0, e.insert)(c, () =>
              [
                r.plural(`usage.sessions`, o().sessions),
                u() ? r.t(`usage.apiEstimate`) : r.t(`usage.processed`),
                t.rangeLabel,
              ].join(` · `),
            ),
            (0, e.insert)(
              d,
              (0, e.createComponent)(n.For, {
                get each() {
                  return o().providers;
                },
                children: (t) =>
                  (() => {
                    var n = zs(),
                      i = n.firstChild,
                      a = i.firstChild.nextSibling,
                      o = a.nextSibling,
                      s = o.nextSibling,
                      c = i.nextSibling;
                    return (
                      (0, e.insert)(a, () => t.name),
                      (0, e.insert)(o, () => r.plural(`usage.sessions`, t.sessions)),
                      (0, e.insert)(
                        s,
                        (() => {
                          var n = (0, e.memo)(() => !!u());
                          return () => (n() ? L(t.costUsd) : R(t.tokens));
                        })(),
                      ),
                      (0, e.insert)(
                        c,
                        (() => {
                          var n = (0, e.memo)(() => !!u());
                          return () =>
                            n()
                              ? r.t(`usage.costShare`, { share: z(t.share), tokens: R(t.tokens) })
                              : r.t(`usage.tokenShare`, { share: z(t.share), cost: L(t.costUsd) });
                        })(),
                        null,
                      ),
                      (0, e.insert)(
                        c,
                        (() => {
                          var n = (0, e.memo)(() => t.unpricedTokens > 0);
                          return () => (n() ? ` · ${r.t(`usage.noPrice`)}` : ``);
                        })(),
                        null,
                      ),
                      (0, e.effect)(() => (0, e.className)(n, `oq-provider oq-c${t.color}`)),
                      n
                    );
                  })(),
              }),
            ),
            (0, e.insert)(
              p,
              (() => {
                var t = (0, e.memo)(() => !!u());
                return () => (t() ? r.t(`usage.dailyCost`) : r.t(`usage.dailyTokens`));
              })(),
            ),
            (0, e.insert)(
              f,
              (0, e.createComponent)(Qs, {
                ctx: r,
                get chart() {
                  return o().chart;
                },
                get mode() {
                  return t.mode;
                },
              }),
              null,
            ),
            i
          );
        })(),
        (() => {
          var t = js();
          return ((0, e.insert)(t, () => r.t(`usage.totals`)), t);
        })(),
        (() => {
          var t = Ns(),
            i = t.firstChild,
            a = i.firstChild,
            s = a.nextSibling,
            c = i.nextSibling,
            l = c.firstChild,
            u = l.nextSibling,
            d = c.nextSibling,
            f = d.firstChild,
            p = f.nextSibling,
            m = d.nextSibling,
            h = m.firstChild,
            g = h.nextSibling,
            _ = m.nextSibling.firstChild,
            v = _.nextSibling;
          return (
            (0, e.insert)(a, () => r.t(`usage.processedTokens`)),
            (0, e.insert)(s, () => R(o().tokens.processed)),
            (0, e.insert)(l, () => r.t(`usage.requests`)),
            (0, e.insert)(u, () => ce(o().requests)),
            (0, e.insert)(f, () => r.t(`usage.cachedInput`)),
            (0, e.insert)(p, () => R(o().tokens.cachedInput)),
            (0, e.insert)(h, () => r.t(`usage.uncachedInput`)),
            (0, e.insert)(g, () => R(o().tokens.uncachedInput)),
            (0, e.insert)(_, () => r.t(`usage.output`)),
            (0, e.insert)(v, () => R(o().tokens.output)),
            (0, e.insert)(
              t,
              (0, e.createComponent)(n.Show, {
                get when() {
                  return o().cacheSavingsUsd !== void 0;
                },
                get children() {
                  var t = Ms(),
                    n = t.firstChild,
                    i = n.nextSibling;
                  return (
                    (0, e.insert)(n, () => r.t(`usage.cacheSavings`)),
                    (0, e.insert)(i, () => L(o().cacheSavingsUsd ?? 0)),
                    t
                  );
                },
              }),
              null,
            ),
            t
          );
        })(),
        (() => {
          var t = js();
          return (
            (0, e.insert)(
              t,
              (() => {
                var t = (0, e.memo)(() => !!u());
                return () => (t() ? r.t(`usage.costByType`) : r.t(`usage.tokensByType`));
              })(),
            ),
            t
          );
        })(),
        (0, e.createComponent)(Xs, {
          ctx: r,
          get byType() {
            return o().byType;
          },
          get format() {
            return l().value;
          },
        }),
        (() => {
          var t = Ps(),
            o = t.firstChild;
          return (
            (0, e.insert)(t, () => r.t(`usage.breakdown`), o),
            (0, e.insert)(
              o,
              (0, e.createComponent)(n.For, {
                each: Gs,
                children: (t) =>
                  (() => {
                    var n = Bs();
                    return (
                      (n.$$click = () => a(t)),
                      (0, e.insert)(n, () => r.t(`usage.by.${t}`)),
                      (0, e.effect)(() => (0, e.setAttribute)(n, `aria-pressed`, i() === t)),
                      n
                    );
                  })(),
              }),
            ),
            t
          );
        })(),
        (() => {
          var t = Is(),
            a = t.firstChild,
            o = a.firstChild,
            c = o.firstChild.nextSibling,
            h = c.nextSibling,
            g = h.nextSibling,
            _ = g.nextSibling,
            v = a.nextSibling;
          return (
            (0, e.insert)(c, () => r.t(`usage.by.${i()}`)),
            (0, e.insert)(
              h,
              (() => {
                var t = (0, e.memo)(() => !!u());
                return () => (t() ? r.t(`view.cost`) : r.t(`view.tokens`));
              })(),
            ),
            (0, e.insert)(g, () => r.t(`usage.column.share`)),
            (0, e.insert)(
              _,
              (() => {
                var t = (0, e.memo)(() => !!u());
                return () => (t() ? r.t(`view.tokens`) : r.t(`view.cost`));
              })(),
            ),
            (0, e.insert)(
              o,
              (0, e.createComponent)(n.Show, {
                get when() {
                  return i() === `model`;
                },
                get children() {
                  var t = Fs();
                  return ((0, e.insert)(t, () => r.t(`usage.column.cache`)), t);
                },
              }),
              null,
            ),
            (0, e.insert)(
              v,
              (0, e.createComponent)(n.For, {
                get each() {
                  return s().slice(0, qs);
                },
                children: (t, a) =>
                  (() => {
                    var o = Ws(),
                      s = o.firstChild,
                      c = s.nextSibling,
                      h = c.firstChild,
                      g = c.nextSibling,
                      _ = g.nextSibling,
                      v = _.nextSibling;
                    return (
                      (o.$$click = () => {
                        i() === `model` && m(t.key);
                      }),
                      (0, e.insert)(s, () => a() + 1),
                      (0, e.insert)(
                        c,
                        (0, e.createComponent)(n.Show, {
                          get when() {
                            return t.color !== void 0;
                          },
                          get children() {
                            return [Vs(), ` `];
                          },
                        }),
                        h,
                      ),
                      (0, e.insert)(c, () => f(t), h),
                      (0, e.insert)(
                        c,
                        (0, e.createComponent)(n.Show, {
                          get when() {
                            return !t.priced;
                          },
                          get children() {
                            return [
                              ` `,
                              (() => {
                                var t = Hs();
                                return ((0, e.insert)(t, () => r.t(`usage.noPrice`)), t);
                              })(),
                            ];
                          },
                        }),
                        h,
                      ),
                      (0, e.insert)(
                        g,
                        (() => {
                          var n = (0, e.memo)(() => !(!u() || t.priced));
                          return () => (n() ? `—` : l().value(t.value));
                        })(),
                      ),
                      (0, e.insert)(_, () => z(t.share)),
                      (0, e.insert)(v, () => d(t)),
                      (0, e.insert)(
                        o,
                        (0, e.createComponent)(n.Show, {
                          get when() {
                            return i() === `model`;
                          },
                          get children() {
                            var n = Us();
                            return (
                              (0, e.insert)(
                                n,
                                (() => {
                                  var n = (0, e.memo)(() => !!t.cache);
                                  return () => (n() ? t.cache.text : `—`);
                                })(),
                                null,
                              ),
                              (0, e.insert)(n, () => (t.cache?.low ? ` ⚠` : ``), null),
                              (0, e.effect)(() =>
                                (0, e.className)(n, t.cache?.low ? `oq-warning` : void 0),
                              ),
                              n
                            );
                          },
                        }),
                        null,
                      ),
                      (0, e.effect)(
                        (n) => {
                          var r = i() === `model` ? `oq-click` : void 0,
                            a = t.color === void 0 ? void 0 : `oq-c${t.color}`,
                            s = `${p(t)}px`;
                          return (
                            r !== n.e && (0, e.className)(o, (n.e = r)),
                            a !== n.t && (0, e.className)(c, (n.t = a)),
                            s !== n.a && (0, e.setStyleProperty)(h, `width`, (n.a = s)),
                            n
                          );
                        },
                        { e: void 0, t: void 0, a: void 0 },
                      ),
                      o
                    );
                  })(),
              }),
            ),
            t
          );
        })(),
        (0, e.createComponent)(n.Show, {
          get when() {
            return o().unpricedShare > 0;
          },
          get children() {
            var t = Ls();
            return (
              (0, e.insert)(t, () => r.t(`usage.unpriced`, { share: z(o().unpricedShare) })), t
            );
          },
        }),
      ];
    },
  });
}
(0, e.delegateEvents)([`click`]);
var tc = `6.3.0`,
  nc = (0, e.template)(
    `<div class=oq-head><span role=group></span><span role=group></span><div class=oq-right><div class=oq-seg></div><div class=oq-seg>`,
  ),
  rc = (0, e.template)(`<button type=button>`),
  ic = (0, e.template)(`<div class=oq-between><input type=date><input type=date>`),
  ac = (0, e.template)(`<p class=oq-note>`),
  oc = (0, e.template)(`<div class=oq-window>`),
  sc = (0, e.template)(`<div class="oq-window oq-title-dates">`),
  cc = (0, e.template)(`<p class=oq-error>`),
  lc = [`cost`, `tokens`, `limits`],
  uc = [`all`, `session`, `tree`],
  dc = 3e4;
function fc(e) {
  let t = String(e.getMonth() + 1).padStart(2, `0`),
    n = String(e.getDate()).padStart(2, `0`);
  return `${e.getFullYear()}-${t}-${n}`;
}
function pc(t) {
  let { ctx: r, data: i } = t,
    a = new Date(),
    [o, s] = (0, n.createSignal)(t.view ?? `limits`),
    [c, l] = (0, n.createSignal)(`7d`),
    [u, d] = (0, n.createSignal)(t.scope ?? `all`),
    [f, p] = (0, n.createSignal)(fc(new Date(a.getFullYear(), a.getMonth(), 1))),
    [m, h] = (0, n.createSignal)(fc(a)),
    [g, _] = (0, n.createSignal)(),
    [v, y] = (0, n.createSignal)(),
    [b, x] = (0, n.createSignal)(Date.now()),
    [S, C] = (0, n.createSignal)(0),
    [w, T] = (0, n.createSignal)(!1),
    [E, O] = (0, n.createSignal)({ loading: !1 }),
    k = setInterval(() => x(Date.now()), dc);
  ((0, n.onCleanup)(() => clearInterval(k)),
    (0, n.createEffect)(() => {
      (0, n.onCleanup)(i.watch(t.directory(), t.sessionID()));
    }));
  let A = () => i.snapshot(t.directory(), t.sessionID()),
    j = () => Co(A()),
    M = () => i.failure(t.directory()),
    N = () => {
      let e = M();
      if (e)
        return e.kind === `unavailable`
          ? r.t(`window.unavailable`)
          : r.t(`window.error`, { message: e.message });
    },
    P = (0, n.createMemo)(
      () => {
        if (o() !== `limits`)
          return Ko({ range: c(), scope: u(), sessionID: t.sessionID(), from: f(), to: m() });
      },
      void 0,
      { equals: (e, t) => JSON.stringify(e) === JSON.stringify(t) },
    ),
    F = 0;
  ((0, n.createEffect)(() => {
    let e = P(),
      r = t.directory();
    if ((S(), !e)) return;
    let a = ++F,
      o = { range: (0, n.untrack)(c), scope: (0, n.untrack)(u) };
    (O((e) => ({ answered: e.answered, loading: !0 })),
      i.usage(e, r).then(
        (e) => {
          a === F && O({ answered: { report: e, ...o }, loading: !1 });
        },
        (e) => {
          a === F && O({ loading: !1, error: D(e) });
        },
      ));
  }),
    (0, n.onCleanup)(() => {
      F += 1;
    }));
  let ee = () => {
      if (o() === `limits`) {
        let e = A();
        return e ? Eo(e) : [];
      }
      let e = E().answered;
      return e ? Qo(e.report) : [];
    },
    te = () => {
      let e = o() === `limits` ? g() : v();
      return ee().some(([t]) => t === e) ? e : void 0;
    },
    ne = (e) => (o() === `limits` ? _(e) : y(e)),
    I = () => ee().find(([e]) => e === te())?.[1] ?? r.t(`provider.all`),
    re = (e) =>
      e.scope === `all`
        ? e.range === `between`
          ? (vo(e.report) ?? r.t(`range.between`))
          : r.t(`range.${e.range}`)
        : r.t(`scope.${e.scope}`),
    ie = () => {
      if (!(o() === `limits` || P()))
        return u() === `all` ? r.t(`range.badDates`) : r.t(`scope.needsSession`);
    },
    ae = (e) => {
      (l(e), o() === `limits` && s(`cost`));
    },
    oe = (e) => {
      (d(e), o() === `limits` && s(`cost`));
    },
    se = () => {
      (T(!0),
        o() !== `limits` && C((e) => e + 1),
        i.refresh(t.directory(), t.sessionID()).finally(() => T(!1)));
    },
    L = `${r.t(`window.title`)} v${tc}`,
    R = (() => {
      var t = nc(),
        i = t.firstChild,
        a = i.nextSibling,
        l = a.nextSibling,
        d = l.firstChild,
        f = d.nextSibling;
      return (
        (0, e.insert)(
          i,
          (0, e.createComponent)(r.ui.Menu, {
            trigger: `button`,
            icon: `chevron-down`,
            get label() {
              return I();
            },
            get items() {
              return [
                { label: r.t(`provider.all`), onSelect: () => ne(void 0) },
                { type: `separator` },
                ...ee().map(([e, t]) => ({ label: t, onSelect: () => ne(e) })),
              ];
            },
            placement: `bottom-start`,
          }),
        ),
        (0, e.insert)(
          a,
          (0, e.createComponent)(r.ui.Menu, {
            trigger: `button`,
            icon: `chevron-down`,
            get label() {
              return r.t(`scope.${u()}`);
            },
            get items() {
              return uc.map((e) => ({ label: r.t(`scope.${e}`), onSelect: () => oe(e) }));
            },
            placement: `bottom-start`,
          }),
        ),
        (0, e.insert)(
          d,
          (0, e.createComponent)(n.For, {
            each: Go,
            children: (t) =>
              (() => {
                var n = rc();
                return (
                  (n.$$click = () => ae(t)),
                  (0, e.insert)(n, () => r.t(`range.${t}`)),
                  (0, e.effect)(
                    (i) => {
                      var a = o() !== `limits` && c() === t,
                        s = u() !== `all`,
                        l = u() === `all` ? void 0 : r.t(`range.wholeSession`);
                      return (
                        a !== i.e && (0, e.setAttribute)(n, `aria-pressed`, (i.e = a)),
                        s !== i.t && (n.disabled = i.t = s),
                        l !== i.a && (0, e.setAttribute)(n, `title`, (i.a = l)),
                        i
                      );
                    },
                    { e: void 0, t: void 0, a: void 0 },
                  ),
                  n
                );
              })(),
          }),
        ),
        (0, e.insert)(
          f,
          (0, e.createComponent)(n.For, {
            each: lc,
            children: (t) =>
              (() => {
                var n = rc();
                return (
                  (n.$$click = () => s(t)),
                  (0, e.insert)(n, () => r.t(`view.${t}`)),
                  (0, e.effect)(() => (0, e.setAttribute)(n, `aria-pressed`, o() === t)),
                  n
                );
              })(),
          }),
        ),
        (0, e.insert)(
          l,
          (0, e.createComponent)(r.ui.Tooltip, {
            get value() {
              return r.t(`window.refresh`);
            },
            get children() {
              return (0, e.createComponent)(r.ui.IconButton, {
                icon: `refresh`,
                get label() {
                  return r.t(`window.refresh`);
                },
                get busy() {
                  return w() || (o() !== `limits` && E().loading);
                },
                onClick: se,
              });
            },
          }),
          null,
        ),
        (0, e.effect)(
          (t) => {
            var n = r.t(`provider.filter`),
              o = r.t(`scope.label`);
            return (
              n !== t.e && (0, e.setAttribute)(i, `aria-label`, (t.e = n)),
              o !== t.t && (0, e.setAttribute)(a, `aria-label`, (t.t = o)),
              t
            );
          },
          { e: void 0, t: void 0 },
        ),
        t
      );
    })(),
    [ce, z] = (0, n.createSignal)(),
    [le, ue] = (0, n.createSignal)();
  (0, n.createEffect)(() => {
    let e = le();
    if (!e) return;
    let t = () =>
        e.closest(`[data-slot="dialog-content"]`)?.querySelector(`[data-slot="dialog-header"]`),
      r = t();
    if (r) return z(r);
    let i = requestAnimationFrame(() => z(t() ?? null));
    (0, n.onCleanup)(() => cancelAnimationFrame(i));
  });
  let de = () => o() !== `limits` && u() === `all` && c() === `between`,
    fe = () =>
      (() => {
        var t = ic(),
          n = t.firstChild,
          i = n.nextSibling;
        return (
          (0, e.insert)(t, () => r.t(`range.from`), n),
          n.addEventListener(`change`, (e) => p(e.currentTarget.value)),
          (0, e.insert)(t, () => r.t(`range.to`), i),
          i.addEventListener(`change`, (e) => h(e.currentTarget.value)),
          (0, e.effect)(
            (t) => {
              var a = r.t(`range.from`),
                o = r.t(`range.to`);
              return (
                a !== t.e && (0, e.setAttribute)(n, `aria-label`, (t.e = a)),
                o !== t.t && (0, e.setAttribute)(i, `aria-label`, (t.t = o)),
                t
              );
            },
            { e: void 0, t: void 0 },
          ),
          (0, e.effect)(() => (n.value = f())),
          (0, e.effect)(() => (i.value = m())),
          t
        );
      })();
  return (0, e.createComponent)(r.ui.Dialog, {
    title: L,
    size: `x-large`,
    get children() {
      var t = oc();
      return (
        (0, e.use)(ue, t),
        (0, e.insert)(t, R, null),
        (0, e.insert)(
          t,
          (0, e.createComponent)(n.Show, {
            get when() {
              return de();
            },
            get children() {
              return (0, e.createComponent)(n.Switch, {
                get children() {
                  return [
                    (0, e.createComponent)(n.Match, {
                      get when() {
                        return ce();
                      },
                      children: (t) =>
                        (0, e.createComponent)(e.Portal, {
                          get mount() {
                            return t();
                          },
                          ref: (e) => e.classList.add(`oq-title-slot`),
                          get children() {
                            var t = sc();
                            return (
                              (0, e.insert)(t, fe),
                              (0, e.effect)(() =>
                                (0, e.setAttribute)(t, `data-mode`, r.appearance.mode()),
                              ),
                              t
                            );
                          },
                        }),
                    }),
                    (0, e.createComponent)(n.Match, {
                      get when() {
                        return ce() === null;
                      },
                      get children() {
                        return fe();
                      },
                    }),
                  ];
                },
              });
            },
          }),
          null,
        ),
        (0, e.insert)(
          t,
          (0, e.createComponent)(n.Show, {
            get when() {
              return N();
            },
            children: (t) =>
              (() => {
                var n = cc();
                return ((0, e.insert)(n, t), n);
              })(),
          }),
          null,
        ),
        (0, e.insert)(
          t,
          (0, e.createComponent)(n.Switch, {
            get children() {
              return [
                (0, e.createComponent)(n.Match, {
                  get when() {
                    return o() === `limits`;
                  },
                  get children() {
                    return (0, e.createComponent)(n.Show, {
                      get when() {
                        return A();
                      },
                      get fallback() {
                        return (0, e.createComponent)(n.Show, {
                          get when() {
                            return !M();
                          },
                          get children() {
                            return [
                              (0, e.createComponent)(r.ui.Loader, { size: `large` }),
                              (() => {
                                var t = ac();
                                return ((0, e.insert)(t, () => r.t(`window.loading`)), t);
                              })(),
                            ];
                          },
                        });
                      },
                      children: (t) =>
                        (0, e.createComponent)(Wo, {
                          ctx: r,
                          get snapshot() {
                            return t();
                          },
                          get display() {
                            return j();
                          },
                          get nowMs() {
                            return b();
                          },
                          get providerId() {
                            return te();
                          },
                        }),
                    });
                  },
                }),
                (0, e.createComponent)(n.Match, {
                  get when() {
                    return ie();
                  },
                  children: (t) =>
                    (() => {
                      var n = ac();
                      return ((0, e.insert)(n, t), n);
                    })(),
                }),
                (0, e.createComponent)(n.Match, {
                  get when() {
                    return E().error;
                  },
                  children: (t) =>
                    (() => {
                      var n = cc();
                      return ((0, e.insert)(n, () => r.t(`usage.error`, { message: t() })), n);
                    })(),
                }),
                (0, e.createComponent)(n.Match, {
                  get when() {
                    return E().answered;
                  },
                  children: (t) =>
                    (0, e.createComponent)(ec, {
                      ctx: r,
                      get report() {
                        return t().report;
                      },
                      get mode() {
                        return o() === `tokens` ? `tokens` : `cost`;
                      },
                      get providerId() {
                        return te();
                      },
                      get rangeLabel() {
                        return re(t());
                      },
                    }),
                }),
                (0, e.createComponent)(n.Match, {
                  get when() {
                    return E().loading;
                  },
                  get children() {
                    return [
                      (0, e.createComponent)(r.ui.Loader, { size: `large` }),
                      (() => {
                        var t = ac();
                        return ((0, e.insert)(t, () => r.t(`usage.loading`)), t);
                      })(),
                    ];
                  },
                }),
              ];
            },
          }),
          null,
        ),
        (0, e.effect)(() => (0, e.setAttribute)(t, `data-mode`, r.appearance.mode())),
        t
      );
    },
  });
}
(0, e.delegateEvents)([`click`]);
var mc = `quota`,
  hc = 2,
  gc = 6e4,
  _c = { open: !0 };
function $(e, t, n) {
  if (t)
    try {
      e.add(t, n);
    } catch (e) {
      console.warn(`[opencode-quota] OpenCode did not take a GUI item: ${String(e)}`);
    }
}
function vc(e) {
  let [t, r] = (0, n.createSignal)(),
    i = !1,
    a = () => {
      try {
        let [t, n] = e.storage.memory(`sidebar`, { initial: { ..._c } });
        r({ value: t, update: (e) => n((t) => void e(t)) });
      } catch {
        let [e, t] = (0, n.createSignal)({ ..._c });
        r({
          get value() {
            return e();
          },
          update(n) {
            let r = { ...e() };
            (n(r), t(r));
          },
        });
      }
    };
  return {
    load: () => {
      if (!i) {
        i = !0;
        try {
          let { Schema: t } = require("effect"),
            n = t.Struct({ open: t.Boolean }),
            i = e.storage.store(`sidebar`, { schema: n, initial: { ..._c } });
          r(i);
        } catch {
          a();
        }
      }
    },
    open: () => t()?.value?.open ?? _c.open,
    set(e) {
      t()?.update((t) => {
        Object.assign(t, e);
      });
    },
  };
}
var yc = t.Plugin.define({
  i18n: { en: N },
  setup(r) {
    let i = (e) => (e?.server.builtin ? e.directory : void 0),
      a = (e) => (e?.server.builtin ? e.id : void 0),
      o = () => i(r.sessions.current()),
      s = () => a(r.sessions.current()),
      c,
      [l, u] = (0, n.createSignal)(),
      d = (e) => La(e, l()),
      f = M({ client: () => r.client, directory: o, onSnapshot: (e, t) => c?.receive(e, t) });
    ((c = oo(r, f, d)),
      (0, n.createEffect)(() => {
        (0, n.onCleanup)(f.watch(o(), s()));
      }));
    let [p, m] = (0, n.createSignal)(Date.now()),
      h = setInterval(() => m(Date.now()), gc);
    (0, n.onCleanup)(() => clearInterval(h));
    let g = (e) => f.snapshot(i(e), a(e)),
      _ = () => f.snapshot(o(), s()),
      v = (0, n.createMemo)(() => d(_())),
      y = () => r.t(`panel.notChecked`),
      b = (t) => {
        r.dialogs.open(() =>
          t
            ? (0, e.createComponent)(pc, {
                ctx: r,
                data: f,
                directory: () => i(t),
                sessionID: () => a(t),
                view: `cost`,
                scope: `session`,
              })
            : (0, e.createComponent)(pc, { ctx: r, data: f, directory: o, sessionID: s }),
        );
      };
    (r.add(t.Style, Ia),
      r.add(t.Command, () => ({
        id: `quota`,
        title: r.t(`command.quota`),
        description: r.t(`command.quota.description`),
        keywords: `usage limits tokens cost`,
        featured: !0,
        run: () => b(),
      })));
    let x = `${r.id}:${mc}`,
      S = vc(r),
      C,
      w = () => {
        let e = r.t(`panel.tab`);
        return (C?.title !== e && (C = { id: mc, title: e, pinned: !0 }), C);
      },
      T = t.Panel ? xa(r, mc) : void 0;
    ($(r, t.Panel, {
      id: mc,
      region: `side`,
      ...(T ? { width: `narrow` } : {}),
      list: (e) => (e.session.server.builtin && d(g(e.session)).sidebar.show ? [w()] : []),
      render: (t) => (
        (0, n.createEffect)(() => {
          (0, n.onCleanup)(f.watch(i(t.session), a(t.session)));
        }),
        S.load(),
        (0, e.createComponent)(zn, {
          ctx: r,
          snapshot: () => g(t.session),
          settings: () => d(g(t.session)),
          get open() {
            return S.open;
          },
          setOpen: (e) => S.set({ open: e }),
        })
      ),
    }),
      t.Panel && Sa(r, x, T),
      $(r, t.MenuItem, () => {
        if (!v().sidebar.show) return;
        let e = r.sessions.current(),
          t = e && r.layout?.state(x, e),
          n = t !== void 0 && t !== `closed`;
        return {
          menu: `session.panel`,
          id: mc,
          title: r.t(`panel.tab`),
          icon: `status`,
          ...(n ? { opened: !0 } : {}),
          run: () => {
            let e = r.sessions.current();
            e && r.layout.open(x, e);
          },
        };
      }),
      $(r, t.TitlebarItem, () => {
        let e = _(),
          t = v();
        if (!e || !t.collapsed.show) return;
        let n = an(e, t, `collapsed`, p());
        if (n.length === 0) return;
        let i = n
            .slice(0, hc)
            .map((e) => cn(e, y()))
            .join(` · `),
          a = n.length - hc,
          o = a > 0 ? r.t(`titlebar.more`, { text: i, count: a }) : i,
          s = n.some((e) => e.error !== void 0 || e.row?.level === `low`);
        return {
          id: `quota`,
          label: o,
          title: r.t(`titlebar.title`, { text: o }),
          icon: s ? `warning` : `window-analytics`,
          run: () => b(),
        };
      }),
      $(r, t.ComposerPill, {
        id: `quota`,
        show(e) {
          let t = g(e.session);
          if (!t) return;
          let n = d(t);
          if (!un(n)) return;
          let i = sn(t, n, p());
          if (!i) return;
          let a = mn(i);
          return {
            label: cn(i, y(), !0),
            icon: `status`,
            ...(a ? { tone: a } : {}),
            title: r.t(`composer.title`),
            run: () => b(),
          };
        },
      }),
      $(r, t.Slot, {
        at: `window.bottom`,
        render: () => {
          let t = () => {
            let e = r.sessions.current(),
              t = e !== void 0 && r.layout?.state(x, e) === `visible`;
            return _() !== void 0 && ln(v(), { home: e === void 0, panelOnScreen: t });
          };
          return (0, e.createComponent)(n.Show, {
            get when() {
              return t();
            },
            get children() {
              return (0, e.createComponent)(Fa, {
                ctx: r,
                snapshot: _,
                settings: v,
                openWindow: () => b(),
              });
            },
          });
        },
      }),
      $(r, t.Slot, {
        at: `session.location.menu`,
        render: (t) =>
          (0, e.createComponent)(n.Show, {
            get when() {
              return t.session.server.builtin;
            },
            get children() {
              return (0, e.createComponent)(r.ui.Button, {
                variant: `ghost`,
                onClick: () => b(t.session),
                get children() {
                  return r.t(`menu.sessionUsage`);
                },
              });
            },
          }),
      }));
    let E = xi(f);
    $(r, t.SettingsPage, () => ({
      id: Y,
      title: r.t(`settings.title`),
      icon: `status`,
      entries: Ci(r),
      render: (t) =>
        (0, e.createComponent)(wi, {
          ctx: r,
          data: f,
          state: E,
          directory: o,
          sessionID: s,
          get panel() {
            return { open: S.open, set: (e) => S.set({ open: e }), load: S.load };
          },
          setPreview: u,
          get target() {
            return t.target;
          },
        }),
    }));
  },
});
exports.default = yc;
