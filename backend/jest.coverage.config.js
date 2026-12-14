const base = require("./jest.config");

module.exports = {
  ...base,
  collectCoverage: true,
  collectCoverageFrom: [
    "src/libs/common/money.ts",
    "src/libs/database/memory.repository.ts",
    "src/libs/auth/auth.ts",
    "src/libs/blockchain/tx-queue.ts",
    "src/platform/market/permit.ts",
    "src/issuer/purchases/purchases.service.ts",
    "src/issuer/redemptions/redemptions.service.ts",
    "src/issuer/reserve-attestation/reserve-report.ts",
    "src/issuer/reserve-attestation/reserve-attestation.service.ts",
  ],
  coverageDirectory: "coverage",
  coverageReporters: ["text", "text-summary", "lcov"],
  coverageThreshold: { global: { statements: 80, branches: 80, functions: 80, lines: 80 } },
};
