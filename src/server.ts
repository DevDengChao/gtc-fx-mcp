import { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod/v4";
import { cleanToken, GtcError, isLanguageTag, SessionClient, toolData, type Mode, type Payload, type ReadOperation } from "./api.js";
import { GtcBrowser } from "./browser.js";
import { ActionManager, fundingSchema, tradeSchema } from "./actions.js";

const noArguments = z.strictObject({});
const account = z.string().regex(/^\d{1,18}$/).describe("GTC Go trading account number");
const numericAccount = account.refine((value) => Number.isSafeInteger(Number(value)), "Use an account number supported by this report");
const exchange = z.string().trim().min(1).max(96).describe("GTC Go trading server name");
const page = z.int().min(1).default(1);
const pageSize = z.int().min(1).max(100).default(20);
const pagination = { page, pageSize };
const keyword = z.string().trim().max(120).default("");
const filter = z.string().trim().max(40).default("");
const dates = {
  from: z.iso.datetime({ offset: true }).describe("Start time with timezone"),
  to: z.iso.datetime({ offset: true }).describe("End time with timezone"),
};
const actionId = z.uuid().describe("Action ID returned by a prepare tool");
const readAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true };
const formAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };

function result(payload: Record<string, unknown>, isError?: boolean) {
  return {
    structuredContent: payload,
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    ...(isError ? { isError: true } : {}),
  };
}

function timeRange(from: string, to: string, epoch = false): Payload {
  const start = new Date(from);
  const end = new Date(to);
  if (start >= end) {
    throw new GtcError("UPSTREAM_ERROR", "The start time must be earlier than the end time.");
  }
  const datetime = (date: Date) => date.toISOString().slice(0, 19).replace("T", " ");
  return {
    start_time_dt: datetime(start),
    end_time_dt: datetime(end),
    ...(epoch ? { start_time: Math.floor(start.valueOf() / 1000), end_time: Math.floor(end.valueOf() / 1000) } : {}),
  };
}

export function createServer(version: string, env: NodeJS.ProcessEnv = process.env) {
  const token = cleanToken(env.GTC_GO_ACCESS_TOKEN);
  const requested = env.GTC_AUTH_MODE ?? (token ? "session" : "browser");
  if (requested !== "session" && requested !== "browser") {
    throw new Error("GTC_AUTH_MODE must be session or browser.");
  }
  const mode: Mode = requested;
  const language = env.GTC_APP_LANG ?? "zhCn";
  if (!isLanguageTag(language)) throw new Error("GTC_APP_LANG must be a GTC Go language tag.");

  const browser = mode === "browser" ? new GtcBrowser(language) : undefined;
  const client = browser ?? new SessionClient(token, language);
  const server = new McpServer({ name: "gtc-fx-mcp", version });

  function tool<Schema extends z.ZodType>(
    name: string, description: string, schema: Schema,
    run: (input: z.output<Schema>) => Promise<unknown>,
    annotations = readAnnotations,
  ) {
    server.registerTool(name, { description, inputSchema: schema as z.ZodType, annotations }, async (input) => {
      try {
        return result({ data: toolData(await run(input as z.output<Schema>)) });
      } catch (error) {
        if (error instanceof GtcError) {
          return result({ error: { code: error.code, message: error.message, ...error.details } }, true);
        }
        return result({ error: { code: "INTERNAL_ERROR", message: "The GTC Go tool could not complete the operation." } }, true);
      }
    });
  }

  function query<Schema extends z.ZodType>(
    name: string, description: string, schema: Schema, operation: ReadOperation,
    payload: (input: z.output<Schema>) => Payload | undefined,
  ) {
    tool(name, description, schema, (input) => client.read(operation, payload(input)));
  }

  const accountsSchema = z.strictObject({
    type: z.enum(["all", "live", "demo", "archived"]).default("all"),
    sort: z.string().trim().min(1).max(32).default("newest").describe("GTC Go account sort code"),
  });
  query("gtc_list_accounts", "List this user's GTC Go platform accounts.", accountsSchema, "accounts",
    ({ type, sort }) => ({ type, sort_type: sort }));
  query("gtc_get_wallet", "Get this user's GTC Go wallet summary.", noArguments, "wallet", () => undefined);

  if (browser) {
    query("gtc_list_external_accounts", "List externally linked trading accounts.", accountsSchema, "externalAccounts",
      ({ type, sort }) => ({ type, sort_type: sort }));
    query("gtc_get_profile", "Get GTC Go membership and profile information.", noArguments, "profile", () => undefined);
    query("gtc_get_kyc_status", "Get the current user's GTC Go verification record.", noArguments, "kyc", () => undefined);

    query("gtc_list_fund_movements", "List GTC Go fund movements for the requested dates and account.",
      z.strictObject({ ...dates, pageSize, account: account.optional(), serverId: z.string().max(30).default(""), fromIndex: z.int().min(0).default(0) }),
      "funds", (input) => ({
        ...timeRange(input.from, input.to, true),
        server_id: input.serverId,
        loginid: input.account ?? "",
        from: input.fromIndex,
        page_size: input.pageSize,
      }));
    query("gtc_get_funds_summary", "Get the GTC Go funds summary for a date range.", z.strictObject(dates),
      "fundsSummary", (input) => timeRange(input.from, input.to));
    query("gtc_get_trade_funds_report", "Get the MetaTrader funds report available in GTC Go.", noArguments,
      "tradeFundsReport", () => undefined);
    query("gtc_get_trade_statistics", "Get paginated GTC Go trade statistics for a date range.",
      z.strictObject({ ...pagination, ...dates }), "tradeStatistics",
      (input) => ({ ...timeRange(input.from, input.to), page: input.page, page_size: input.pageSize }));

    query("gtc_list_positions", "List open positions or pending orders for a trading account.",
      z.strictObject({ account, exchange, kind: z.enum(["positions", "pending"]).default("positions"), ...pagination }),
      "positions", (input) => ({
        exchange_name: input.exchange,
        loginid: input.account,
        cmd: input.kind === "positions" ? 1 : 2,
        page: input.page,
        pageSize: input.pageSize,
        page_size: input.pageSize,
      }));
    query("gtc_list_closed_trades", "List closed trades for a GTC Go trading account.",
      z.strictObject({ account: numericAccount, serverId: z.int().min(1), positionId: z.string().max(24).default(""), ...pagination, ...dates }),
      "closedTrades", (input) => ({
        ...timeRange(input.from, input.to, true),
        loginid: Number(input.account),
        server_id: input.serverId,
        position_id: input.positionId,
        page: input.page,
        page_size: input.pageSize,
      }));

    const quoteFields = { account, exchange, symbol: z.string().trim().min(1).max(40) };
    query("gtc_get_symbol", "Get information for a trading symbol and account.",
      z.strictObject(quoteFields), "symbol",
      (input) => ({ exchange_name: input.exchange, loginid: input.account, symbol: input.symbol }));
    query("gtc_get_candles", "Get chart candles using a GTC Go chart interval code.",
      z.strictObject({ ...quoteFields, interval: z.int().min(1), count: z.int().min(1).max(500).default(100) }),
      "candles", (input) => ({
        exchange_name: input.exchange, loginid: input.account, symbol: input.symbol,
        date: input.interval, count: input.count,
      }));

    query("gtc_get_deposit_channels", "List GTC Go deposit channel configuration.", noArguments,
      "depositChannels", () => ({ opt_type: "deposit" }));
    query("gtc_get_withdrawal_channels", "List GTC Go withdrawal channel configuration.", noArguments,
      "withdrawalChannels", () => ({}));
    query("gtc_list_work_orders", "List support tickets with the site's status and type filters.",
      z.strictObject({ ...pagination, keyword, status: filter, account: account.nullable().default(null), type: z.string().max(40).nullable().default(null) }),
      "workOrders", (input) => ({
        page: input.page, page_size: input.pageSize, keyword: input.keyword, status: input.status,
        account: input.account, type: input.type,
      }));
    query("gtc_list_notifications", "List GTC Go notifications by category and read status.",
      z.strictObject({ ...pagination, category: filter, readStatus: filter }),
      "notifications", (input) => ({
        page: input.page, page_size: input.pageSize, cate_id: input.category, read_status: input.readStatus,
      }));
    query("gtc_list_activities", "List GTC Go promotions using the site's activity type code.",
      z.strictObject({ ...pagination, type: z.int().min(0).default(0) }), "activities",
      (input) => ({ page: input.page, page_size: input.pageSize, type: input.type }));
    query("gtc_list_courses", "List GTC Go live courses.",
      z.strictObject({ ...pagination, status: filter }), "courses",
      (input) => ({ page: input.page, page_size: input.pageSize, zhibo_status: input.status }));
    const discover = z.strictObject({ ...pagination, keyword, sort: filter });
    query("gtc_list_copy_signals", "Discover GTC Go copy trading signals.", discover, "copySignals",
      (input) => ({
        page: input.page, page_size: input.pageSize, keyword: input.keyword, sort: input.sort,
        loading: false, total: 0,
      }));
    query("gtc_list_pamm_signals", "Discover GTC Go PAMM signals.", discover, "pammSignals",
      (input) => ({ page: input.page, page_size: input.pageSize, keyword: input.keyword, sort: input.sort }));

    const actions = new ActionManager(browser);
    tool("gtc_prepare_funding", "Prepare an original GTC Go deposit, withdrawal, or internal-transfer form. Confirm the operation yourself in Chrome.",
      fundingSchema, (input) => actions.prepare(input.action), formAnnotations);
    tool("gtc_prepare_trade", "Prepare an original GTC Go order form or locate the requested order. Confirm the operation yourself in Chrome.",
      tradeSchema, (input) => actions.prepare(input.action), formAnnotations);
    tool("gtc_fill_pending_action", "Continue prefilling the prepared operation after opening the corresponding form or selecting a payment channel in Chrome.",
      z.strictObject({ actionId }), ({ actionId }) => actions.fill(actionId), formAnnotations);
    tool("gtc_action_status", "Read the prepared operation's current state and any correlated GTC Go receipt.",
      z.strictObject({ actionId }), ({ actionId }) => actions.status(actionId));
    tool("gtc_release_action", "Release an unsent preparation or an unknown outcome after you cancel or reconcile the action in GTC Go.",
      z.strictObject({ actionId, portalReviewed: z.literal(true) }), ({ actionId }) => actions.release(actionId), formAnnotations);
  }

  return { server, close: () => browser?.close() };
}
