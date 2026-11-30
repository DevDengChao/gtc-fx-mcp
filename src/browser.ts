import { setTimeout as delay } from "node:timers/promises";
import {
  decodeReply, GTC_ORIGIN, GtcError, isLanguageTag, isObject, readPaths,
  type ApiReply, type Payload, type ReadClient, type ReadOperation,
} from "./api.js";
import { CdpConnection, ChromeTab } from "./cdp.js";

type BrowserAuth = { header: string; language?: string };
type QueryTab = { tab: ChromeTab; auth?: BrowserAuth; reload?: Promise<void> };

function headerValue(headers: unknown, name: string): unknown {
  if (!isObject(headers)) return undefined;
  return Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1];
}

const authPaths = new Set<string>([readPaths.profile, readPaths.accounts, readPaths.wallet]);
const actionPages = new Set(["/deposit", "/deposit/pay", "/withdraw", "/transfer", "/trading"]);

interface ReadRequest {
  path: string;
  header: string;
  language: string;
  payload?: Payload;
}

// Executed inside the portal tab. Keep this function self-contained for CDP.
async function fetchInPortal(request: ReadRequest): Promise<ApiReply | { authRequired: true }> {
  if (location.origin !== "https://web.mygtc.app" || !request.path.startsWith("/api/")) {
    return { authRequired: true };
  }

  const headers: Record<string, string> = {
    Authorization: request.header,
    Accept: "application/json",
    "X-App-Lang": request.language,
  };
  if (request.payload !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(request.path, {
    method: "POST",
    headers,
    credentials: "same-origin",
    redirect: "error",
    signal: AbortSignal.timeout(15_000),
    body: request.payload === undefined ? undefined : JSON.stringify(request.payload),
  });
  const body = response.status === 200 || response.status === 400
    ? await response.json().catch(() => undefined)
    : undefined;
  return { status: response.status, retryAfter: response.headers.get("retry-after"), body };
}

export class GtcBrowser implements ReadClient {
  private connection?: Promise<CdpConnection>;
  private query?: Promise<QueryTab>;

  constructor(private readonly language = "zhCn") {}

  async read(operation: ReadOperation, payload?: Payload): Promise<unknown> {
    const query = await this.queryTab();
    try {
      return await this.readFromTab(query, operation, payload);
    } catch (error) {
      if (!(error instanceof GtcError) || error.code !== "AUTH_REQUIRED" || !query.auth) throw error;
      await this.reloadQuery(query);
      return this.readFromTab(query, operation, payload);
    }
  }

  async actionTab(): Promise<ChromeTab> {
    return ChromeTab.create(await this.connect());
  }

  async openAction(tab: ChromeTab, pathname: string): Promise<void> {
    if (!actionPages.has(pathname)) throw new GtcError("FORM_UNAVAILABLE", "This action page is unavailable.");
    if (pathname === "/trading") {
      await tab.navigate(GTC_ORIGIN + "/dashboard");
      await this.openTrading(tab);
      return;
    }
    await tab.navigate(GTC_ORIGIN + pathname);
    await tab.send("Page.bringToFront");
    await this.waitForPath(tab, pathname);
  }

  async close(): Promise<void> {
    const query = await this.query?.catch(() => undefined);
    await query?.tab.close();
    const connection = await this.connection?.catch(() => undefined);
    connection?.close();
  }

  private async connect(): Promise<CdpConnection> {
    if (this.connection) {
      const open = await this.connection;
      if (open.connected) return open;
      this.connection = undefined;
      this.query = undefined;
    }
    const opening = CdpConnection.open();
    this.connection = opening;
    try {
      return await opening;
    } catch (error) {
      if (this.connection === opening) this.connection = undefined;
      throw error;
    }
  }

  private async queryTab(): Promise<QueryTab> {
    const connection = await this.connect();
    this.query ??= this.createQueryTab(connection);
    try {
      return await this.query;
    } catch (error) {
      this.query = undefined;
      throw error;
    }
  }

  private async createQueryTab(connection: CdpConnection): Promise<QueryTab> {
    const tab = await ChromeTab.create(connection);
    const query: QueryTab = { tab };
    tab.onEvent((method, params) => {
      if (method !== "Network.requestWillBeSent" || !isObject(params.request)) return;
      const request = params.request;
      if (typeof request.url !== "string" || request.method !== "POST" || !request.url.startsWith(GTC_ORIGIN + "/")) return;
      if (!authPaths.has(request.url.slice(GTC_ORIGIN.length))) return;
      const header = headerValue(request.headers, "authorization");
      if (typeof header !== "string" || !/^Bearer [\x21-\x7e]{1,8192}$/i.test(header)) return;
      const language = headerValue(request.headers, "x-app-lang");
      query.auth = { header, language: isLanguageTag(language) ? language : undefined };
    });
    try {
      await tab.send("Network.enable");
      await tab.navigate(GTC_ORIGIN + "/dashboard");
      return query;
    } catch (error) {
      await tab.close();
      throw error;
    }
  }

  private async reloadQuery(query: QueryTab): Promise<void> {
    if (query.reload) return query.reload;
    query.auth = undefined;
    query.reload = query.tab.navigate(GTC_ORIGIN + "/dashboard");
    try {
      await query.reload;
    } finally {
      query.reload = undefined;
    }
  }

  private async readFromTab(query: QueryTab, operation: ReadOperation, payload?: Payload): Promise<unknown> {
    const deadline = Date.now() + 15_000;
    while (!query.auth && Date.now() < deadline) {
      await delay(250);
    }
    if (!query.auth) {
      throw new GtcError("AUTH_REQUIRED", "Sign in to GTC Go in the Chrome tab, then call the tool again.");
    }
    const request: ReadRequest = {
      path: readPaths[operation],
      header: query.auth.header,
      language: query.auth.language ?? this.language,
      payload,
    };
    const result = await query.tab.evaluate<ApiReply | { authRequired: true }>(
      "(" + fetchInPortal.toString() + ")(" + JSON.stringify(request) + ")",
    );
    if ("authRequired" in result) {
      throw new GtcError("AUTH_REQUIRED", "Open the GTC Go dashboard in the Chrome tab.");
    }
    return decodeReply(result);
  }

  private async openTrading(tab: ChromeTab): Promise<void> {
    await tab.send("Page.bringToFront");
    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const clicked = await tab.evaluate<boolean>(
        "(() => { if (location.origin !== 'https://web.mygtc.app') return false;"
        + "const node = document.querySelector('ul.ant-menu-horizontal li[data-menu-id=\"(public).trading\"]');"
        + "if (!(node instanceof HTMLElement) || !node.getClientRects().length) return false;"
        + "node.click(); return true; })()",
      ).catch(() => false);
      if (clicked) {
        await this.waitForPath(tab, "/trading");
        return;
      }
      await delay(300);
    }
    throw new GtcError("FORM_UNAVAILABLE", "Open the GTC Go dashboard in a signed-in Chrome window with the Trading page available.");
  }

  private async waitForPath(tab: ChromeTab, pathname: string): Promise<void> {
    const deadline = Date.now() + 12_000;
    while (Date.now() < deadline) {
      const atPage = await tab.evaluate<boolean>(
        "location.origin === " + JSON.stringify(GTC_ORIGIN) + " && location.pathname === " + JSON.stringify(pathname)
        + " && document.readyState !== 'loading' && !document.querySelector('input[type=password]')",
      ).catch(() => false);
      if (atPage) return;
      await delay(250);
    }
    throw new GtcError("FORM_UNAVAILABLE", "Sign in to GTC Go and make sure the requested action page is available to this account.");
  }
}
