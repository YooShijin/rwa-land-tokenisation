const fs = require("fs");
const path = require("path");

const envFile = path.resolve(__dirname, "..", ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const PLATFORM = process.env.PLATFORM_API || `http://localhost:${process.env.PLATFORM_PORT || 4000}/api`;
const [username, password, amount] = process.argv.slice(2);

async function call(route, body, token) {
  const response = await fetch(`${PLATFORM}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.message);
  return payload;
}

async function main() {
  if (!username || !password || !amount) {
    console.log("Usage: node scripts/load-cash.js <username> <password> <amount>");
    process.exit(1);
  }
  const { token } = await call("/auth/login", { username, password });
  const result = await call("/bank/deposit", { amount }, token);
  console.log(`Deposited ${amount} into ${username}'s Fineract account. New balance ${result.balance}.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
