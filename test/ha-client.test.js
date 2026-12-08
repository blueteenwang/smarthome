const test = require("node:test"),
  assert = require("node:assert/strict"),
  http = require("node:http");
const { createHaClient } = require("../lib/adapters/ha-client");
test("HA adapter reads current connection config, preserves URL prefix and decodes split UTF-8", async (t) => {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ path: req.url, authorization: req.headers.authorization });
    res.writeHead(200, { "Content-Type": "application/json" });
    const body = Buffer.from(JSON.stringify({ name: "虚构测试摄像头" }));
    for (const byte of body) res.write(Buffer.from([byte]));
    res.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const config = {
    homeAssistant: {
      url: "http://127.0.0.1:" + server.address().port + "/fixture-prefix",
      token: "synthetic-before",
    },
  };
  const client = createHaClient({ config, cameraUpstreams: new Set() });
  assert.equal(
    (await client.haRequest("GET", "/api/states")).name,
    "虚构测试摄像头",
  );
  config.homeAssistant = { ...config.homeAssistant, token: "synthetic-after" };
  await client.haRequest("GET", "/api/states");
  assert.deepEqual(requests, [
    {
      path: "/fixture-prefix/api/states",
      authorization: "Bearer synthetic-before",
    },
    {
      path: "/fixture-prefix/api/states",
      authorization: "Bearer synthetic-after",
    },
  ]);
});
