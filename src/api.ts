export const GTC_ORIGIN = "https://web.mygtc.app";

export const readPaths = {
  accounts: "/api/exchange/opt_my_account",
  externalAccounts: "/api/exchange/ext_my_account",
  wallet: "/api/report/my_wallet_report",
  funds: "/api/v2/pay/money_change_detail_search_signal",
  fundsSummary: "/api/report/my_funds_report",
  tradeFundsReport: "/api/report/my_mt_trade_fund_report",
  tradeStatistics: "/api/report/my_mt_trade_statics_report",
  positions: "/api/trade/order_position",
  closedTrades: "/api/v2/trade/close_list",
  symbol: "/api/trade/symbol_info",
  candles: "/api/kchart/chart",
  depositChannels: "/api/pay/get_pay",
  withdrawalChannels: "/api/pay/pay_out_channle",
  workOrders: "/api/work_order/index",
  notifications: "/api/article/index",
  activities: "/api/campaign/list",
  courses: "/api/course/live_list",
  copySignals: "/api/follow1/store",
  pammSignals: "/api/pamm/store",
  profile: "/api/member/info",
  kyc: "/api/kyc/myinfo",
} as const;

export type ReadOperation = keyof typeof readPaths;
export type Payload = Record<string, string | number | boolean | null>;
export type Mode = "session" | "browser";
export type ErrorCode =
  | "AUTH_REQUIRED" | "PERMISSION_DENIED" | "RATE_LIMITED" | "UPSTREAM_ERROR"
  | "BROWSER_UNAVAILABLE" | "BROWSER_TIMEOUT" | "BROWSER_MODE_REQUIRED"
  | "ACTION_IN_PROGRESS" | "ACTION_NOT_FOUND" | "FORM_UNAVAILABLE";

export class GtcError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: Record<string, string | number>,
  ) {
    super(message);
    this.name = "GtcError";
  }
}

export interface ApiReply {
  status: number;
  retryAfter?: string | null;
  body?: unknown;
}

export interface ReadClient {
  read(operation: ReadOperation, payload?: Payload): Promise<unknown>;
}

const sessionOperations: ReadonlySet<ReadOperation> = new Set(["accounts", "wallet"]);

export function canUseSession(operation: ReadOperation): boolean {
  return sessionOperations.has(operation);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function businessCode(body: unknown): number | undefined {
  if (!isObject(body)) return undefined;
  const code = body.code;
  if (typeof code === "number" && Number.isSafeInteger(code)) return code;
  if (typeof code === "string" && /^-?\d{1,8}$/.test(code)) return Number(code);
  return undefined;
}

export function decodeReply(reply: ApiReply): unknown {
  const code = businessCode(reply.body);
  if (reply.status === 401 || code === 401) {
    throw new GtcError("AUTH_REQUIRED", "The GTC Go session expired. Sign in again and use a fresh session token.");
  }
  if (reply.status === 403 || code === 403) {
    throw new GtcError("PERMISSION_DENIED", "GTC Go denied this request for the current session or route.");
  }
  if (reply.status === 429 || code === 429) {
    const details = /^\d{1,8}$/.test(reply.retryAfter ?? "") ? { retryAfterSeconds: Number(reply.retryAfter) } : undefined;
    throw new GtcError("RATE_LIMITED", "GTC Go rate limited the request. Wait before trying again.", details);
  }
  if (reply.status !== 200 || code !== 200 || !isObject(reply.body) || !("data" in reply.body)) {
    const details: Record<string, number> = { httpStatus: reply.status };
    if (code !== undefined) details.businessCode = code;
    throw new GtcError("UPSTREAM_ERROR", "GTC Go returned an unsuccessful or unrecognized response.", details);
  }
  return reply.body.data;
}

export function cleanToken(value?: string): string | undefined {
  if (!value) return undefined;
  const token = value.trim().replace(/^Bearer /i, "");
  if (!/^[\x21-\x7e]{1,8192}$/.test(token)) {
    throw new Error("GTC_GO_ACCESS_TOKEN must contain a single access token.");
  }
  return token;
}

export function isLanguageTag(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,24}$/.test(value);
}

export class SessionClient implements ReadClient {
  constructor(
    private readonly token?: string,
    private readonly language = "zhCn",
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async read(operation: ReadOperation, payload?: Payload): Promise<unknown> {
    if (!canUseSession(operation)) {
      throw new GtcError("BROWSER_MODE_REQUIRED", "This query is available in browser mode.");
    }
    if (!this.token) {
      throw new GtcError("AUTH_REQUIRED", "Set GTC_GO_ACCESS_TOKEN to a current GTC Go access token.");
    }
    const headers: Record<string, string> = {
      Authorization: "Bearer " + this.token,
      Accept: "application/json",
      "X-App-Lang": this.language,
    };
    if (payload !== undefined) headers["Content-Type"] = "application/json";

    let response: Response;
    try {
      response = await this.fetcher(GTC_ORIGIN + readPaths[operation], {
        method: "POST",
        headers,
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(15_000),
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
    } catch {
      throw new GtcError("UPSTREAM_ERROR", "The HTTPS request to GTC Go failed or timed out.");
    }
    const body = response.status === 200 || response.status === 400
      ? await response.json().catch(() => undefined)
      : undefined;
    if (body === undefined) await response.body?.cancel().catch(() => {});
    return decodeReply({ status: response.status, retryAfter: response.headers.get("retry-after"), body });
  }
}

const sensitiveFields = /password|passwd|passcode|authorization|token|cookie|secret|credential|privatekey|safecode|^jwt$|verificationcode|fundpwd|bankcard(?:number|no)|bankaccount(?:number|no)|card(?:number|no)|walletaddress|document(?:number|no)|passport(?:number|no)|^idnumber$|^identitynumber$|^salt$|^otp$|^cvv$/i;

export function toolData(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(toolData);
  if (isObject(value)) {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !sensitiveFields.test(key.replace(/[_-]/g, "")))
      .map(([key, item]) => [key, toolData(item)]));
  }
  if (typeof value === "string" && /^https?:\/\//i.test(value)) {
    try {
      const url = new URL(value);
      url.username = "";
      url.password = "";
      url.search = "";
      url.hash = "";
      return url.href;
    } catch {
      return null;
    }
  }
  return value ?? null;
}
