require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
require("hardhat-gas-reporter");
require("solidity-coverage");
const path = require("path");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

const SOLC_VERSION = "0.8.24";

subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async (args, hre, runSuper) => {
  if (args.solcVersion !== SOLC_VERSION) return runSuper();
  const solc = require("solc");
  return {
    compilerPath: require.resolve("solc/soljson.js"),
    isSolcJs: true,
    version: args.solcVersion,
    longVersion: solc.version(),
  };
});

const MNEMONIC = process.env.MNEMONIC || "test test test test test test test test test test test junk";

module.exports = {
  solidity: {
    version: SOLC_VERSION,
    settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: "cancun", viaIR: true },
  },
  networks: {
    hardhat: { chainId: 31337, accounts: { mnemonic: MNEMONIC, count: 20 } },
    localhost: { url: process.env.RPC_URL || "http://127.0.0.1:8545", chainId: 31337, accounts: { mnemonic: MNEMONIC, count: 20 } },
    sepolia: {
      url: process.env.SEPOLIA_RPC_URL || "",
      accounts: process.env.MNEMONIC ? { mnemonic: process.env.MNEMONIC } : [],
    },
  },
  paths: { root: path.resolve(__dirname) },
  mocha: { timeout: 60000 },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
    outputFile: path.join(__dirname, "gas-report.txt"),
    noColors: true,
    excludeContracts: ["ReentrantTrader"],
  },
};
