import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import http from "node:http";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import os from "node:os";
import path from "node:path";
import { resolveCodexCommand } from "../src/resolve-codex.mjs";
import { activateInstall } from './activate-install.mjs';
import { resolveClaude as findClaude } from './host-service.mjs';
import { ask, choose } from "./terminal-choice.mjs";
import { newEvidence } from './pair-display.mjs';

const root = fileURLToPath(new URL("../", import.meta.url));
const script = (name) => path.join(root, "scripts", name);
const anchor = process.env.METER_SETUP_ANCHOR || root;
const serviceScript = (name) => path.join(anchor, 'scripts', name);
const windows = process.platform === "win32";
const powershell = windows && path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
const node = process.execPath;
const base = "http://127.0.0.1:8787";
const options = {
  help: { type: "boolean", short: "h" },
  "dry-run": { type: "boolean" },
  "skip-flash": { type: "boolean" },
  "skip-pairing": { type: "boolean" },
  "phone-setup": { type: "boolean" },
  "flash-only": { type: "boolean" },
  "service-only": { type: "boolean" },
  "new-display": { type: "boolean" },
  "keep-service": { type: "string" },
  bundle: { type: "string" },
  sha256: { type: "string" },
  port: { type: "string" },
};

const portKinds = new Map([["usb", "USB"], ["unidentified", "unidentified"],
  ["bluetooth", "Bluetooth"], ["virtual", "virtual"]]);

async function usbAnswer(message, { prompt, select }) {
  const { type, step, question, choices, refresh, detect, manual } = message;
  const cancel = ["", "Cancel"];
  if (type !== "prompt" || typeof question !== "string") throw new Error("Invalid USB prompt; no answer sent.");
  if (step === "manual-port") {
    const port = (await prompt(question)).trim();
    if (/[\r\n]/.test(port)) throw new Error("Expected a single-line COM port.");
    return port;
  }
  let title, options;
  if (step === "detect-port") {
    title = "Unplug the display before starting detection.";
    options = [["Z", "Back to port selection"], ["", "Start detection"]];
  } else if (step === "port-selection" && Array.isArray(choices)
      && [refresh, detect, manual].every((value) => typeof value === "boolean")) {
    title = "Select the display's USB port";
    options = [cancel];
    if (refresh) options.push(["R", "Scan ports again"]);
    if (detect) options.push(["D", "Find the display by reconnecting it"]);
    if (manual) options.push(["M", "Enter a confirmed COM port"]);
    for (const { answer, device, description, kind, selectable, new: added } of choices) {
      if (typeof device !== "string" || typeof description !== "string" || !portKinds.has(kind)
          || typeof selectable !== "boolean" || typeof added !== "boolean"
          || (selectable ? typeof answer !== "string" || !/^[1-9][0-9]*$/.test(answer) : answer !== null)) {
        throw new Error("Invalid USB port choice; no answer sent.");
      }
      const label = `${device} (${description}; ${portKinds.get(kind)})${added ? " - newly detected" : ""}`;
      if (selectable) options.push([answer, label]);
      else process.stderr.write(`  Unavailable: ${label.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")}\n`);
    }
    if (!choices.some(({ selectable }) => selectable)) title = "No selectable USB ports";
  } else throw new Error("Unknown USB prompt; no answer sent.");
  if (new Set(options.map(([value]) => value)).size !== options.length) throw new Error("Duplicate USB option; no answer sent.");
  const answer = (await select(title, options)) ?? options[0][0];
  if (!options.some(([value]) => value === answer)) throw new Error("Invalid USB selection; no answer sent.");
  return answer;
}

// The ESP32 can re-enumerate on a different ttyACM number after flashing.
function linuxSerial(port) {
  if (process.platform !== "linux" || !phoneSetupPort("linux", port)) return;
  try {
    const serial = readFileSync('/sys/class/tty/' + path.basename(port) + '/device/../serial', 'utf8').trim();
    if (/^[A-Za-z0-9:._-]{1,128}$/.test(serial)) return serial;
  } catch {
    // A missing serial number requires explicit port selection after flashing.
  }
}

async function flashUsb(exe, args, { env, select, prompt }) {
  // Only Node reads the console. The flasher reports the verified USB port after writing.
  const explicitPort = args.find(arg => arg.startsWith('--port='))?.slice('--port='.length);
  let serial = linuxSerial(explicitPort);
  const child = spawn(exe, args, { cwd: root, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
  let diagnostics = "", timer;
  child.stderr.setEncoding("utf8").on("data", (chunk) => { diagnostics = (diagnostics + chunk).slice(-4096); });

  const stopProgress = () => {
    if (!timer) return;
    clearInterval(timer);
    timer = undefined;
    process.stderr.write("\r\x1b[K");
  };
  const showProgress = (label) => {
    if (!process.stderr.isTTY) {
      process.stderr.write(label + "\n");
      return;
    }
    let frame = 0;
    const render = () => process.stderr.write("\r" + "|/-\\"[frame++ % 4] + " " + label);
    render();
    timer = setInterval(render, 120);
  };
  let spawnError, result, port;
  child.once("error", (error) => { spawnError = error; });
  child.stdin.on("error", () => {}); // write callbacks handle failures; closing an exited child is harmless.
  const closed = new Promise((resolve) => child.once("close", (status) => resolve({ status })));
  const questions = createInterface({ input: child.stdout, crlfDelay: Infinity });
  showProgress("Preparing the USB tool...");
  try {
    for await (const line of questions) {
      const message = JSON.parse(line);
      stopProgress();
      if (message?.type === "notice" && typeof message.text === "string") {
        process.stderr.write(message.text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ") + "\n");
        continue;
      }
      if (message?.type === "flash-start") {
        diagnostics = "";
        showProgress("Writing firmware...");
        continue;
      }
      if (message?.type === "flash-complete") {
        if (typeof message.port !== "string" || port !== undefined) throw new Error("Invalid USB flash result.");
        port = message.port;
        continue;
      }
      diagnostics = "";
      const answer = await usbAnswer(message, { select, prompt });
      if (message.step === 'port-selection') {
        serial = linuxSerial(message.choices.find(choice => choice.answer === answer)?.device);
      }
      await new Promise((resolve, reject) => child.stdin.write(`${answer}\n`, (error) => error ? reject(error) : resolve()));
    }
  } finally {
    stopProgress();
    child.stdin.end();
    result = await closed;
    if (result.status !== 0 && diagnostics.trim()) {
      const details = diagnostics.split(/\r\n|\r|\n/).slice(-12)
        .map((line) => line.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "").trim())
        .filter((line) => line && !/^MAC:/i.test(line));
      if (details.length) process.stderr.write(details.join("\n") + "\n");
    }
  }
  if (spawnError) throw spawnError;
  return { ...result, port, serial };
}

function run(command, args, { quiet = false, capture = false, env } = {}) {
  return spawnSync(command, args, { cwd: root, env, windowsHide: true, encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "pipe"] : quiet ? "ignore" : "inherit",
    ...((quiet || capture) && { timeout: 10_000, maxBuffer: 64 * 1024 }) });
}

function ownerEnvironment() {
  const env = { ...process.env, HOME: os.userInfo().homedir };
  if (windows) env.USERPROFILE = env.HOME;
  for (const key of Object.keys(env)) {
    if ((/^(OPENAI_|CODEX_|METER_|ANTHROPIC_|CLAUDE_)/i.test(key) && !['CLAUDE_EXECUTABLE','CODEX_EXECUTABLE'].includes(key.toUpperCase()))
        || /^NODE_OPTIONS$/i.test(key)) delete env[key];
  }
  return env;
}

function getLocal(route) {
  return new Promise((resolve) => {
    const request = http.get(`${base}${route}`, { agent: false, signal: AbortSignal.timeout(1_000) }, async (response) => {
      try {
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          if ((size += chunk.length) > 256 * 1024) throw new Error();
          chunks.push(chunk);
        }
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch { resolve(null); }
    });
    request.on("error", () => resolve(null));
  });
}

export function hasFreshOwnerUsage(result, now = Date.now()) {
  const { service, accounts } = result ?? {};
  if (service?.ownerAuthOnly !== true || service.transports?.wifi?.bind !== "0.0.0.0"
      || service.transports.wifi.state !== "listening" || !Array.isArray(accounts)
      || !Number.isSafeInteger(service.pollIntervalMs)) return false;
  return accounts.some((account) => {
    const primary = account?.usage?.preferred?.primary;
    const age = now - Date.parse(account?.usage?.capturedAt);
    const type = account?.usage?.account?.type;
    return account?.status === "ok" && (type === "chatgpt" || (type === 'claude.ai' && account.id === '@claude'))
      && (Number.isFinite(primary?.usedPercent) || Number.isFinite(primary?.remainingPercent))
      && age >= 0 && age <= 2 * service.pollIntervalMs;
  });
}

function phoneSetupPort(platform, port) {
  if (platform === 'linux') return /^\/dev\/ttyACM[0-9]+$/.test(port ?? '');
  return platform === 'win32' ? /^COM[1-9][0-9]*$/i.test(port ?? '') : platform === 'darwin' &&
    /^\/dev\/(cu|tty)\.usb(modem|serial)[A-Za-z0-9._-]*$/.test(port ?? '');
}

export async function setup(argv, { execute = run, prompt = ask, select = choose, log = console.log, local = getLocal,
  flash = flashUsb,
  usbPair = (port, identity, env, python, serial) => spawnSync(platform === 'win32' ? powershell : python,
    platform === 'win32' ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", script("pair-usb.ps1"), "-Port", port] :
    ['-I', '-B', script('pair-usb-posix.py'), port, ...(serial ? [serial] : [])],
    { env, input: JSON.stringify(identity), stdio: ["pipe", "inherit", "inherit"], timeout: 130_000, windowsHide: true }),
  resolveCodex = resolveCodexCommand, resolveClaude = findClaude, tty = process.stdin.isTTY && process.stderr.isTTY,
  pause = delay, platform = process.platform, uid = process.getuid?.() } = {}) {
  let opts;
  try { ({ values: opts } = parseArgs({ args: argv, options })); }
  catch { throw new Error("Invalid arguments. See --help. Never pass credentials on the command line."); }
  const dry = opts["dry-run"], only = opts["flash-only"];
  const serviceOnly = opts["service-only"], newDisplay = opts["new-display"], guided = serviceOnly || newDisplay;
  const keepService = opts["keep-service"], lanApproved = guided && process.env.METER_SETUP_LAN_APPROVED === '1';
  let skip = opts["skip-flash"] || serviceOnly;
  if (opts.help) {
    log("Usage: node scripts/setup.mjs [--dry-run] [--service-only | --skip-flash | --flash-only] [--skip-pairing] [--bundle ZIP --sha256 TRUSTED_HASH] [--port USB_PORT]");
    log("Use --flash-only on the USB computer and --skip-flash on the companion host or to resume without rewriting the display.");
    log("Use --skip-pairing to defer pairing or pair from another Wi-Fi computer. Exit 2 means setup verification is incomplete.");
    log("Windows, macOS and Linux: use --phone-setup --port USB_PORT to pair over USB and enter only Wi-Fi details on the phone.");
    return 0;
  }
  const phone = opts["phone-setup"];
  if ((serviceOnly && (phone || newDisplay)) || (newDisplay && (skip || only || !opts.bundle))
      || (keepService && (only || lanApproved)) || (lanApproved && dry)) {
    throw new Error("These options cannot be combined. Run the installer with --help for supported options.");
  }
  let phonePort = phone ? opts.port : undefined;
  let phoneSerial;
  let pairPython = 'python3';
  if (phone && (!phoneSetupPort(platform, opts.port) || only || opts["skip-pairing"])) {
    throw new Error("--phone-setup requires the selected COM, macOS USB serial or Linux /dev/ttyACM port.");
  }
  if ((skip && (only || opts.bundle !== undefined || opts.sha256 !== undefined || (opts.port !== undefined && !phone)))
      || (opts.sha256 !== undefined && !opts.bundle) || (opts.bundle !== undefined && !opts.bundle)) {
    throw new Error("Choose either --skip-flash, or a USB step with an optional --bundle ZIP and its --sha256.");
  }
  if (!["win32", "darwin", "linux"].includes(platform)) throw new Error("Supported platforms: Windows, macOS and Linux.");
  if (!dry && !tty) throw new Error("Run setup in an interactive terminal. Use --dry-run for non-interactive validation.");
  if (!dry && !only && platform !== "win32" && uid === 0) throw new Error("Run as the signed-in Codex owner, not root or sudo.");
  const confirm = async (question, label) => await select(question, [[false, "Cancel"], [true, label]]) === true;
  const requireOk = (result, message) => {
    if (result.status !== 0) throw new Error(message);
  };
  const env = ownerEnvironment();
  const ps = (name, args = [], quiet = false) => execute(powershell || "powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", serviceScript(name), ...args], { env, quiet });
  const service = (action, flags = [], quiet = false) => platform === "win32"
    ? ps("windows-service.ps1", ["-Action", action, "-NodePath", node], quiet)
    : execute(node, [serviceScript("host-service.mjs"), action, ...flags], { env, quiet });
  if (dry) log("Dry run: no USB access, service changes, sign-in, or pairing.");

  if (!dry && !newDisplay && !skip && !only && opts.port === undefined && !(['win32','darwin'].includes(platform) && opts.bundle)) {
    const choice = await select("How would you like to set up the display?", [
      ["wifi", "Continue with a display that is already flashed"],
      ["usb", "Install firmware over USB"], [null, "Cancel"],
    ]);
    if (choice === null) return 1;
    skip = choice === "wifi";
  }

  if (!skip) {
    log("Connect the Waveshare ESP32-S3-Touch-AMOLED-2.16 with a USB data cable.");
    let zip = opts.bundle;
    if (!zip && !dry) {
      log("Already flashed compatible companion firmware? Cancel and use --skip-flash to avoid rewriting it.");
      zip = (await prompt("Trusted firmware ZIP path (Enter to cancel): ")).trim();
      if (!zip) return 1;
    }
    if (!zip) log("No ZIP provided. Add --bundle ZIP --sha256 TRUSTED_HASH to validate without USB access.");
    if (zip) {
      const digest = opts.sha256 ?? (dry ? "" : (await prompt("SHA-256 from an independently trusted source: ")).trim());
      if (!/^[0-9a-f]{64}$/i.test(digest)) throw new Error("Provide the independently trusted ZIP SHA-256 (64 hex digits).");
      const pythonEnv = { ...env };
      for (const key of Object.keys(pythonEnv)) {
        if (/^(PYLAUNCHER_(ALLOW|ALWAYS)_INSTALL|PYTHON_MANAGER_AUTOMATIC_INSTALL)$/i.test(key)) delete pythonEnv[key];
      }
      pythonEnv.PYTHON_MANAGER_AUTOMATIC_INSTALL = "false";
      let exe;
      for (const [candidate, ...prefix] of platform === "win32" ? [["py", "-3"], ["python3"], ["python"]] : [["python3"], ["python"]]) {
        const probe = execute(candidate, [...prefix, "-I", "-B", "-X", "utf8", "-c",
          "import sys; sys.exit(1) if sys.version_info < (3, 10) else print(sys.executable)"], { capture: true, env: pythonEnv });
        if (probe.status === 0 && path.isAbsolute(probe.stdout?.trim() ?? "")) { exe = probe.stdout.trim(); break; }
      }
      if (!exe) throw new Error("Install Python 3.10+ and put it on PATH, then rerun setup.");
      pairPython = exe;
      const args = ["-I", "-B", "-X", "utf8", script("install-display.py"), "--archive", path.resolve(zip), "--sha256", digest];
      requireOk(execute(exe, args, { env }), "ZIP validation failed. Nothing was flashed.");
      if (!dry) {
        log("Check the board model and revision, save the matching recovery image, and unplug other boards. Flashing replaces the bootloader, partition table, and firmware. Leave the USB cable connected.");
        log("Setup downloads the USB tool from PyPI into a temporary Python environment.");
        const warning = newDisplay
          ? "New display setup clears saved Wi-Fi, pairing, and display settings."
          : "Continue only with an unprotected board and its matching recovery image.";
        if (!await confirm(warning, "Overwrite the firmware")) return 1;
        const flashed = await flash(exe, [...args, "--flash", "--stdio-prompts", "--structured-prompts",
          ...(newDisplay ? ["--clear-settings"] : []),
          ...(opts.port === undefined ? [] : [`--port=${opts.port}`])], { env, select, prompt });
        requireOk(flashed, "USB flash did not complete. See the diagnostic above before retrying.");
        if (newDisplay) log("Firmware write complete. If setup is interrupted, resume with --skip-flash.");
        const port = flashed.port ?? opts.port;
        if (!only && !opts["skip-pairing"] && phoneSetupPort(platform, port)) {
          phonePort = port;
          phoneSerial = flashed.serial;
          if (platform === 'linux' && !phoneSerial) {
            log("USB serial number unavailable. Confirm the current display port and resume with --skip-flash --phone-setup --port USB_PORT.");
            return 2;
          }
        }
        if (!phonePort && !await confirm("Did the display start after flashing?", "Yes, the display started")) return 1;
      }
    }
    if (only) {
      if (!dry) {
        log("Firmware installed successfully. The display has started.");
        log("On the companion host, run the README installer with --skip-flash (or node scripts/setup.mjs --skip-flash from an unpacked setup ZIP). The flashing computer can be turned off after pairing.");
      }
      return 0;
    }
  } else log("USB setup skipped.");

  log("The companion service provides usage data from this computer and user account.");
  if (dry) {
    const result = platform === "win32" ? service("DryRun") : service("install", ["--dry-run"]);
    if (result.status !== 0) log("Service prerequisite check did not pass; see the diagnostic above.");
    log(serviceOnly ? "Setup asks for local network access before installing the service."
      : "A real run asks before enabling LAN access, verifies the owner's quota through the installed daemon, then checks display pairing.");
    return 0;
  }
  if (keepService) {
    const health = await local('/healthz');
    const sameRelease = keepService === 'unversioned' ? health?.release == null : health?.release === keepService;
    if (health?.v !== 1 || !sameRelease || health.transport?.wifi !== 'listening') {
      throw new Error('The verified companion service is no longer running. Resume with --skip-flash.');
    }
  }
  let ready = Boolean(!guided && phonePort && hasFreshOwnerUsage(await local("/api/usage")));
  if (ready || keepService) {
    if (!ready) ready = hasFreshOwnerUsage(await local("/api/usage"));
    log("Using the running companion service.");
  } else {
    if (!lanApproved) {
      log("The service listens on your local network. Keep port 8787 off the public internet.");
      if (!await confirm("Install the companion service and allow local access on all IPv4 interfaces (TCP 8787)?", "Install service with local network access")) return 1;
    }

    let codex, loginPending = false;
    const claude = resolveClaude({ env, platform });
    if (claude) env.CLAUDE_EXECUTABLE = claude;
    try { codex = await resolveCodex({ env, packageRoot: anchor }); } catch (error) {
      if (env.CODEX_EXECUTABLE || (!claude && platform !== 'win32')) throw error;
      if (platform === 'win32' && (!claude || ps('prepare-windows.ps1', ['-ProbeOnly'], true).status === 0)) {
        if (await confirm("Prepare the installed Windows Codex runtime signed by OpenAI?", "Prepare runtime")) {
          requireOk(ps("prepare-windows.ps1"), "Could not prepare the signed Windows Codex runtime. See the diagnostic above.");
          codex = await resolveCodex({ env, packageRoot: anchor });
        } else if (!claude) return 1;
      }
    }
    if (codex && platform === "win32" && !env.CODEX_EXECUTABLE) {
      requireOk(ps("prepare-windows.ps1", ["-CheckOnly"]), "The cached Windows Codex runtime could not be verified.");
    }
    if (codex && !claude && !hasFreshOwnerUsage(await local("/api/usage"))) {
      const status = execute(codex, ["login", "status"], { capture: true, env });
      if (status.status !== 0 || !/\bLogged in using ChatGPT\b/i.test(`${status.stdout}\n${status.stderr}`)) {
        if (guided) {
          loginPending = true;
          log("Sign in to ChatGPT under this user with `codex login` to enable Codex usage data.");
        } else {
          log("Sign in as the owner, not with an API key or an agent account. Setup never accepts tokens or copies auth files.");
          const choice = await select("How would you like to sign in to Codex?", [
            [null, "Cancel"], ["browser", "Sign in in your browser"], ["device", "Sign in with a device code"],
          ]);
          if (choice === null) return 1;
          requireOk(execute(codex, ["login", ...(choice === "device" ? ["--device-auth"] : [])], { env }),
            "Codex sign-in did not complete. Sign in as the service user and resume with --skip-flash.");
        }
      }
    }
    if (platform === 'win32') {
      if (codex) env.CODEX_EXECUTABLE = codex;
      log('Windows asks for administrator approval to register the native service. Quota collection runs as the signed-in owner.');
    }
    activateInstall();
    requireOk(service("install"), "Could not install/start the companion. See the diagnostic above; resume with --skip-flash.");
    requireOk(service("status"), "The user-service status check failed. Resume with --skip-flash once it is running.");
    log("Checking the actual installed daemon for fresh owner-account quota (no account data printed)...");
    for (let attempt = 0; attempt < 30 && !ready && !loginPending; attempt++) {
      ready = hasFreshOwnerUsage(await local("/api/usage"));
      if (!ready) await pause(1_000);
    }
  }
  if (ready) log("Fresh owner-account quota verified through the companion service.");
  else log(guided ? "The service is running. To enable current usage data, sign in under this user with `codex login` or `claude auth login`, then check http://127.0.0.1:8787/healthz."
    : "Companion installed, but fresh owner-account quota is not verified. Check the service logs and sign-in under this OS user; resume with --skip-flash.");
  if (serviceOnly) {
    if (ready) log("Installation complete. The companion service is delivering current usage data.");
    return ready ? 0 : 2;
  }

  const displaySuccess = "Setup complete. The display is connected and the companion service is delivering current usage data.";
  if (phonePort) {
    const identity = await local("/api/host");
    if (!identity) throw new Error("Cannot read the local companion identity. Keep the service running and retry.");
    log("Leave USB connected until the display confirms pairing. Hold its touchscreen for five seconds to reopen Wi-Fi setup.");
    requireOk(usbPair(phonePort, identity, env, pairPython, phoneSerial), "USB pairing did not complete. Check access to the current display port and retry with --skip-flash --phone-setup --port USB_PORT.");
    const since = Date.now();
    log("USB pairing confirmed. Scan the QR code with your phone and choose your home Wi-Fi in the setup page.");
    log("Keep this computer on your home network and other paired displays turned off while setup verifies the connection...");
    for (let attempt = 0; attempt < 150; attempt++) {
      const state = await local("/api/transports");
      if (newEvidence(state, { transport: 'wifi' }, since)) {
        if (!hasFreshOwnerUsage(await local("/api/usage"))) {
          log("The display is connected over Wi-Fi. Current usage data is still pending.");
          return 2;
        }
        log(displaySuccess);
        return 0;
      }
      await pause(2_000);
    }
    log("The display has not connected yet. Check your home Wi-Fi. To resume, run the installer with --skip-flash --phone-setup --port " + phonePort);
    return 2;
  }
  log("3. Display pairing — follow the private local pairing instructions. Do not share the pairing key.");
  if (opts["skip-pairing"]) {
    log("Pairing not verified. Resume with --skip-flash, or follow docs/PAIR-DISPLAY.md from a separate Wi-Fi computer.");
    return 2;
  }
  const pair = execute(node, [script("pair-display.mjs"), ...(newDisplay ? ['pair', '--transport', 'wifi', '--single-display'] : [])], { env });
  if (pair.status === 2) log("Waiting for pairing; no verified display response yet. Resume with --skip-flash.");
  else if (pair.status !== 0) throw new Error("Pairing verification did not complete. Resume with --skip-flash.");
  if (pair.status !== 0 || !ready) return 2;
  log(displaySuccess);
  return 0;
}

if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  try { process.exitCode = await setup(process.argv.slice(2)); }
  catch (error) {
    console.error(`Setup stopped: ${error.message}`);
    process.exitCode = 1;
  }
}
