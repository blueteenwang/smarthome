const test = require("node:test");
const assert = require("node:assert/strict");
const { createRouter } = require("../lib/http/router");
test("router preserves first-match priority, async completion and unmatched fallback", async () => {
  const calls = [];
  const route = (name, match) => ({
    name,
    matches: (_, path) => path === match,
    handle: async () => {
      await Promise.resolve();
      calls.push(name);
    },
  });
  const dispatch = createRouter([
    route("specific", "/fixture"),
    route("fallback", "/fixture"),
  ]);
  assert.equal(
    await dispatch({ method: "GET" }, {}, { pathname: "/fixture" }),
    true,
  );
  assert.deepEqual(calls, ["specific"]);
  assert.equal(
    await dispatch({ method: "GET" }, {}, { pathname: "/unknown" }),
    false,
  );
});
test("router rejects ambiguous registration and propagates handler failure to transport", async () => {
  const route = {
    name: "fixture",
    matches: () => true,
    handle: async () => {
      throw Error("synthetic-failure");
    },
  };
  assert.throws(() => createRouter([route, route]), /duplicate/);
  await assert.rejects(
    createRouter([route])({}, {}, { pathname: "/fixture" }),
    /synthetic-failure/,
  );
});
