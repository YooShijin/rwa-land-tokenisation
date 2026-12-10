const express = require("express");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.env.FINERACT_SIM_PORT || 8090);
const BASE = "/fineract-provider/api/v1";
const USERNAME = process.env.FINERACT_USERNAME || "mifos";
const PASSWORD = process.env.FINERACT_PASSWORD || "password";
const TENANT = process.env.FINERACT_TENANT || "default";
const STATE_FILE = process.env.FINERACT_SIM_STATE || "";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const initialState = () => ({
  seq: { client: 0, product: 0, account: 0, transaction: 0, transfer: 0, paymentType: 0 },
  clients: [],
  products: [],
  paymentTypes: [],
  accounts: [],
  transfers: [],
});

let state = initialState();
if (STATE_FILE && fs.existsSync(STATE_FILE)) state = JSON.parse(fs.readFileSync(STATE_FILE, "utf8"));

function persist() {
  if (STATE_FILE) fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function next(kind) {
  state.seq[kind] += 1;
  return state.seq[kind];
}

class ApiError extends Error {
  constructor(status, code, message, parameterName) {
    super(message);
    this.status = status;
    this.code = code;
    this.parameterName = parameterName;
  }
}

const validation = (parameterName, message) =>
  new ApiError(400, `validation.msg.${parameterName}.invalid`, message, parameterName);
const domain = (code, message) => new ApiError(403, code, message);
const notFound = (code, message) => new ApiError(404, code, message);

function parseDate(value, field) {
  if (typeof value !== "string") throw validation(field, `The parameter \`${field}\` is mandatory.`);
  const match = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(value.trim());
  if (!match || !MONTHS.includes(match[2])) {
    throw validation(field, `The parameter \`${field}\` is invalid based on the dateFormat: \`dd MMMM yyyy\` and locale: \`en\` provided.`);
  }
  return `${match[3]}-${String(MONTHS.indexOf(match[2]) + 1).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function toCents(value, field) {
  const text = String(value ?? "");
  if (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) <= 0) {
    throw validation(field, `The parameter \`${field}\` must be greater than 0.`);
  }
  const [whole, fraction = ""] = text.split(".");
  return Number(whole) * 100 + Number((fraction + "00").slice(0, 2));
}

const money = (cents) => Number((cents / 100).toFixed(2));
const dateArray = (iso) => iso.split("-").map(Number);
const required = (body, field) => {
  if (body[field] === undefined || body[field] === null || body[field] === "") {
    throw validation(field, `The parameter \`${field}\` is mandatory.`);
  }
  return body[field];
};

function findAccount(id) {
  const account = state.accounts.find((item) => item.id === Number(id));
  if (!account) throw notFound("error.msg.saving.account.id.invalid", `Savings account with identifier ${id} does not exist`);
  return account;
}

function findClient(id) {
  const client = state.clients.find((item) => item.id === Number(id));
  if (!client) throw notFound("error.msg.client.id.invalid", `Client with identifier ${id} does not exist`);
  return client;
}

function accountView(account, withTransactions) {
  const client = findClient(account.clientId);
  const product = state.products.find((item) => item.id === account.productId);
  const view = {
    id: account.id,
    accountNo: account.accountNo,
    externalId: account.externalId,
    clientId: account.clientId,
    clientName: client.displayName,
    savingsProductId: account.productId,
    savingsProductName: product?.name,
    status: {
      id: account.status === "ACTIVE" ? 300 : account.status === "APPROVED" ? 200 : 100,
      code: `savingsAccountStatusType.${account.status.toLowerCase()}`,
      value: account.status === "ACTIVE" ? "Active" : account.status === "APPROVED" ? "Approved" : "Submitted and pending approval",
      submittedAndPendingApproval: account.status === "SUBMITTED",
      approved: account.status === "APPROVED",
      active: account.status === "ACTIVE",
    },
    currency: { code: product?.currencyCode ?? "USD", decimalPlaces: 2 },
    summary: {
      currency: { code: product?.currencyCode ?? "USD" },
      totalDeposits: money(account.transactions.filter((tx) => tx.kind === "deposit").reduce((s, tx) => s + tx.cents, 0)),
      totalWithdrawals: money(account.transactions.filter((tx) => tx.kind === "withdrawal").reduce((s, tx) => s + tx.cents, 0)),
      accountBalance: money(account.balanceCents),
      availableBalance: money(account.balanceCents),
    },
  };
  if (withTransactions) {
    view.transactions = [...account.transactions].reverse().map((tx) => ({
      id: tx.id,
      transactionType: { id: tx.kind === "deposit" ? 1 : 2, value: tx.label, deposit: tx.kind === "deposit", withdrawal: tx.kind === "withdrawal" },
      accountId: account.id,
      accountNo: account.accountNo,
      date: dateArray(tx.date),
      amount: money(tx.cents),
      runningBalance: money(tx.runningCents),
      reversed: false,
      submittedOnDate: dateArray(tx.date),
    }));
  }
  return view;
}

function post(account, kind, cents, date, label, receiptNumber) {
  if (account.status !== "ACTIVE") {
    throw domain("error.msg.savingsaccount.transaction.account.is.not.active", "Transaction is not allowed. Account is not active.");
  }
  if (kind === "withdrawal" && account.balanceCents < cents) {
    throw domain("error.msg.savingsaccount.transaction.insufficient.account.balance", "Insufficient account balance.");
  }
  account.balanceCents += kind === "deposit" ? cents : -cents;
  const tx = { id: next("transaction"), kind, label, cents, date, runningCents: account.balanceCents, receiptNumber };
  account.transactions.push(tx);
  return tx;
}

const app = express();
app.use(express.json());

app.get("/", (_req, res) => res.redirect("/console"));
app.get("/console", (_req, res) => res.sendFile(path.join(__dirname, "console.html")));
app.get("/console/state", (_req, res) =>
  res.json({
    clients: state.clients,
    accounts: state.accounts.map((account) => accountView(account, true)),
    transfers: state.transfers.slice(-50).reverse(),
  })
);

app.use(BASE, (req, res, next) => {
  const header = req.headers.authorization || "";
  const [user, pass] = Buffer.from(header.replace(/^Basic /, ""), "base64").toString().split(":");
  if (user !== USERNAME || pass !== PASSWORD) {
    return res.status(401).json({ developerMessage: "Invalid authentication details were passed in api request.", httpStatusCode: "401" });
  }
  if (req.headers["fineract-platform-tenantid"] !== TENANT) {
    return res.status(401).json({ developerMessage: "No tenant identifier found: Add request header of 'Fineract-Platform-TenantId'", httpStatusCode: "401" });
  }
  next();
});

const route = (handler) => (req, res) => {
  try {
    const result = handler(req);
    persist();
    res.json(result);
  } catch (error) {
    if (!(error instanceof ApiError)) {
      console.error(error);
      return res.status(500).json({ developerMessage: error.message, httpStatusCode: "500" });
    }
    res.status(error.status).json({
      developerMessage: error.status === 400 ? "The request was invalid. This typically will happen due to validation errors which are provided." : error.message,
      httpStatusCode: String(error.status),
      defaultUserMessage: error.status === 400 ? "Validation errors exist." : error.message,
      userMessageGlobalisationCode: error.status === 400 ? "validation.msg.validation.errors.exist" : error.code,
      errors: [{ developerMessage: error.message, defaultUserMessage: error.message, userMessageGlobalisationCode: error.code, parameterName: error.parameterName ?? "id" }],
    });
  }
};

app.get(`${BASE}/offices`, route(() => [{ id: 1, name: "Head Office", nameDecorated: "Head Office", externalId: "1", openingDate: [2009, 1, 1], hierarchy: "." }]));

app.get(`${BASE}/paymenttypes`, route(() => state.paymentTypes));
app.post(`${BASE}/paymenttypes`, route((req) => {
  const name = required(req.body, "name");
  required(req.body, "position");
  const item = { id: next("paymentType"), name, description: req.body.description, isCashPayment: Boolean(req.body.isCashPayment), position: req.body.position };
  state.paymentTypes.push(item);
  return { resourceId: item.id };
}));

app.get(`${BASE}/savingsproducts`, route(() => state.products));
app.post(`${BASE}/savingsproducts`, route((req) => {
  const body = req.body;
  for (const field of ["name", "shortName", "currencyCode", "digitsAfterDecimal", "nominalAnnualInterestRate", "interestCompoundingPeriodType", "interestPostingPeriodType", "interestCalculationType", "interestCalculationDaysInYearType", "accountingRule", "locale"]) {
    required(body, field);
  }
  if (String(body.shortName).length > 8) throw validation("shortName", "The parameter `shortName` exceeds max length of 8.");
  if (state.products.some((item) => item.name === body.name)) {
    throw domain("error.msg.product.savings.duplicate.name", `Savings product with name \`${body.name}\` already exists`);
  }
  const product = { id: next("product"), name: body.name, shortName: body.shortName, description: body.description, currencyCode: body.currencyCode, digitsAfterDecimal: body.digitsAfterDecimal };
  state.products.push(product);
  return { resourceId: product.id };
}));

app.get(`${BASE}/clients`, route((req) => {
  const items = state.clients.filter((client) => !req.query.externalId || client.externalId === req.query.externalId);
  return { totalFilteredRecords: items.length, pageItems: items };
}));
app.get(`${BASE}/clients/:id`, route((req) => findClient(req.params.id)));
app.get(`${BASE}/clients/:id/accounts`, route((req) => {
  findClient(req.params.id);
  return {
    savingsAccounts: state.accounts
      .filter((account) => account.clientId === Number(req.params.id))
      .map((account) => {
        const view = accountView(account, false);
        return { id: view.id, accountNo: view.accountNo, productId: account.productId, productName: view.savingsProductName, status: view.status, currency: view.currency, accountBalance: view.summary.accountBalance };
      }),
  };
}));
app.post(`${BASE}/clients`, route((req) => {
  const body = req.body;
  if (Number(required(body, "officeId")) !== 1) throw notFound("error.msg.office.id.invalid", `Office with identifier ${body.officeId} does not exist`);
  const firstname = required(body, "firstname");
  const lastname = required(body, "lastname");
  if (body.active) parseDate(body.activationDate, "activationDate");
  if (body.externalId && state.clients.some((client) => client.externalId === body.externalId)) {
    throw domain("error.msg.client.duplicate.externalId", `Client with externalId \`${body.externalId}\` already exists`);
  }
  const id = next("client");
  const client = { id, accountNo: String(id).padStart(9, "0"), externalId: body.externalId, firstname, lastname, displayName: `${firstname} ${lastname}`, officeId: 1, officeName: "Head Office", active: Boolean(body.active), status: { id: 300, code: "clientStatusType.active", value: "Active" } };
  state.clients.push(client);
  return { officeId: 1, clientId: id, resourceId: id };
}));

app.get(`${BASE}/savingsaccounts`, route(() => ({ totalFilteredRecords: state.accounts.length, pageItems: state.accounts.map((account) => accountView(account, false)) })));
app.get(`${BASE}/savingsaccounts/:id`, route((req) => accountView(findAccount(req.params.id), req.query.associations === "transactions")));
app.post(`${BASE}/savingsaccounts`, route((req) => {
  const body = req.body;
  const client = findClient(required(body, "clientId"));
  const productId = Number(required(body, "productId"));
  if (!state.products.some((product) => product.id === productId)) throw notFound("error.msg.savingsproduct.id.invalid", `Savings product with identifier ${productId} does not exist`);
  parseDate(body.submittedOnDate, "submittedOnDate");
  const id = next("account");
  state.accounts.push({ id, accountNo: String(id).padStart(9, "0"), externalId: body.externalId, clientId: client.id, productId, status: "SUBMITTED", balanceCents: 0, transactions: [] });
  return { officeId: 1, clientId: client.id, savingsId: id, resourceId: id };
}));

app.post(`${BASE}/savingsaccounts/:id`, route((req) => {
  const account = findAccount(req.params.id);
  const command = req.query.command;
  if (command === "approve") {
    parseDate(req.body.approvedOnDate, "approvedOnDate");
    if (account.status !== "SUBMITTED") throw domain("error.msg.savingsaccount.approve.not.in.submitted.and.pending.state", "Savings account is not in submitted and pending approval state");
    account.status = "APPROVED";
  } else if (command === "activate") {
    parseDate(req.body.activatedOnDate, "activatedOnDate");
    if (account.status !== "APPROVED") throw domain("error.msg.savingsaccount.activate.not.in.approved.state", "Savings account is not in approved state");
    account.status = "ACTIVE";
  } else {
    throw new ApiError(400, "error.msg.command.unsupported", `Unrecognized command \`${command}\``);
  }
  return { officeId: 1, clientId: account.clientId, savingsId: account.id, resourceId: account.id, changes: { status: account.status } };
}));

app.post(`${BASE}/savingsaccounts/:id/transactions`, route((req) => {
  const account = findAccount(req.params.id);
  const body = req.body;
  const date = parseDate(body.transactionDate, "transactionDate");
  const cents = toCents(body.transactionAmount, "transactionAmount");
  if (!body.paymentTypeId) throw validation("paymentTypeId", "The parameter `paymentTypeId` is mandatory.");
  if (!state.paymentTypes.some((type) => type.id === Number(body.paymentTypeId))) throw notFound("error.msg.paymenttype.id.invalid", `Payment type with identifier ${body.paymentTypeId} does not exist`);
  const command = req.query.command;
  if (command !== "deposit" && command !== "withdrawal") throw new ApiError(400, "error.msg.command.unsupported", `Unrecognized command \`${command}\``);
  const tx = post(account, command, cents, date, command === "deposit" ? "Deposit" : "Withdrawal", body.receiptNumber);
  return { officeId: 1, clientId: account.clientId, savingsId: account.id, resourceId: tx.id, changes: { transactionAmount: money(cents) } };
}));

app.get(`${BASE}/accounttransfers`, route(() => ({ totalFilteredRecords: state.transfers.length, pageItems: state.transfers })));
app.post(`${BASE}/accounttransfers`, route((req) => {
  const body = req.body;
  for (const field of ["fromOfficeId", "fromClientId", "fromAccountType", "fromAccountId", "toOfficeId", "toClientId", "toAccountType", "toAccountId", "transferAmount", "transferDescription"]) {
    required(body, field);
  }
  const date = parseDate(body.transferDate, "transferDate");
  const cents = toCents(body.transferAmount, "transferAmount");
  const from = findAccount(body.fromAccountId);
  const to = findAccount(body.toAccountId);
  if (from.clientId !== Number(body.fromClientId) || to.clientId !== Number(body.toClientId)) {
    throw domain("error.msg.accounttransfer.client.mismatch", "Account does not belong to the client supplied");
  }
  if (from.id === to.id) throw domain("error.msg.accounttransfer.same.account", "Source and destination of a transfer cannot be the same account");
  if (to.status !== "ACTIVE") throw domain("error.msg.savingsaccount.transaction.account.is.not.active", "Transaction is not allowed. Account is not active.");
  post(from, "withdrawal", cents, date, "Withdrawal", undefined);
  post(to, "deposit", cents, date, "Deposit", undefined);
  const transfer = { id: next("transfer"), fromAccountId: from.id, toAccountId: to.id, transferAmount: money(cents), transferDate: dateArray(date), transferDescription: body.transferDescription };
  state.transfers.push(transfer);
  return { savingsId: from.id, resourceId: transfer.id };
}));

app.use(BASE, (_req, res) => res.status(404).json({ developerMessage: "Resource not supported by the simulator", httpStatusCode: "404" }));

app.listen(PORT, () => {
  console.log(`Fineract API simulator listening on http://localhost:${PORT}${BASE}`);
  console.log(`Core banking console at http://localhost:${PORT}/console`);
});
