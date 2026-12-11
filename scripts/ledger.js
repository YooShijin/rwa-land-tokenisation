const fs = require("fs");
const http = require("http");
const https = require("https");
const path = require("path");

const envFile = path.resolve(__dirname, "..", ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const MODE = (process.env.FINERACT_MODE || "real").toLowerCase();
const BASE =
  MODE === "sim"
    ? `http://localhost:${process.env.FINERACT_SIM_PORT || 8090}/fineract-provider/api/v1`
    : process.env.FINERACT_URL || "https://localhost:8443/fineract-provider/api/v1";
const AUTH = Buffer.from(`${process.env.FINERACT_USERNAME || "mifos"}:${process.env.FINERACT_PASSWORD || "password"}`).toString("base64");

function get(route) {
  const url = new URL(`${BASE}/${route}`);
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(
      url,
      {
        headers: { Authorization: `Basic ${AUTH}`, "Fineract-Platform-TenantId": process.env.FINERACT_TENANT || "default", Accept: "application/json" },
        rejectUnauthorized: process.env.FINERACT_ALLOW_SELF_SIGNED === "false",
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => (res.statusCode < 300 ? resolve(JSON.parse(body)) : reject(new Error(`${route}: HTTP ${res.statusCode}`))));
      }
    );
    req.on("error", reject);
  });
}

const items = (data) => (Array.isArray(data) ? data : data.pageItems ?? []);
const table = (rows) => (rows.length ? console.table(rows) : console.log("  none\n"));
const money = (value) => Number(value ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function main() {
  const accounts = items(await get("savingsaccounts"));
  const transfers = items(await get("accounttransfers"));
  const names = new Map(accounts.map((account) => [account.id, account.clientName]));

  console.log(`\nApache Fineract ledger (${MODE}) at ${BASE}\n`);
  console.log("Savings accounts");
  table(
    accounts.map((account) => ({
      account: account.accountNo,
      client: account.clientName,
      status: account.status?.value,
      currency: account.currency?.code,
      balance: money(account.summary?.accountBalance),
    }))
  );
  console.log("Account transfers");
  table(
    transfers.map((transfer) => {
      const from = transfer.fromAccount?.id ?? transfer.fromAccountId;
      const to = transfer.toAccount?.id ?? transfer.toAccountId;
      return {
        id: transfer.id,
        from: names.get(from) ?? from,
        to: names.get(to) ?? to,
        amount: money(transfer.transferAmount),
        description: transfer.transferDescription,
      };
    })
  );
}

main().catch((error) => {
  console.error(`Could not read the Fineract ledger: ${error.message}`);
  process.exit(1);
});
