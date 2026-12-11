const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const RPC_URL = process.env.RPC_URL || "http://127.0.0.1:8545";
const FINERACT_MODE = (process.env.FINERACT_MODE || "real").toLowerCase();
const SIM_PORT = process.env.FINERACT_SIM_PORT || "8090";
const PLATFORM_PORT = process.env.PLATFORM_PORT || "4000";
const ISSUER_PORT = process.env.ISSUER_PORT || "4100";
const children = [];

if (FINERACT_MODE === "sim") {
  process.env.FINERACT_URL = `http://localhost:${SIM_PORT}/fineract-provider/api/v1`;
}

const ANSI = /\x1b\[[0-9;]*m/g;
const NOISY_RPC = /^\s*(eth_|net_|web3_|hardhat_|evm_)\w+(\s*\(\d+\))?\s*$/;
const colors = { chain: 33, deploy: 35, fineract: 36, issuer: 32, platform: 34 };

function run(name, command, args, options = {}) {
  const isWindows = process.platform === "win32";
  const child = spawn(command, args, { cwd: ROOT, env: process.env, shell: isWindows, detached: !isWindows, ...options });
  const prefix = `\x1b[${colors[name] || 37}m[${name}]\x1b[0m `;
  const pipe = (stream, target) => {
    let buffer = "";
    stream.on("data", (chunk) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop();
      for (const line of lines) {
        if (!line.trim() || (name === "chain" && NOISY_RPC.test(line.replace(ANSI, "")))) continue;
        target.write(prefix + line + "\n");
      }
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  children.push(child);
  return child;
}

function runToCompletion(name, command, args) {
  return new Promise((resolve, reject) => {
    const child = run(name, command, args);
    child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`${name} exited with code ${code}`))));
  });
}

async function rpcAlive() {
  try {
    const response = await fetch(RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function httpAlive(url) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

async function waitUntil(label, probe, timeoutMs = 120000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await probe()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function deploymentIsLive() {
  const file = path.join(ROOT, "contracts", "deployments", "localhost.json");
  if (!fs.existsSync(file)) return false;
  const deployment = JSON.parse(fs.readFileSync(file, "utf8"));
  const response = await fetch(RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getCode", params: [deployment.contracts.LandMarketplace.address, "latest"] }),
  });
  const { result } = await response.json();
  return typeof result === "string" && result.length > 2;
}

function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === "win32") child.kill("SIGTERM");
    else process.kill(-child.pid, "SIGTERM");
  } catch {
    child.kill("SIGTERM");
  }
}

function shutdown(code = 0) {
  for (const child of children) stop(child);
  process.exit(code);
}

async function main() {
  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));

  if (!fs.existsSync(path.join(ROOT, "backend", "dist", "platform", "main.js"))) {
    throw new Error('Backend is not built. Run "npm run build" first.');
  }

  if (!(await rpcAlive())) {
    run("chain", "npm", ["run", "node", "-w", "@rwa/contracts"]);
    await waitUntil("Hardhat node", rpcAlive);
  }
  if (!(await deploymentIsLive())) {
    await runToCompletion("deploy", "npm", ["run", "deploy", "-w", "@rwa/contracts"]);
  }

  if (FINERACT_MODE === "sim") {
    run("fineract", "node", ["tools/fineract-sim/server.js"], { env: { ...process.env, FINERACT_SIM_PORT: SIM_PORT } });
    await waitUntil("Fineract simulator", () => httpAlive(`http://localhost:${SIM_PORT}/console/state`));
  }

  run("issuer", "node", ["backend/dist/issuer/main.js"]);
  await waitUntil("Stablecoin issuer API", () => httpAlive(`http://localhost:${ISSUER_PORT}/api/health`));
  run("platform", "node", ["backend/dist/platform/main.js"]);
  await waitUntil("Platform API", () => httpAlive(`http://localhost:${PLATFORM_PORT}/api/health`));

  console.log("\nStack is up:");
  console.log(`  Land platform (firm and investors)  http://localhost:${PLATFORM_PORT}`);
  console.log(`  Stablecoin issuer console           http://localhost:${ISSUER_PORT}`);
  console.log(`  API docs                            http://localhost:${PLATFORM_PORT}/api/docs  http://localhost:${ISSUER_PORT}/api/docs`);
  if (FINERACT_MODE === "sim") console.log(`  Core banking console (simulator)    http://localhost:${SIM_PORT}/console`);
  console.log("Press Ctrl+C to stop.\n");
}

main().catch((error) => {
  console.error(error.message);
  shutdown(1);
});
