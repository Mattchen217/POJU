/**
 * CJS preload: stub .css requires for tsx scripts that import React components.
 * Usage: node -r ./scripts/css-cjs-stub.cjs --import tsx scripts/test-….ts
 */
const Module = require("node:module");
Module._extensions[".css"] = function cssStub(module) {
  module.exports = {};
};
