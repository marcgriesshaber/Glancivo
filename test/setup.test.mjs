import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { hasFreshOwnerUsage, setup } from "../scripts/setup.mjs";

const digest = "0".repeat(64);
const fresh = () => ({ service: { ownerAuthOnly: true, pollIntervalMs: 60_000,
  transports: { wifi: { bind: "0.0.0.0", state: "listening" } } }, accounts: [{ status: "ok", usage: {
  capturedAt: new Date().toISOString(), account: { type: "chatgpt" }, preferred: { primary: { remainingPercent: 0 } },
} }] });

function harness({ answers = [], usage = fresh, platform = "linux", pairStatus = 0, loggedIn = true, onExec } = {}) {
  const calls = [], output = [], questions = [];
  const options = {
    platform, uid: 1000, tty: true, local: async () => usage(), pause: async () => {},
    resolveCodex: async () => "/owner/codex", resolveClaude: () => null, log: (line) => output.push(line),
    select: async (question, choices) => {
      questions.push([question, choices]);
      return answers.length ? answers.shift() : choices[0][0];
    },
    execute: (exe, args, opts) => {
      const file = args.find((x) => /\.(mjs|py|ps1)$/.test(x));
      const name = file ? path.basename(file) : exe;
      const command = file ? args.slice(args.indexOf(file) + 1) : args;
      calls.push([name, ...command]);
      return onExec?.(name, command, opts, exe) ?? {
        status: name === "pair-display.mjs" ? pairStatus : 0,
        stdout: args.includes("-c") ? process.execPath : "",
        stderr: loggedIn ? "Logged in using ChatGPT" : "Logged in using an API key",
      };
    },
  };
  options.flash = options.execute;
  return { calls, output, questions, options };
}

test('Claude-only owner: all host adapters install without preparing or logging into Codex', async () => {
  const usage = fresh();
  const account = usage.accounts[0];
  account.id = '@claude'; account.usage.account.type = 'claude.ai';
  for (const platform of ['linux','darwin','win32']) {
    const {calls, options} = harness({ platform, answers:[true], usage:()=>usage,
      onExec: (name,args) => name === 'prepare-windows.ps1' && args[0] === '-ProbeOnly' ? {status:3} : undefined });
    options.resolveCodex = async () => { throw Error('no Codex'); };
    options.resolveClaude = () => '/fixture/claude';
    assert.equal(await setup(['--skip-flash'],options),0);
    assert.equal(calls.filter(c=>!c.includes('-ProbeOnly'))[0][0],platform === 'win32' ? 'windows-service.ps1' : 'host-service.mjs');
    assert.ok(!calls.flat().includes('login'));
  }
  assert.equal(hasFreshOwnerUsage(usage),true); // exactly 0% remaining
  account.status = 'stale'; assert.equal(hasFreshOwnerUsage(usage),false);
  account.status = 'ok'; account.usage.capturedAt = '2000-01-01T00:00:00Z'; assert.equal(hasFreshOwnerUsage(usage),false);
  account.usage = null; assert.equal(hasFreshOwnerUsage(usage),false);
});

test("actual dry run does not touch a synthetic HOME or access USB", async (t) => {
  const home = await mkdtemp(path.join(os.tmpdir(), "meter-setup-test-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const script = fileURLToPath(new URL("../scripts/setup.mjs", import.meta.url));
  const result = spawnSync(process.execPath, [script, "--dry-run", "--skip-flash"], {
    env: { ...process.env, HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: path.join(home, "config"),
      METER_STATE_DIR: path.join(home, "state"), CODEX_EXECUTABLE: process.execPath }, encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Dry run: no USB access, service changes, sign-in, or pairing/);
  assert.match(result.stdout, /USB setup skipped/);
  assert.deepEqual(await readdir(home), []);
});

test("dry ZIP run validates without asking, writing or invoking the service on the USB machine", async () => {
  const { calls, questions, options } = harness();
  assert.equal(await setup(["--dry-run", "--flash-only", "--bundle", "bundle.zip", "--sha256", digest], options), 0);
  assert.deepEqual(questions, []);
  assert.deepEqual(calls.filter(([name]) => name.endsWith(".mjs")), []);
  const [validate] = calls.filter(([name]) => name === "install-display.py");
  assert.equal(path.basename(validate[2]), "bundle.zip");
  assert.deepEqual(validate.slice(3), ["--sha256", digest]);
});

test("ZIP/board and LAN gates precede writes; flash-only reports the separate host command", async () => {
  for (const [answers, code, willFlash] of [[[], 1, false], [[true, true], 0, true]]) {
    const { calls, options, output } = harness({ answers });
    assert.equal(await setup(["--flash-only", "--bundle", "bundle.zip", "--sha256", digest], options), code);
    assert.equal(calls.some((call) => call.includes("--flash")), willFlash);
    assert.ok(calls.every((call) => !call.includes("--clear-settings")));
    assert.ok(calls.some(([name, flag, , sha]) => name === "install-display.py" && flag === "--archive" && sha === "--sha256"));
    assert.ok(!calls.some(([name]) => name === "host-service.mjs" || name === "pair-display.mjs"));
    if (willFlash) assert.match(output.join("\n"), /companion host.*--skip-flash/);
  }
  const { calls, options } = harness();
  assert.equal(await setup(["--skip-flash"], options), 1);
  assert.deepEqual(calls, []);
});

test("interactive installer defaults to Wi-Fi discovery without even probing USB", async () => {
  const { calls, questions, options } = harness({ answers: ["wifi", true] });
  assert.equal(await setup(["--bundle", "bundle.zip", "--sha256", digest], options), 0);
  assert.deepEqual(questions[0][1][0], ["wifi", "Continue with a display that is already flashed"]);
  assert.deepEqual(calls, [["host-service.mjs", "install"], ["host-service.mjs", "status"], ["pair-display.mjs"]]);

  const usb = harness({ answers: ["usb", true, true, true] });
  assert.equal(await setup(["--bundle", "bundle.zip", "--sha256", digest], usb.options), 0);
  assert.ok(usb.calls.some(([name, ...args]) => name === "install-display.py" && args.includes("--flash")));
});

test("Windows uses the resolved Python for validation and USB; a failed flash never proceeds to boot or LAN", async () => {
  const { calls, questions, options } = harness({ platform: "win32", answers: [true],
    onExec: (name, args, opts, exe) => {
      if (name === "py") {
        assert.equal(args[0], "-3");
        assert.equal(opts.env.PYTHON_MANAGER_AUTOMATIC_INSTALL, "false");
      }
      if (name === "install-display.py") {
        assert.equal(exe, process.execPath);
        return { status: args.includes("--flash") ? 1 : 0 };
      }
    },
  });
  await assert.rejects(() => setup(["--bundle", "bundle.zip", "--sha256", digest, "--port", "COM5"], options),
    /USB flash did not complete/);
  assert.deepEqual(calls.map(([name]) => name), ["py", "install-display.py", "install-display.py"]);
  assert.deepEqual(calls.at(-1).slice(-4), ["--flash", "--stdio-prompts", "--structured-prompts", "--port=COM5"]);
  assert.equal(questions.length, 1);
  assert.deepEqual(questions[0][1][0], [false, "Cancel"]);
});

test("guided new-display setup confirms that stored settings will be cleared", async () => {
  const { questions, options } = harness({ platform: "win32", answers: [true] });
  options.flash = (_exe, args) => {
    assert.ok(args.includes("--clear-settings"));
    return { status: 1 };
  };
  await assert.rejects(() => setup(["--new-display", "--bundle", "bundle.zip", "--sha256", digest], options),
    /USB flash did not complete/);
  assert.match(questions[0][0], /clears saved Wi-Fi, pairing, and display settings/);
});

test("phone setup installs the host, sends identity by USB and waits for fresh Wi-Fi authentication", async () => {
  const { calls, output, options } = harness({ platform: "win32", answers: [true] });
  const identity = { hostId: "test-host", pairingToken: "secret".repeat(7) };
  let paired = false;
  options.local = async (route) => {
    if (route === "/api/host") return identity;
    if (route === "/api/transports") {
      assert.equal(paired, true);
      return { v: 1, wifi: { enabled: true, lastAuthenticatedRemoteAddress: '192.168.1.10', lastAuthenticatedAt: new Date(Date.now() + 100).toISOString() } };
    }
    return calls.some(([name, action, verb]) => name === "windows-service.ps1" && action === "-Action" && verb === "install") ? fresh() : null;
  };
  options.usbPair = (port, candidate) => {
    assert.equal(port, "COM3");
    assert.equal(candidate, identity);
    assert.ok(calls.some(([name, action, verb]) => name === "windows-service.ps1" && action === "-Action" && verb === "install"));
    paired = true;
    return { status: 0 };
  };
  assert.equal(await setup(["--skip-flash", "--phone-setup", "--port", "COM3"], options), 0);
  assert.ok(calls.every(([name]) => name !== "pair-display.mjs"));
  assert.ok(output.every((line) => !line.includes(identity.pairingToken)));
});

for (const [platform, selected, python] of [['win32', 'COM3', 'py'], ['darwin', '/dev/cu.usbmodem123', 'python3'],
  ['linux', '/dev/ttyACM0', 'python3']])
test(`${platform} release setup reuses the selected USB port and the running owner service`, async () => {
  const { calls, questions, options } = harness({ platform, answers: [true] });
  const identity = { hostId: "test-host", pairingToken: "secret".repeat(7) };
  let paired = false;
  options.flash = (_exe, args) => {
    assert.ok(args.includes("--structured-prompts"));
    assert.ok(!args.some((arg) => arg.startsWith("--port=")));
    return { status: 0, port: selected, serial: platform === "linux" ? "fixture-serial" : undefined };
  };
  options.usbPair = (port, candidate, env, pythonPath, serial) => {
    assert.equal(port, selected);
    if (platform === "linux") assert.equal(serial, "fixture-serial");
    assert.equal(candidate, identity);
    paired = true;
    return { status: 0 };
  };
  options.local = async (route) => {
    if (route === "/healthz") return { v: 1, release: "2.0.0", transport: { wifi: "listening" } };
    if (route === "/api/host") return identity;
    if (route === "/api/transports") {
      assert.equal(paired, true);
      return { v: 1, wifi: { enabled: true, lastAuthenticatedRemoteAddress: '192.168.1.10', lastAuthenticatedAt: new Date(Date.now() + 100).toISOString() } };
    }
    return fresh();
  };
  assert.equal(await setup(["--new-display", "--bundle", "bundle.zip", "--sha256", digest, "--keep-service=2.0.0"], options), 0);
  assert.equal(questions.length, 1);
  assert.deepEqual(calls.map(([name]) => name), [python, "install-display.py"]);
});

test("Linux USB pairing resumes without flashing and rejects unrelated serial ports", async () => {
  const { options, calls } = harness({ answers: [true] });
  const args = ["--skip-flash", "--phone-setup", "--port"];
  await assert.rejects(() => setup([...args, "/dev/ttyS0"], options), /USB serial/);
  options.local = async (route) => {
    if (route === "/api/host") return { hostId: "test-host", pairingToken: "x".repeat(40) };
    if (route === "/api/transports") return { v: 1, wifi: { enabled: true,
      lastAuthenticatedRemoteAddress: "192.168.1.10", lastAuthenticatedAt: new Date(Date.now() + 100).toISOString() } };
    return fresh();
  };
  options.usbPair = (port) => {
    assert.equal(port, "/dev/ttyACM1");
    return { status: 0 };
  };
  assert.equal(await setup([...args, "/dev/ttyACM1"], options), 0);
  assert.ok(calls.every(([name]) => !["install-display.py", "pair-display.mjs"].includes(name)));
});

test("owner login is private, and the service runs before pairing without flashing again", async (t) => {
  t.mock.method(os, "userInfo", () => ({ homedir: "/synthetic-owner" }));
  const env = process.env;
  const previous = Object.fromEntries(["HOME", "OPENAI_API_KEY", "CODEX_HOME"].map((key) => [key, env[key]]));
  Object.assign(env, { HOME: "/synthetic-agent", OPENAI_API_KEY: "synthetic-key", CODEX_HOME: "/synthetic-agent/codex" });
  t.after(() => { for (const [key, original] of Object.entries(previous)) {
    if (original === undefined) delete env[key]; else env[key] = original;
  } });
  let started = false;
  const { calls, output, options } = harness({ answers: [true, "device"], loggedIn: false,
    usage: () => started ? fresh() : null, onExec: (name, args, opts) => {
      assert.equal(opts.env.HOME, "/synthetic-owner");
      assert.equal("OPENAI_API_KEY" in opts.env, false);
      assert.equal("CODEX_HOME" in opts.env, false);
      if (name === "host-service.mjs" && args[0] === "install") started = true;
    },
  });
  assert.equal(await setup(["--skip-flash"], options), 0);
  assert.deepEqual(calls, [["/owner/codex", "login", "status"], ["/owner/codex", "login", "--device-auth"],
    ["host-service.mjs", "install"], ["host-service.mjs", "status"], ["pair-display.mjs"]]);
  assert.match(output.join("\n"), /Fresh owner-account quota verified.*\n[\s\S]*Setup complete/);
});

test("Windows uses the native service installer and reports pairing timeout, not success", async () => {
  const { calls, output, options } = harness({ platform: "win32", answers: [true], pairStatus: 2 });
  assert.equal(await setup(["--skip-flash"], options), 2);
  const [install, status] = calls.filter(([file]) => file === "windows-service.ps1");
  assert.deepEqual(install.slice(1), ["-Action", "install", "-NodePath", process.execPath]);
  assert.deepEqual(status.slice(1), ["-Action", "status", "-NodePath", process.execPath]);
  assert.ok(!calls.some(([file]) => file === "install-autostart.ps1"));
  assert.deepEqual(calls.at(-1), ["pair-display.mjs"]);
  assert.match(output.join("\n"), /Waiting for pairing/);
  assert.doesNotMatch(output.join("\n"), /Setup complete/);
});

test("missing daemon quota or explicit pairing deferral are incomplete", async () => {
  const missing = harness({ usage: () => null, answers: [true] });
  assert.equal(await setup(["--skip-flash"], missing.options), 2);
  assert.match(missing.output.join("\n"), /fresh owner-account quota is not verified/);
  const deferred = harness({ answers: [true] });
  assert.equal(await setup(["--skip-flash", "--skip-pairing"], deferred.options), 2);
  assert.ok(!deferred.calls.some(([name]) => name === "pair-display.mjs"));
});

test('service only never invokes USB, pairing or login; an existing display host is never reinstalled', async () => {
  const service = harness({ answers: [true], loggedIn: false, usage: () => null });
  assert.equal(await setup(['--service-only'], service.options), 2);
  assert.equal(service.questions.length, 1);
  assert.deepEqual(service.calls, [['/owner/codex','login','status'], ['host-service.mjs','install'], ['host-service.mjs','status']]);
  assert.match(service.output.join('\n'), /`codex login`/);
  const device = harness({ answers: [true, true] });
  device.options.local = async (route) => route === '/healthz' ? {v: 1, release: '2.0.0', transport: {wifi: 'listening'}} : fresh();
  assert.equal(await setup(['--new-display', '--bundle', 'bundle.zip', '--sha256', digest, '--keep-service=2.0.0'], device.options), 0);
  assert.equal(device.questions.length, 2);
  assert.ok(device.calls.some(call => call.includes('--flash')));
  assert.ok(!device.calls.some(call => call.includes('host-service.mjs')));
  assert.deepEqual(device.calls.at(-1), ['pair-display.mjs', 'pair', '--transport', 'wifi', '--single-display']);
  device.calls.length = 0;
  assert.equal(await setup(['--skip-flash', '--keep-service=2.0.0'], device.options), 0);
  assert.deepEqual(device.calls, [['pair-display.mjs']]);
});

test('explicit USB setup keeps a verified unversioned companion even without provider quota', async () => {
  const { calls, output, options } = harness({ platform: 'win32', answers: [true] });
  options.flash = () => ({status: 0, port: 'COM3'});
  options.local = async route => ({'/healthz': {v: 1, release: null, transport: {wifi: 'listening'}},
    '/api/host': {hostId: 'fixture-owner', pairingToken: 'fixture-token'},
    '/api/transports': {v: 1, wifi: {enabled: true, lastAuthenticatedRemoteAddress: '192.168.1.10', lastAuthenticatedAt: new Date(Date.now()+100).toISOString()}}
  })[route];
  let paired = false;
  options.usbPair = (port) => { assert.equal(port, 'COM3'); paired = true; return {status: 0}; };
  assert.equal(await setup(['--bundle', 'bundle.zip', '--sha256', digest, '--port', 'COM3', '--keep-service=unversioned'], options), 2);
  assert.equal(paired, true);
  assert.ok(calls.every(call => !call.includes('windows-service.ps1')));
  assert.match(output.join('\n'), /display is connected.*usage data is still pending/);
});

test("fresh quota requires actual LAN owner-auth mode, ChatGPT identity, and a valid primary window", () => {
  assert.equal(hasFreshOwnerUsage(fresh()), true);
  for (const change of [
    (x) => { x.service.ownerAuthOnly = false; },
    (x) => { x.service.transports.wifi.bind = "127.0.0.1"; },
    (x) => { x.accounts[0].status = "stale"; },
    (x) => { x.accounts[0].usage.capturedAt = "2000-01-01"; },
    (x) => { x.accounts[0].usage.account.type = "apiKey"; },
    (x) => { x.accounts[0].usage.preferred.primary.remainingPercent = null; },
  ]) {
    const candidate = fresh();
    change(candidate);
    assert.equal(hasFreshOwnerUsage(candidate), false);
  }
});
