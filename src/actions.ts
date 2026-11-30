import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import * as z from "zod/v4";
import { businessCode, GTC_ORIGIN, GtcError, isObject } from "./api.js";
import type { GtcBrowser } from "./browser.js";
import type { ChromeTab } from "./cdp.js";
import { prefillInPortal, type Field, type FormPlan, type FormResult } from "./forms.js";

const decimal = z.string().regex(/^\d{1,14}(?:\.\d{1,8})?$/).describe("Decimal string");
const positiveDecimal = decimal.refine((value) => Number(value) > 0, "Use a positive decimal");
const account = z.string().regex(/^\d{1,18}$/);
const fundingAccount = z.string().trim().min(1).max(64).describe("GTC Go account number or exact wallet label");
const symbol = z.string().trim().min(1).max(40);
const orderId = z.string().regex(/^\d{1,18}$/);
const currency = z.string().trim().regex(/^[A-Z0-9]{2,10}$/).describe("Uppercase currency code");
const limits = { stopLoss: decimal.optional(), takeProfit: decimal.optional() };

const funding = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("deposit"), account: fundingAccount,
    currency: currency.describe("Payment channel currency"),
    amount: positiveDecimal.describe("Deposit amount in USD as shown by GTC Go"),
  }),
  z.strictObject({ operation: z.literal("withdraw"), account: fundingAccount, currency, amount: positiveDecimal }),
  z.strictObject({
    operation: z.literal("internal_transfer"), fromAccount: fundingAccount, toAccount: fundingAccount,
    currency, amount: positiveDecimal,
  }),
]);

const trade = z.discriminatedUnion("operation", [
  z.strictObject({
    operation: z.literal("place_market"), account, symbol, side: z.enum(["buy", "sell"]),
    volume: positiveDecimal, ...limits,
  }),
  z.strictObject({
    operation: z.literal("place_pending"), account, symbol,
    orderType: z.enum(["buy_limit", "sell_limit", "buy_stop", "sell_stop"]),
    volume: positiveDecimal, price: positiveDecimal, ...limits,
  }),
  z.strictObject({
    operation: z.literal("modify_order"), account, orderId,
    orderView: z.enum(["positions", "pending"]).default("pending"), price: positiveDecimal.optional(), ...limits,
  }),
  z.strictObject({ operation: z.literal("cancel_order"), account, orderId }),
  z.strictObject({ operation: z.literal("close_position"), account, orderId, volume: positiveDecimal.optional() }),
]);

export const fundingSchema = z.strictObject({ action: funding });
export const tradeSchema = z.strictObject({ action: trade });

export type Action = z.output<typeof funding> | z.output<typeof trade>;
type State = "awaiting_user" | "submitted" | "accepted" | "failed" | "unknown" | "released";
type Receipt = { source: "http" | "websocket"; code: number; reference?: string };
type InFlight = { key: string; kind: Receipt["source"]; deadline: number; status?: number };
type ActionRecord = {
  actionId: string;
  action: Action;
  plan: FormPlan;
  tab?: ChromeTab;
  stop?: () => void;
  form?: FormResult;
  state: State;
  filling: boolean;
  ready: boolean;
  inFlight?: InFlight;
  receipt?: Receipt;
};

const submitPaths: Partial<Record<Action["operation"], string>> = {
  deposit: "/api/pay/pay",
  internal_transfer: "/api/cash/pay",
  withdraw: "/api/pay/withdraw",
  modify_order: "/api/trade/order_modify",
};
const pendingTypes = { buy_limit: 2, sell_limit: 3, buy_stop: 4, sell_stop: 5 } as const;
const tradeActions = new Set<Action["operation"]>([
  "place_market", "place_pending", "modify_order", "cancel_order", "close_position",
]);

function choice(name: string, value: string, label: string, extra: Partial<Field> = {}): Field {
  return { name, value, label, kind: "choice", ...extra };
}

function input(name: string, value: string | undefined, label: string, selector?: string): Field[] {
  return value === undefined ? [] : [{ name, value, label, kind: "input", selector }];
}

export function actionPlan(action: Action): FormPlan {
  if (action.operation === "internal_transfer") {
    return {
      path: "/transfer",
      fields: [
        choice("fromAccount", action.fromAccount, "转出账户|轉出帳戶|from account", { identifier: true, opener: "^(请选择转出账户|請選擇轉出帳戶|select (a )?source account)$" }),
        choice("toAccount", action.toAccount, "转入账户|轉入帳戶|to account", { identifier: true, opener: "^(请选择转入账户|請選擇轉入帳戶|select (a )?destination account)$" }),
        choice("currency", action.currency, "币种|幣種|货币|貨幣|currency"),
        ...input("amount", action.amount, "转账金额|轉帳金額|transfer amount", "#form_item_amount"),
      ],
    };
  }
  if (action.operation === "deposit" || action.operation === "withdraw") {
    const withdrawal = action.operation === "withdraw";
    return {
      path: withdrawal ? "/withdraw" : "/deposit/pay",
      fields: [
        choice("currency", action.currency, "币种|幣種|货币|貨幣|currency"),
        choice("account", action.account, "账户|帳戶|账号|帳號|account|loginid", {
          identifier: true, selector: withdrawal ? undefined : ".deposit-pay-account-item .ant-select",
        }),
        ...input("amount", action.amount,
          withdrawal ? "出金金额|出金金額|提现金额|withdraw(al)? amount" : "入金金额|入金金額|存款金额|deposit amount",
          "#form_item_amount,input[name=amount],input[id$=_money]"),
      ],
    };
  }

  const fields: Field[] = [
    choice("account", action.account, "交易账户|交易帳戶|账户|帳戶|account|loginid", {
      identifier: true, selector: ".ant-select",
    }),
  ];
  if (action.operation === "place_market" || action.operation === "place_pending") {
    fields.push(choice("symbol", action.symbol, "商品|品种|品種|symbol"));
    if (action.operation === "place_market") {
      fields.push(choice("side", action.side === "buy" ? "买入" : "卖出", "方向|side"));
    } else {
      fields.push(choice("orderType", {
        buy_limit: "限价买入", sell_limit: "限价卖出", buy_stop: "止损买入", sell_stop: "止损卖出",
      }[action.orderType], "订单类型|訂單類型|order type"));
    }
  }
  if ("volume" in action) fields.push(...input("volume", action.volume, "手数|手數|交易量|volume|lots", "input[name=lots],input[name=volume]"));
  if ("price" in action) fields.push(...input("price", action.price, "委托价格|開倉價格|开仓价格|订单价格|order price|open price", "input[name=price],input[id$=_price]"));
  if ("stopLoss" in action) fields.push(...input("stopLoss", action.stopLoss, "止损|止損|stop loss", "input[name=sl],input[name=stopLoss]"));
  if ("takeProfit" in action) fields.push(...input("takeProfit", action.takeProfit, "止盈|take profit", "input[name=tp],input[name=takeProfit]"));
  const order = "orderId" in action ? {
    id: action.orderId,
    view: action.operation === "close_position" ? "positions" as const
      : action.operation === "modify_order" ? action.orderView : "pending" as const,
  } : undefined;
  return { path: "/trading", fields, order };
}

function reference(value: unknown): string | undefined {
  if (typeof value !== "string" && !Number.isSafeInteger(value)) return undefined;
  return /^[a-z0-9_-]{1,64}$/i.test(String(value)) ? String(value) : undefined;
}

function sameValue(actual: unknown, expected: string | undefined): boolean {
  return expected === undefined || (typeof actual === "string" || typeof actual === "number") && String(actual) === expected;
}

function sameAmount(actual: unknown, expected: string | undefined): boolean {
  if (expected === undefined) return true;
  if ((typeof actual !== "string" && typeof actual !== "number") || !/^\d+(\.\d+)?$/.test(String(actual))) return false;
  const canonical = (amount: string) => {
    const [integral, fractional = ""] = amount.split(".");
    return integral.replace(/^0+(?=\d)/, "") + "." + fractional.replace(/0+$/, "");
  };
  return canonical(String(actual)) === canonical(expected);
}

function parseObject(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== "string" || value.length > 48_000) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return isObject(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function matchesTradeCommand(action: Action, command: Record<string, unknown>): boolean {
  if (!("account" in action) || !sameValue(command.loginid, action.account)) return false;
  const mtCmd = Number(command.mtCmd);
  if (action.operation === "place_market" || action.operation === "place_pending") {
    const expected = action.operation === "place_market" ? (action.side === "buy" ? 0 : 1) : pendingTypes[action.orderType];
    return mtCmd === 1 && sameValue(command.cmd, String(expected))
      && sameValue(command.symbol, action.symbol) && sameAmount(command.lots ?? command.volume, action.volume)
      && sameAmount(command.sl, action.stopLoss) && sameAmount(command.tp, action.takeProfit)
      && (action.operation === "place_market" || sameAmount(command.price, action.price));
  }
  if (!("orderId" in action) || !sameValue(command.ticket, action.orderId)) return false;
  if (action.operation === "modify_order") {
    return mtCmd === 5 && sameAmount(command.price, action.price)
      && sameAmount(command.sl, action.stopLoss) && sameAmount(command.tp, action.takeProfit);
  }
  return mtCmd === 3 && (action.operation === "cancel_order" || sameAmount(command.lots, action.volume));
}

export function matchesFundingRequest(action: Action, payload: Record<string, unknown>): boolean {
  if (action.operation === "internal_transfer") {
    return sameValue(payload.myloginid, action.fromAccount)
      && sameValue(payload.tologinid, action.toAccount)
      && sameAmount(payload.amount, action.amount)
      && sameValue(payload.amount_currency, action.currency);
  }
  if (action.operation === "deposit") {
    return sameValue(payload.loginid, action.account)
      && sameAmount(payload.amount, action.amount)
      && sameValue(payload.amount_currency, action.currency);
  }
  if (action.operation === "withdraw") {
    const content = isObject(payload.withdraw_content) ? payload.withdraw_content : payload;
    return sameValue(payload.from_loginid, action.account)
      && sameAmount(payload.amount ?? content.withdraw_amount, action.amount)
      && sameValue(payload.currency ?? content.payout_currency, action.currency);
  }
  return false;
}

export function parseTradeReceipt(frame: string): { seq: string; code: number; reference?: string } | undefined {
  if (!frame.startsWith("#{")) return undefined;
  const message = parseObject(frame.slice(1));
  if (message?.event !== "response" || !isObject(message.data) || typeof message.data.seq !== "string") return undefined;
  const code = businessCode(message.data);
  if (code === undefined) return undefined;
  const data = isObject(message.data.data) ? message.data.data : undefined;
  return { seq: message.data.seq, code, reference: reference(data?.ticket ?? data?.order_id) };
}

export class ActionManager {
  private readonly actions = new Map<string, ActionRecord>();
  private active?: string;

  constructor(private readonly browser: GtcBrowser) {}

  async prepare(action: Action) {
    const current = this.active && this.actions.get(this.active);
    if (current) {
      this.expire(current);
      throw new GtcError("ACTION_IN_PROGRESS", "Finish or release the current GTC Go action first.", { actionId: current.actionId });
    }
    if (action.operation === "internal_transfer" && action.fromAccount === action.toAccount) {
      throw new GtcError("FORM_UNAVAILABLE", "Choose different source and destination accounts.");
    }
    if (action.operation === "modify_order" && action.price === undefined && action.stopLoss === undefined && action.takeProfit === undefined) {
      throw new GtcError("FORM_UNAVAILABLE", "Specify at least one order parameter to modify.");
    }

    const actionId = randomUUID();
    const record: ActionRecord = { actionId, action, plan: actionPlan(action), state: "awaiting_user", filling: false, ready: false };
    this.actions.set(actionId, record);
    this.active = actionId;
    if (this.actions.size > 32) {
      const oldest = this.actions.keys().next().value;
      if (oldest) this.actions.delete(oldest);
    }

    try {
      record.tab = await this.browser.actionTab();
      this.observe(record, record.tab);
      await record.tab.send("Network.enable", { maxPostDataSize: 8192 });
      await this.browser.openAction(record.tab, record.plan.path);
      await delay(500);
      await this.fillForm(record);
      record.ready = true;
      return this.describe(record);
    } catch (error) {
      record.stop?.();
      await record.tab?.close();
      this.actions.delete(actionId);
      this.active = undefined;
      throw error;
    }
  }

  async fill(actionId: string) {
    const record = this.find(actionId);
    if (record.state !== "awaiting_user" || record.filling || !record.ready) {
      throw new GtcError("ACTION_IN_PROGRESS", "This action cannot be edited in its current state.", { actionId });
    }
    await this.fillForm(record);
    return this.describe(record);
  }

  async status(actionId: string) {
    const record = this.find(actionId);
    this.expire(record);
    if (record.state === "awaiting_user" && record.ready && !record.filling) {
      try {
        await record.tab?.evaluate("true");
      } catch {
        this.unknown(record);
      }
    }
    return this.describe(record);
  }

  async release(actionId: string) {
    const record = this.find(actionId);
    this.expire(record);
    if (record.state === "submitted" || record.filling || !record.ready) {
      throw new GtcError("ACTION_IN_PROGRESS", "Wait for the current operation to finish before releasing it.", { actionId });
    }
    if (record.state === "awaiting_user" || record.state === "unknown") {
      this.finish(record, "released");
      await record.tab?.close();
    }
    return this.describe(record);
  }

  private find(actionId: string): ActionRecord {
    const record = this.actions.get(actionId);
    if (!record) throw new GtcError("ACTION_NOT_FOUND", "The action is unavailable in this MCP session.");
    return record;
  }

  private async fillForm(record: ActionRecord): Promise<void> {
    record.filling = true;
    try {
      await record.tab?.send("Page.bringToFront");
      record.form = await record.tab?.evaluate<FormResult>(
        "(" + prefillInPortal.toString() + ")(" + JSON.stringify(record.plan) + ")",
      );
    } finally {
      record.filling = false;
    }
  }

  private describe(record: ActionRecord) {
    return {
      actionId: record.actionId,
      state: record.state,
      action: record.action,
      page: GTC_ORIGIN + record.plan.path,
      filled: record.form?.filled ?? [],
      needsInput: record.form?.needsInput ?? record.plan.fields.map((field) => field.name),
      orderLocated: record.form?.orderLocated,
      receipt: record.receipt,
    };
  }

  private expire(record: ActionRecord): void {
    if (record.state === "submitted" && record.inFlight && Date.now() >= record.inFlight.deadline) {
      this.unknown(record);
    }
  }

  private unknown(record: ActionRecord): void {
    record.inFlight = undefined;
    record.state = "unknown";
  }

  private finish(record: ActionRecord, state: State, receipt?: Receipt): void {
    record.inFlight = undefined;
    record.receipt = receipt;
    record.state = state;
    record.stop?.();
    if (this.active === record.actionId) this.active = undefined;
  }

  private observe(record: ActionRecord, tab: ChromeTab): void {
    const tradingSockets = new Set<string>();
    const watchedPath = submitPaths[record.action.operation];
    record.stop = tab.onEvent((method, params) => {
      const { requestId } = params;
      if (typeof requestId !== "string") return;
      if (method === "Network.webSocketCreated" && typeof params.url === "string") {
        try {
          const url = new URL(params.url);
          if (url.origin === "wss://apiv1.mygtc.app" && url.pathname === "/ws") tradingSockets.add(requestId);
        } catch {
          // Only the observed GTC socket origin participates in receipt tracking.
        }
        return;
      }
      if (method === "Network.webSocketClosed") {
        tradingSockets.delete(requestId);
        if (record.inFlight?.kind === "websocket" && record.inFlight.key.startsWith(requestId + "/")) this.unknown(record);
        return;
      }
      if (!record.ready || record.state === "unknown") return;

      if (method === "Network.requestWillBeSent" && isObject(params.request) && watchedPath
        && params.request.method === "POST" && params.request.url === GTC_ORIGIN + watchedPath) {
        const payload = parseObject(params.request.postData);
        const match = payload && (record.action.operation === "modify_order"
          ? matchesTradeCommand(record.action, { ...payload, mtCmd: 5 })
          : matchesFundingRequest(record.action, payload));
        if (!match || record.state !== "awaiting_user") {
          this.unknown(record);
          return;
        }
        record.state = "submitted";
        record.inFlight = { kind: "http", key: requestId, deadline: Date.now() + 45_000 };
        return;
      }
      if (tradingSockets.has(requestId) && tradeActions.has(record.action.operation) && isObject(params.response)) {
        this.observeTrade(record, method, requestId, params.response);
      }

      if (record.inFlight?.kind !== "http" || record.inFlight.key !== requestId) return;
      if (method === "Network.responseReceived" && isObject(params.response) && typeof params.response.status === "number") {
        record.inFlight.status = params.response.status;
      }
      if (method === "Network.loadingFailed") this.unknown(record);
      if (method === "Network.loadingFinished") void this.finishHttp(record, tab, requestId);
    });
  }

  private observeTrade(record: ActionRecord, method: string, requestId: string, frame: Record<string, unknown>): void {
    if (typeof frame.payloadData !== "string" || frame.payloadData.length > 48_000) return;
    const text = frame.opcode === 2 ? Buffer.from(frame.payloadData, "base64").toString("utf8") : frame.payloadData;
    if (method === "Network.webSocketFrameSent" && text.startsWith("cmd:")) {
      const command = parseObject(text.slice(4));
      if (!command || typeof command.seq !== "string") return;
      if (record.state !== "awaiting_user" || !matchesTradeCommand(record.action, command)) {
        this.unknown(record);
        return;
      }
      record.state = "submitted";
      record.inFlight = { kind: "websocket", key: requestId + "/" + command.seq, deadline: Date.now() + 45_000 };
    }
    if (method === "Network.webSocketFrameReceived" && record.inFlight?.kind === "websocket") {
      const reply = parseTradeReceipt(text);
      if (reply && record.inFlight.key === requestId + "/" + reply.seq) {
        this.finish(record, reply.code === 0 ? "accepted" : "failed", {
          source: "websocket", code: reply.code, reference: reply.reference,
        });
      }
    }
  }

  private async finishHttp(record: ActionRecord, tab: ChromeTab, requestId: string): Promise<void> {
    const sent = record.inFlight;
    try {
      const reply = await tab.send<{ body: string; base64Encoded: boolean }>("Network.getResponseBody", { requestId });
      if (sent !== record.inFlight || sent?.key !== requestId) return;
      const envelope = parseObject(reply.base64Encoded ? Buffer.from(reply.body, "base64").toString("utf8") : reply.body);
      const code = businessCode(envelope);
      if (sent.status !== 200 || code === undefined) {
        this.unknown(record);
        return;
      }
      const data = isObject(envelope?.data) ? envelope.data : undefined;
      this.finish(record, code === 200 ? "accepted" : "failed", {
        source: "http", code, reference: reference(data?.order_id ?? data?.order_no ?? data?.ticket),
      });
    } catch {
      if (sent === record.inFlight) this.unknown(record);
    }
  }
}
