import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { ActionManager, actionPlan, fundingSchema, matchesFundingRequest, matchesTradeCommand, parseTradeReceipt } from "../dist/actions.js";
import { prefillInPortal } from "../dist/forms.js";

const origin = "https://web.mygtc.app";
const transfer = { operation: "internal_transfer", fromAccount: "1000001", toAccount: "1000002", amount: "14.25", currency: "USD" };
const transferBody = { myloginid: transfer.fromAccount, tologinid: transfer.toAccount, amount: "14.250", amount_currency: transfer.currency };
const transferUrl = origin + "/api/cash/pay";

function portal(markup, path) {
  const dom = new JSDOM(markup, { url: origin + path, runScripts: "outside-only" });
  dom.window.HTMLElement.prototype.getClientRects = function () {
    return this.hidden ? [] : [{ width: 20, height: 10 }];
  };
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  return dom;
}

function fixtureBrowser(markup = '<main><input id="form_item_amount"><button type="submit">确认转账</button></main>', path = "/transfer") {
  const dom = portal(markup, path);
  const listeners = new Set();
  const commands = [];
  let closed = false;
  const tab = {
    onEvent(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async send(method) {
      commands.push(method);
      if (method === "Network.getResponseBody") {
        return { body: JSON.stringify({ code: 200, data: { order_id: "fixture-1000" } }), base64Encoded: false };
      }
    },
    async evaluate(source) {
      if (closed) throw new Error("closed");
      return dom.window.eval(source);
    },
    async close() { closed = true; },
  };
  return {
    dom, commands, browser: { actionTab: async () => tab, openAction: async () => {} },
    emit(method, params) { for (const listener of listeners) listener(method, params); },
  };
}

test("form preparation fills only relevant controls and leaves submit to the user", async () => {
  const mock = fixtureBrowser(
    '<main><form><label>转出账户<select><option value="1000001">Trading 1000001</option><option value="100000199">Other</option></select></label>'
    + '<label>转入账户<select><option value="1000002">Wallet 1000002</option></select></label>'
    + '<label>币种<select><option>USD</option></select></label>'
    + '<input id="form_item_amount" placeholder="请输入转账金额"><input type="password" name="password">'
    + '<button type="submit">确认转账</button></form></main>',
  );
  let submitCount = 0;
  mock.dom.window.document.querySelector("form").addEventListener("submit", () => submitCount++);
  const manager = new ActionManager(mock.browser);
  const prepared = await manager.prepare(transfer);
  assert.equal(prepared.state, "awaiting_user");
  assert.deepEqual([...prepared.filled], ["fromAccount", "toAccount", "currency", "amount"]);
  assert.equal(mock.dom.window.document.querySelector("#form_item_amount").value, "14.25");
  assert.equal(mock.dom.window.document.querySelector('[type="password"]').value, "");
  assert.equal(submitCount, 0);
  assert.deepEqual(mock.commands, ["Network.enable", "Page.bringToFront"]);
  await manager.release(prepared.actionId);
  mock.dom.window.close();
});

test("funding receipts are correlated to an exact submitted transfer", async () => {
  const mock = fixtureBrowser();
  const manager = new ActionManager(mock.browser);
  const prepared = await manager.prepare(transfer);
  await assert.rejects(manager.prepare(transfer), { code: "ACTION_IN_PROGRESS" });
  mock.emit("Network.requestWillBeSent", { requestId: "other", request: { method: "POST", url: origin + "/api/report/my_wallet_report" } });
  assert.equal((await manager.status(prepared.actionId)).state, "awaiting_user");
  mock.emit("Network.requestWillBeSent", { requestId: "expected", request: { method: "POST", url: transferUrl, postData: JSON.stringify(transferBody) } });
  assert.equal((await manager.status(prepared.actionId)).state, "submitted");
  mock.emit("Network.responseReceived", { requestId: "expected", response: { status: 200 } });
  mock.emit("Network.loadingFinished", { requestId: "expected" });
  await Promise.resolve();
  const status = await manager.status(prepared.actionId);
  assert.equal(status.state, "accepted");
  assert.deepEqual(status.receipt, { source: "http", code: 200, reference: "fixture-1000" });
  mock.dom.window.close();
});

test("deposit and withdrawal receipts use the actual account, amount and channel currency", async () => {
  const deposit = { operation: "deposit", account: "1000001", currency: "USDT", amount: "14.25" };
  const mock = fixtureBrowser('<main><input id="form_item_amount"></main>', "/deposit/pay");
  const manager = new ActionManager(mock.browser);
  const prepared = await manager.prepare(deposit);
  assert.equal(prepared.page, origin + "/deposit/pay");
  mock.emit("Network.requestWillBeSent", {
    requestId: "deposit",
    request: {
      url: origin + "/api/pay/pay", method: "POST",
      postData: JSON.stringify({ loginid: "1000001", amount: "14.25", amount_currency: "USDT" }),
    },
  });
  mock.emit("Network.responseReceived", { requestId: "deposit", response: { status: 200 } });
  mock.emit("Network.loadingFinished", { requestId: "deposit" });
  await Promise.resolve();
  assert.equal((await manager.status(prepared.actionId)).state, "accepted");
  assert.equal(matchesFundingRequest(
    { operation: "withdraw", account: "1000002", currency: "USDT", amount: "5.00" },
    { from_loginid: "1000002", amount: 5, withdraw_content: { payout_currency: "USDT" } },
  ), true);
  mock.dom.window.close();
});

test("a missing write response becomes unknown and stays blocked until reviewed release", async () => {
  const mock = fixtureBrowser();
  const manager = new ActionManager(mock.browser);
  const prepared = await manager.prepare(transfer);
  mock.emit("Network.requestWillBeSent", { requestId: "expected", request: { method: "POST", url: transferUrl, postData: JSON.stringify(transferBody) } });
  mock.emit("Network.loadingFailed", { requestId: "expected" });
  assert.equal((await manager.status(prepared.actionId)).state, "unknown");
  await assert.rejects(manager.prepare(transfer), { code: "ACTION_IN_PROGRESS" });
  assert.equal((await manager.release(prepared.actionId)).state, "released");
  mock.dom.window.close();
});

test("the trading receipt follows the observed socket and sequence", async () => {
  const mock = fixtureBrowser("<main></main>", "/trading");
  const manager = new ActionManager(mock.browser);
  const order = { operation: "close_position", account: "1000001", orderId: "2000001", volume: "0.12" };
  const prepared = await manager.prepare(order);
  const command = { seq: "fixture:9", mtCmd: 3, ticket: 2000001, loginid: "1000001", lots: 0.12 };
  const frame = (payloadData) => ({ opcode: 1, payloadData });
  mock.emit("Network.webSocketCreated", { requestId: "socket", url: "wss://apiv1.mygtc.app/ws" });
  mock.emit("Network.webSocketFrameSent", { requestId: "socket", response: frame("cmd:" + JSON.stringify(command)) });
  mock.emit("Network.webSocketFrameReceived", { requestId: "socket", response: frame('#{"event":"response","data":{"seq":"other","code":0}}') });
  assert.equal((await manager.status(prepared.actionId)).state, "submitted");
  mock.emit("Network.webSocketFrameReceived", { requestId: "socket", response: frame('#{"event":"response","data":{"seq":"fixture:9","code":0,"data":{"ticket":2000001}}}') });
  assert.deepEqual((await manager.status(prepared.actionId)).receipt, { source: "websocket", code: 0, reference: "2000001" });
  mock.dom.window.close();
});

test("unmatched payloads and offsite forms cannot produce a matching receipt", async () => {
  assert.equal(fundingSchema.safeParse({ action: { ...transfer, amount: "0" } }).success, false);
  assert.equal(matchesFundingRequest(transfer, { ...transferBody, amount: "14.26" }), false);
  assert.equal(matchesFundingRequest({ ...transfer, amount: "99999999999999.12000001" },
    { ...transferBody, amount: "99999999999999.12000002" }), false);
  assert.equal(matchesTradeCommand({ operation: "cancel_order", account: "1000001", orderId: "2000001" },
    { mtCmd: 3, loginid: "1000001", ticket: 20000010 }), false);
  assert.equal(parseTradeReceipt('#{"event":"positionadd","data":{"seq":"fixture:1","code":0}}'), undefined);

  const dom = portal('<input id="form_item_amount">', "/settings");
  const actual = await dom.window.eval("(" + prefillInPortal.toString() + ")(" + JSON.stringify(actionPlan(transfer)) + ")");
  assert.equal(actual.onActionPage, false);
  assert.equal(dom.window.document.querySelector("#form_item_amount").value, "");
  dom.window.close();
});
