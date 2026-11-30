import assert from "node:assert/strict";
import test from "node:test";
import { cleanToken, decodeReply, SessionClient, toolData } from "../dist/api.js";

test("the session client posts the observed account query without cookies", async () => {
  const client = new SessionClient("fixture-access-token", "zhCn", async (url, options) => {
    assert.equal(url, "https://web.mygtc.app/api/exchange/opt_my_account");
    assert.equal(options.method, "POST");
    const headers = new Headers(options.headers);
    assert.equal(headers.get("authorization"), "Bearer fixture-access-token");
    assert.equal(headers.get("x-app-lang"), "zhCn");
    assert.equal(headers.get("cookie"), null);
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    assert.deepEqual(JSON.parse(options.body), { type: "all", sort_type: "newest" });
    return Response.json({ code: 200, message: "success", data: [{ loginid: "1000001" }] });
  });
  assert.deepEqual(await client.read("accounts", { type: "all", sort_type: "newest" }), [{ loginid: "1000001" }]);
});

test("wallet lookup keeps an empty body and missing auth fails without a network call", async () => {
  const client = new SessionClient("fixture-access-token", "zhCn", async (url, options) => {
    assert.ok(url.endsWith("/api/report/my_wallet_report"));
    assert.equal(options.body, undefined);
    return Response.json({ code: "200", data: null });
  });
  assert.equal(await client.read("wallet"), null);
  const unauthorized = new SessionClient(undefined, "zhCn", async () => assert.fail("unexpected network call"));
  await assert.rejects(unauthorized.read("wallet"), { code: "AUTH_REQUIRED" });
  await assert.rejects(client.read("workOrders"), { code: "BROWSER_MODE_REQUIRED" });
});

test("HTTP and business failures retain their meaning without returning upstream messages", () => {
  assert.throws(() => decodeReply({ status: 401 }), { code: "AUTH_REQUIRED" });
  assert.throws(() => decodeReply({ status: 200, body: { code: 401 } }), { code: "AUTH_REQUIRED" });
  assert.throws(() => decodeReply({ status: 403 }), { code: "PERMISSION_DENIED" });
  assert.throws(() => decodeReply({ status: 429, retryAfter: "42" }), { code: "RATE_LIMITED", details: { retryAfterSeconds: 42 } });
  assert.throws(() => decodeReply({ status: 200, body: { code: 802, message: "fixture secret" } }),
    { code: "UPSTREAM_ERROR", message: "GTC Go returned an unsuccessful or unrecognized response." });
  assert.throws(() => decodeReply({ status: 302, body: { code: 200, data: {} } }), { code: "UPSTREAM_ERROR" });
  assert.throws(() => decodeReply({ status: 200, body: { code: 200 } }), { code: "UPSTREAM_ERROR" });
});

test("tool results drop credentials and signed URL parameters", () => {
  const data = { account: "1000001", access_token: "secret", bank_card_no: "secret", result: [{ refreshToken: "secret", url: "https://example.test/path?token=secret" }] };
  assert.deepEqual(toolData(data), { account: "1000001", result: [{ url: "https://example.test/path" }] });
  assert.equal(cleanToken(" Bearer fixture-access-token "), "fixture-access-token");
  assert.throws(() => cleanToken("a\r\nb"), /single access token/);
});
