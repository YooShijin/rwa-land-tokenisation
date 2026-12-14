process.env.REPORT_GAS = "true";
const hre = require("hardhat");

hre.run("test").then((failures) => {
  process.exitCode = failures ? 1 : 0;
});
