import { readFile } from "node:fs/promises";
import http from "node:http";
import { displaySettings } from './display-settings.mjs';
import { companionStatus } from './companion-status.mjs';
import { createGitHub } from './github.mjs';
import { createClockodo } from './clockodo.mjs';
import { createSources } from './sources.mjs';
import { createGitHubWidgets } from './github-widgets.mjs';
import { createHarnessWidgets } from './harness-widgets.mjs';
import { createSystemMonitor } from './system-monitor.mjs';
import path from "node:path";
import { fileURLToPath } from "node:url";

import { AppServerClient } from "./app-server-client.mjs";
import {
  defaultAccountsDirectory,
  defaultCodexHome,
  discoverAccountProfiles,
} from "./account-registry.mjs";
import { BleHelperSupervisor } from "./ble-helper-supervisor.mjs";
import { toDevicePayload } from "./device-payload.mjs";
import { buildDeviceJsonResponse } from "./device-response.mjs";
import {
  defaultStateDirectory,
  loadOrCreateHostIdentity,
} from "./host-identity.mjs";
import {
  MDNS_SERVICE_TYPE,
  startMdnsAdvertiser,
} from "./mdns-advertiser.mjs";
import { MultiAccountMeter } from "./multi-account-meter.mjs";
import { claudeAccount, pollClaude, currentClaude } from './claude-usage.mjs';
import { readUsage } from "./read-usage.mjs";
import { normalizePlanLabelOverride } from "./plan-label.mjs";
import {
  DEFAULT_POLL_INTERVAL_MS,
  nextPollSchedule,
  validatePollInterval,
} from "./poll-schedule.mjs";
import {
  createNonceRegistry,
  deviceRequestAllowed,
  authenticatedDisplayRelease,
  isAllowedLoopbackHost,
  isLoopbackAddress,
  localRequestAllowed,
} from "./request-access.mjs";
import { resolveCodexCommand } from "./resolve-codex.mjs";
import { acquireSingleInstanceLock } from "./single-instance-lock.mjs";
import {
  resolveTransportBind,
  transportCapabilities,
} from "./transport-options.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(here, "..");
const publicRoot = path.join(packageRoot, "public");

function readOption(name, fallback) {
  const prefix = `--${name}=`;
  const argument = process.argv.slice(2).find((item) => item.startsWith(prefix));
  return argument ? argument.slice(prefix.length) : fallback;
}

const requestedBind = readOption(
  "bind",
  process.env.METER_BIND ?? "127.0.0.1",
);
const port = Number(readOption("port", process.env.METER_PORT ?? "8787"));
const pollIntervalMs = Number(
  readOption(
    "interval-ms",
    process.env.METER_INTERVAL_MS ?? String(DEFAULT_POLL_INTERVAL_MS),
  ),
);
const transport = transportCapabilities(
  readOption("transport", process.env.METER_TRANSPORT ?? "wifi"),
);
const ownerAuthOnly = process.argv.includes("--owner-auth-only", 2);
const planLabelOverride = normalizePlanLabelOverride(
  readOption("plan-label", process.env.METER_PLAN_LABEL ?? null),
);
const bind = resolveTransportBind(transport.mode, requestedBind);
const defaultBlePython = path.join(
  packageRoot,
  ".runtime",
  "ble-venv",
  process.platform === "win32" ? "Scripts" : "bin",
  process.platform === "win32" ? "python.exe" : "python",
);
const blePython = readOption(
  "ble-python",
  process.env.METER_BLE_PYTHON ?? defaultBlePython,
);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`Invalid port: ${port}`);
}
validatePollInterval(pollIntervalMs);

const state = {
  status: "starting",
  snapshot: null,
  accounts: [],
  explicitProfiles: false,
  ignoredProfileIds: [],
  invalidProfileIds: [],
  lastError: null,
  lastPollAt: null,
  nextPollAt: null,
  pollIntervalMs,
  consecutiveFailures: 0,
  lastPollDelayMs: null,
};
let pollPromise = null;
let timer = null;
let shuttingDown = false;
let mdnsAdvertiser = null;
let bleSupervisor = null;
const nonceRegistry = createNonceRegistry();
const authenticatedWifiPeers = new Map();

const wifiTransportState = {
  enabled: transport.wifi,
  state: transport.wifi ? "starting" : "disabled",
  bind,
  mdns: "disabled",
  lastAuthenticatedAt: null,
  lastAuthenticatedRemoteAddress: null,
};

function transportDiagnostics() {
  return {
    mode: transport.mode,
    wifi: { ...wifiTransportState },
    ble: bleSupervisor
      ? bleSupervisor.getStatus()
      : {
          enabled: transport.ble,
          state: transport.ble ? "starting" : "disabled",
        },
  };
}

const stateDirectory = defaultStateDirectory();
// shortcut: POSIX managers serialize managed launches; add a state lock if manual launches must share state across ports.
const daemonLock = process.platform === "win32"
  ? await acquireSingleInstanceLock({ stateDirectory })
  : null;
const identity = await loadOrCreateHostIdentity({ stateDirectory });
const companion = companionStatus();
let codexCommand;
let claude = { status: 'not-installed' };
let lastClaudeOwner;
const accountsDirectory = defaultAccountsDirectory({ stateDirectory });
const accountMeter = new MultiAccountMeter({
  discoverProfiles: async () => {
    codexCommand = await resolveCodexCommand().catch(() => null);
    if (!codexCommand) return { profiles: [], invalidProfileIds: [], ignoredProfileIds: [], explicit: false };
    return discoverAccountProfiles({ accountsDirectory, fallbackCodexHome: defaultCodexHome() });
  },
  createClient: (profile) => new AppServerClient({
    command: codexCommand,
    env: profile.inheritEnvironment ? {} : { CODEX_HOME: profile.codexHome },
    unsetEnv: profile.inheritEnvironment && !ownerAuthOnly
      ? []
      : ["OPENAI_API_KEY", "CODEX_API_KEY", "CODEX_ACCESS_TOKEN"],
  }),
  readUsage: async (client, {observeOwner}) => {
    // A long-lived CLI can retain the previous login. Start each observation in a fresh client.
    try {
      if (!client.process) await client.start();
      const sample = await readUsage(client, { verifyOwner: true, observeOwner });
      await client.stop();
      await client.start();
      const current = (await client.request('account/read', {refreshToken:false})).account;
      if (current?.email !== sample.account.email || current.type !== sample.account.type) throw new Error('Codex owner changed');
      return sample;
    }
    finally { await client.stop(); }
  },
  invalidate: () => { const live = accountMeter.getState(); state.accounts = live.accounts; state.snapshot = live.snapshot; },
  pollIntervalMs,
});

function serviceState() {
  const provider = currentClaude(claude);
  return {
    status: provider.status === 'ok' ? 'ok' : !state.snapshot && provider.status === 'stale' ? 'stale' : state.status,
    ownerAuthOnly,
    providers: { claude: provider.status, codex: codexCommand ? state.status : 'not-installed' },
    lastPollAt: state.lastPollAt,
    nextPollAt: state.nextPollAt,
    pollIntervalMs: state.pollIntervalMs,
    consecutiveFailures: state.consecutiveFailures,
    lastPollDelayMs: state.lastPollDelayMs,
    lastError: state.lastError,
    accountCount: state.accounts.length + Number(claude.status !== 'not-installed'),
    explicitProfiles: state.explicitProfiles,
    ignoredProfileIds: state.ignoredProfileIds,
    invalidProfileIds: state.invalidProfileIds,
    transports: transportDiagnostics(),
  };
}

function devicePayload(byteLimit) {
  const displayAccounts = state.accounts.filter(a => a.connected);
  const liveClaude = currentClaude(claude);
  const displayClaude = ['ok','stale','waiting'].includes(liveClaude.status) ? liveClaude : { status:'not-installed' };
  const compatibleAccount = state.accounts.find(
    (account) => account.usage === state.snapshot,
  );
  return toDevicePayload(state.snapshot, {
    ...serviceState(),
    status: compatibleAccount?.status ?? state.status,
  }, Date.now(), {
    planLabel: planLabelOverride,
    accounts: displayAccounts,
    claude: displayClaude,
    byteLimit,
  });
}

async function poll() {
  if (pollPromise) return pollPromise;

  pollPromise = (async () => {
    state.status = state.snapshot ? "refreshing" : "starting";
    state.lastPollAt = new Date().toISOString();
    const checkClaude = pollClaude(undefined, undefined, owner => {
      if (lastClaudeOwner !== owner) claude = {status:'waiting'};
      lastClaudeOwner = owner;
    })
      .then(result => { claude = result; }, () => { claude = { status: 'unavailable' }; });
    try {
      const meterState = await accountMeter.poll();
      state.snapshot = meterState.snapshot;
      state.accounts = meterState.accounts;
      state.explicitProfiles = meterState.explicitProfiles;
      state.ignoredProfileIds = meterState.ignoredProfileIds;
      state.invalidProfileIds = meterState.invalidProfileIds;
      state.status = meterState.status;
      const failedAccount = meterState.accounts.find((account) => account.lastError);
      state.lastError = failedAccount
        ? `${failedAccount.id}: ${failedAccount.lastError}`
        : null;
      state.consecutiveFailures = state.status === "error"
        ? state.consecutiveFailures + 1
        : 0;
    } catch (error) {
      state.snapshot = null;
      state.accounts = [];
      state.status = "error";
      state.lastError = 'Codex discovery unavailable';
      state.consecutiveFailures += 1;
    } finally {
      await checkClaude;
      const schedule = nextPollSchedule({
        baseIntervalMs: pollIntervalMs,
        // Account failures have independent backoff. Keep the global discovery
        // and round-robin scheduler running at the configured total cadence.
        succeeded: true,
        consecutiveFailures: state.consecutiveFailures,
      });
      state.lastPollDelayMs = schedule.delayMs;
      state.nextPollAt = schedule.nextPollAt;
      pollPromise = null;
      if (!shuttingDown) {
        timer = setTimeout(() => {
          timer = null;
          void poll();
        }, schedule.delayMs);
      }
    }
  })();

  return pollPromise;
}

function jsonBody(value) {
  return Buffer.from(`${JSON.stringify(value)}\n`);
}

function sendJsonBuffer(response, statusCode, body, extraHeaders = {}) {
  response.writeHead(statusCode, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  response.end(body);
}

function sendJson(response, statusCode, value) {
  sendJsonBuffer(response, statusCode, jsonBody(value));
}

function sendDeviceJson(
  response,
  statusCode,
  value,
  { nonce, remote, headers = {} },
) {
  const deviceResponse = buildDeviceJsonResponse({
    statusCode,
    value,
    nonce,
    pairingToken: identity.pairingToken,
    remote,
    headers,
  });
  sendJsonBuffer(
    response,
    statusCode,
    deviceResponse.body,
    deviceResponse.headers,
  );
}

function sendLocalOnly(response) {
  sendJson(response, 403, { error: "local_only" });
}

function sendUnauthorized(response, context) {
  sendDeviceJson(response, 401, { error: "unauthorized" }, {
    ...context,
    headers: {
      "WWW-Authenticate": 'Meter-HMAC realm="codex-meter"',
    },
  });
}

async function sendStatic(response, fileName, contentType) {
  try {
    const body = await readFile(path.join(publicRoot, fileName));
    if (fileName === 'tiles.webp' && (!body.length || body.length > 256 * 1024)) throw new Error('asset_size');
    response.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      "Content-Type": contentType,
      "Content-Length": body.length,
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end();
  }
}

const gitTiles = createGitHubWidgets();
const clockodo = createClockodo({path:path.join(stateDirectory,'clockodo.json')});
const sources = createSources({stateDirectory});
const harness = createHarnessWidgets({stateDirectory});
const monitor = createSystemMonitor();
const github = createGitHub({path: path.join(stateDirectory, 'github.json')});
const panels = displaySettings(identity.pairingToken, Date.now, github, (g, pages) => {
    const result = {};
    // Keep optional data sources independent of quota delivery.
    for (const read of [
      () => {
        const credential = g.authenticated ? github.credential() : undefined;
        const ready = ['connected','cached'].includes(g.state) && (!g.authenticated || credential);
        return gitTiles.snapshot(ready ? g.login : '', pages, credential);
      },
      () => /[AFBRPSHMCT]/.test(pages) ? harness.snapshot({accounts:state.accounts,snapshot:state.snapshot,claude:currentClaude(claude)},pages) : {},
      () => pages.includes('z') ? {z:monitor.snapshot()} : {},
      () => clockodo.snapshot(pages),
      () => sources.snapshot(pages),
    ]) {
      try { Object.assign(result,read()); } catch { /* Missing tiles render as unavailable. */ }
    }
    return result;
  }, sources.availableKeys, sources.metrics);
const server = http.createServer(async (request, response) => {
  let url;
  try {
    url = new URL(request.url ?? "/", "http://localhost");
  } catch {
    sendJson(response, 400, { error: "bad_request" });
    return;
  }
  const remoteAddress = request.socket.remoteAddress;
  const isLoopback = isLoopbackAddress(remoteAddress);
  const isTrustedLocalRequest = localRequestAllowed({
    remoteAddress,
    host: request.headers.host,
    origin: request.headers.origin,
  });

  if (url.pathname === "/api/device" && request.method !== "GET") {
    sendDeviceJson(response, 405, { error: "method_not_allowed" }, {
      nonce: request.headers["x-meter-nonce"],
      remote: !isLoopback,
      headers: { Allow: "GET" },
    });
    return;
  }

  if (url.pathname === "/api/device" && url.search !== "") {
    sendDeviceJson(response, 400, { error: "query_not_allowed" }, {
      nonce: request.headers["x-meter-nonce"],
      remote: !isLoopback,
    });
    return;
  }

  if (['/api/display-settings','/api/companion/check','/api/clockodo','/api/github','/api/sources'].includes(url.pathname) && request.method === 'POST') {
    // Buttons submit same-origin requests. A site on another loopback port is not the dashboard.
    if (!isTrustedLocalRequest || request.headers.origin !== `http://${request.headers.host}` ||
        request.headers['x-meter-dashboard'] !== '1') return sendLocalOnly(response);
    if (url.pathname === '/api/github') {
      const action = url.searchParams.get('action');
      if (!['gh-connect','gh-off'].includes(action) || !github.action(action)) return sendJson(response,400,{});
      gitTiles.snapshot('', '', undefined);
      return sendJson(response,202,{accepted:true});
    }
    if (url.pathname === '/api/sources') {
      if (url.search || request.headers['content-type'] !== 'application/json' ||
          !(Number(request.headers['content-length']) <= 16384)) return sendJson(response,400,{});
      try {
        let body = '';
        for await (const chunk of request.setEncoding('utf8')) body += chunk;
        const input = JSON.parse(body);
        if (input.action) return sendJson(response,200,await sources.metric(input));
        if (!await sources.change(input)) return sendJson(response,422,{});
        return sendJson(response,200,{sources:sources.status()});
      } catch { return sendJson(response,400,{}); }
    }
    if (url.pathname === '/api/clockodo') {
      if (url.search || request.headers['content-type'] !== 'application/json' ||
          !(Number(request.headers['content-length']) <= 2048)) return sendJson(response,400,{});
      try {
        let body = '';
        for await (const chunk of request.setEncoding('utf8')) body += chunk;
        const input = JSON.parse(body);
        if (input.disconnect === true) clockodo.disconnect();
        else if (!await clockodo.connect(input.email,input.apiKey)) return sendJson(response,422,{});
        return sendJson(response,200,{clockodo:clockodo.status()});
      } catch { return sendJson(response,400,{}); }
    }
    const status = url.pathname === '/api/companion/check'
      ? (url.search ? 400 : companion.check())
      : panels.enqueue(url.searchParams.get('id'), url.searchParams.get('action') ?? '');
    return sendJson(response, status, {accepted:status === 202});
  }
  if (request.method !== "GET") {
    response.writeHead(405, { Allow: "GET" });
    response.end();
    return;
  }

  if (url.pathname === "/api/device") {
    const nonce = request.headers["x-meter-nonce"];
    if (
      !deviceRequestAllowed({
        remoteAddress,
        host: request.headers.host,
        origin: request.headers.origin,
        authorization: request.headers.authorization,
        nonce,
        pairingToken: identity.pairingToken,
        consumeNonce: (value) => nonceRegistry.consume(value),
      })
    ) {
      sendUnauthorized(response, {
        nonce,
        remote: !isLoopback,
      });
      return;
    }
    let panelHeaders;
    if (!isLoopback && wifiTransportState.enabled) {
      const release = authenticatedDisplayRelease({ nonce, pairingToken: identity.pairingToken,
        release: request.headers['x-meter-release'], proof: request.headers['x-meter-release-proof'] });
      if (release) companion.observe(release);
      const reportHeader = ['x-meter-settings-v6','x-meter-settings-v5','x-meter-settings-v4','x-meter-settings-v3','x-meter-settings-v2','x-meter-settings'].find(name => Object.hasOwn(request.headers,name));
      const v7 = reportHeader === 'x-meter-settings-v6' && request.headers['x-meter-settings-v7-proof'];
      const v8 = reportHeader === 'x-meter-settings-v6' && request.headers['x-meter-settings-v8-proof'];
      const v9 = reportHeader === 'x-meter-settings-v6' && request.headers['x-meter-settings-v9-proof'];
      const v10 = reportHeader === 'x-meter-settings-v6' && request.headers['x-meter-settings-v10-proof'];
      const suffix = v10 ? '|9' : v9 ? '|8' : v8 ? '|7' : v7 ? '|6' : '';
      panelHeaders = panels.report(nonce, suffix ? request.headers[reportHeader]+suffix : request.headers[reportHeader],
        v10 || v9 || v8 || v7 || request.headers[`${reportHeader}-proof`], remoteAddress, release);
      wifiTransportState.lastAuthenticatedAt = new Date().toISOString();
      wifiTransportState.lastAuthenticatedRemoteAddress = remoteAddress;
      authenticatedWifiPeers.delete(remoteAddress);
      authenticatedWifiPeers.set(remoteAddress, wifiTransportState.lastAuthenticatedAt);
      if (authenticatedWifiPeers.size > 16) authenticatedWifiPeers.delete(authenticatedWifiPeers.keys().next().value);
    }
    // A discovered account list remains useful even when every account is
    // awaiting authentication or has no renderable quota yet. New firmware can
    // show those identities/states; legacy firmware safely rejects no-data v1.
    const statusCode = state.snapshot || state.accounts.length > 0 || claude.status !== 'not-installed' || state.nextPollAt ? 200 : 503;
    let payload;
    try {
      payload = devicePayload(request.headers['x-meter-capacity'] === '4095' ? 4095 : undefined);
    } catch (error) {
      const value = { v: 1, status: "error", error: error.message };
      if (isTrustedLocalRequest) {
        sendJson(response, 503, value);
      } else {
        sendDeviceJson(response, 503, value, {
          nonce,
          remote: !isLoopback,
        });
      }
      return;
    }
    if (isTrustedLocalRequest) {
      sendJson(response, statusCode, payload);
    } else {
      sendDeviceJson(response, statusCode, payload, {
        nonce,
        remote: !isLoopback,
        headers: panelHeaders,
      });
    }
    return;
  }

  if (url.pathname === "/healthz") {
    const status = serviceState().status;
    const details = isTrustedLocalRequest ? companion.snapshot() : null;
    const degraded = details?.issues.some(code => ['MANAGED_INSTALLATION_CONFLICT','UPDATE_FAILED'].includes(code));
    sendJson(response, status === "error" ? 503 : 200, {
      v: 1,
      release: process.env.METER_COMPANION_RELEASE ?? null,
      status: degraded && status !== 'error' ? 'degraded' : status,
      ...(details && { ...details, providerStatus:status }),
      transport: {
        mode: transport.mode,
        wifi: wifiTransportState.state,
        ble: bleSupervisor?.getStatus().state ??
          (transport.ble ? "starting" : "disabled"),
      },
    });
    return;
  }

  if (!isLoopback || !isTrustedLocalRequest) {
    sendLocalOnly(response);
    return;
  }

  if (url.pathname === "/api/usage") {
    const provider = currentClaude(claude);
    sendJson(response, state.snapshot || provider.windows ? 200 : 503, {
      service: serviceState(),
      usage: state.snapshot,
      accounts: provider.status === 'not-installed' ? state.accounts : [...state.accounts, claudeAccount(provider)],
    });
    return;
  }

  if (url.pathname === "/api/transports") {
    const diagnostics = transportDiagnostics();
    diagnostics.wifi.authenticatedPeers = [...authenticatedWifiPeers].reverse().map(([address, at]) => ({ address, at }));
    sendJson(response, 200, {
      v: 1,
      ...diagnostics,
    });
    return;
  }

  if (url.pathname === "/api/host") {
    sendJson(response, 200, {
      v: 2,
      hostId: identity.hostId,
      pairingToken: identity.pairingToken,
      devicePath: "/api/device",
      auth: "hmac-sha256",
      mdnsService: MDNS_SERVICE_TYPE,
      planLabel: toDevicePayload(
        state.snapshot,
        serviceState(),
        Date.now(),
        { planLabel: planLabelOverride },
      ).planLabel,
    });
    return;
  }

  if (url.pathname === '/api/display-settings') {
    const {state,login,code,authenticated} = github.snapshot();
    return sendJson(response,200,{devices:panels.list(),companion:companion.snapshot(),sources:sources.status(),grafanaMetrics:sources.metrics(),clockodo:clockodo.status(),github:{state,login,code,authenticated}});
  }
  if (url.pathname === '/tiles.webp') {
    if (request.headers['transfer-encoding'] || Number(request.headers['content-length'] || 0) !== 0) {
      return sendJson(response, 400, { error: 'bad_request' });
    }
    return sendStatic(response, 'tiles.webp', 'image/webp');
  }
  if (url.pathname === '/settings') return sendStatic(response, 'settings.html', 'text/html; charset=utf-8');
  if (url.pathname === '/settings.js') return sendStatic(response, 'settings.js', 'text/javascript; charset=utf-8');
  if (url.pathname === "/app.js") {
    await sendStatic(response, "app.js", "text/javascript; charset=utf-8");
    return;
  }
  if (url.pathname === "/styles.css") {
    await sendStatic(response, "styles.css", "text/css; charset=utf-8");
    return;
  }
  if (url.pathname === "/" || url.pathname === "/index.html") {
    await sendStatic(response, "index.html", "text/html; charset=utf-8");
    return;
  }

  response.writeHead(404);
  response.end();
});

async function shutdown() {
  shuttingDown = true;
  if (timer) clearTimeout(timer);
  if (bleSupervisor) await bleSupervisor.stop();
  if (mdnsAdvertiser) await mdnsAdvertiser.stop();
  await new Promise((resolve) => server.close(resolve));
  await harness.flush();
  await accountMeter.stop();
  await daemonLock?.release();
}

process.once("SIGINT", () => {
  shutdown().finally(() => process.exit(0));
});
process.once("SIGTERM", () => {
  shutdown().finally(() => process.exit(0));
});
if (process.connected) process.once('disconnect', () => {
  shutdown().finally(() => process.exit(0));
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, bind, () => {
    server.off("error", reject);
    resolve();
  });
});

wifiTransportState.state = transport.wifi ? "listening" : "disabled";

process.stdout.write(`Usage Meter listening on http://${bind}:${port}\n`);
process.stdout.write(`Host ID: ${identity.hostId}\n`);
process.stdout.write(`Transport mode: ${transport.mode}\n`);

if (transport.ble) {
  bleSupervisor = new BleHelperSupervisor({
    pythonCommand: blePython,
    scriptPath: path.join(packageRoot, "ble", "bridge.py"),
    baseUrl: `http://127.0.0.1:${port}`,
    cwd: packageRoot,
    onStatus: (status) => {
      if (["error", "unavailable"].includes(status.state) && status.lastError) {
        process.stderr.write(`BLE ${status.state}: ${status.lastError}\n`);
      }
    },
  });
  bleSupervisor.start();
}

if (
  transport.wifi &&
  !isLoopbackAddress(bind) &&
  !isAllowedLoopbackHost(bind)
) {
  try {
    mdnsAdvertiser = await startMdnsAdvertiser({
      hostId: identity.hostId,
      port,
      bindAddress: bind,
      interfaceName: process.env.METER_MDNS_INTERFACE,
      onWarning: (error) => {
        process.stderr.write(`mDNS warning: ${error.message}\n`);
      },
    });
    const addresses = mdnsAdvertiser.addresses;
    wifiTransportState.mdns = "advertising";
    process.stdout.write(
      addresses.length > 0
        ? `mDNS ${MDNS_SERVICE_TYPE} advertised on ${addresses.join(", ")}\n`
        : `mDNS ${MDNS_SERVICE_TYPE} started; waiting for a suitable IPv4 interface\n`,
    );
  } catch (error) {
    wifiTransportState.mdns = "unavailable";
    process.stderr.write(`mDNS unavailable: ${error.message}\n`);
  }
}

// Publish transport readiness independently of the first Codex usage read.
await poll();
