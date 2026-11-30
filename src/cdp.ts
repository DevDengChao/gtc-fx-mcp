import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { GtcError } from "./api.js";

interface CdpMessage {
  id?: number;
  sessionId?: string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: unknown;
}

type Listener = (message: CdpMessage) => void;
type Pending = { resolve: (value: unknown) => void; reject: (reason: unknown) => void; timer: NodeJS.Timeout };

function chromeDataDir(): string {
  const override = process.env.GTC_CHROME_USER_DATA_DIR;
  if (override) return override;
  if (process.platform === "win32") {
    return join(process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Google", "Chrome", "User Data");
  }
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "Google", "Chrome");
  return join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "google-chrome");
}

async function endpoint(): Promise<string> {
  const override = process.env.GTC_CHROME_CDP_URL;
  if (override) {
    try {
      const url = new URL(override);
      if (url.protocol === "ws:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
        && url.port && !url.username && !url.password && !url.search && !url.hash
        && /^\/devtools\/browser\/[\w-]+$/.test(url.pathname)) {
        return url.href;
      }
    } catch {
      // Configuration errors use the same message for invalid URLs.
    }
    throw new GtcError("BROWSER_UNAVAILABLE", "GTC_CHROME_CDP_URL must be a local Chrome browser WebSocket URL.");
  }
  try {
    const [port, path] = (await readFile(join(chromeDataDir(), "DevToolsActivePort"), "utf8")).trim().split(/\r?\n/);
    if (/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65535
      && /^\/devtools\/browser\/[\w-]+$/.test(path)) {
      return "ws://127.0.0.1:" + port + path;
    }
  } catch {
    // Chrome creates this file when remote debugging is enabled.
  }
  throw new GtcError("BROWSER_UNAVAILABLE", "Open Chrome and enable remote debugging at chrome://inspect/#remote-debugging.");
}

export class CdpConnection {
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<Listener>();
  private sequence = 0;

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener("message", (event) => this.receive(event.data));
    socket.addEventListener("close", () => {
      for (const waiting of this.pending.values()) {
        clearTimeout(waiting.timer);
        waiting.reject(new GtcError("BROWSER_UNAVAILABLE", "Chrome closed the connection."));
      }
      this.pending.clear();
      this.listeners.clear();
    });
  }

  static async open(): Promise<CdpConnection> {
    const socket = new WebSocket(await endpoint());
    try {
      await new Promise<void>((resolve, reject) => {
        const fail = () => {
          clearTimeout(timer);
          reject(new GtcError("BROWSER_UNAVAILABLE", "Chrome refused the connection. Check its remote debugging settings."));
        };
        const timer = setTimeout(() => {
          reject(new GtcError("BROWSER_TIMEOUT", "Chrome did not approve the connection. Select Allow in the Chrome window."));
        }, 45_000);
        socket.addEventListener("open", () => {
          clearTimeout(timer);
          socket.removeEventListener("error", fail);
          resolve();
        }, { once: true });
        socket.addEventListener("error", fail, { once: true });
      });
    } catch (error) {
      socket.close();
      throw error;
    }
    return new CdpConnection(socket);
  }

  get connected(): boolean {
    return this.socket.readyState === WebSocket.OPEN;
  }

  close(): void {
    this.socket.close();
  }

  onEvent(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async send<Result>(method: string, params: object = {}, sessionId?: string): Promise<Result> {
    if (!this.connected) throw new GtcError("BROWSER_UNAVAILABLE", "The Chrome connection is closed.");
    const id = ++this.sequence;
    return new Promise<Result>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new GtcError("BROWSER_TIMEOUT", "Chrome took too long to respond."));
      }, 20_000);
      this.pending.set(id, { resolve: (value) => resolve(value as Result), reject, timer });
      try {
        this.socket.send(JSON.stringify({ id, method, params, sessionId }));
      } catch {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new GtcError("BROWSER_UNAVAILABLE", "Chrome closed the connection."));
      }
    });
  }

  private receive(raw: unknown): void {
    if (typeof raw !== "string") return;
    let message: CdpMessage;
    try {
      message = JSON.parse(raw) as CdpMessage;
    } catch {
      return;
    }
    if (message.id !== undefined) {
      const waiting = this.pending.get(message.id);
      if (!waiting) return;
      this.pending.delete(message.id);
      clearTimeout(waiting.timer);
      if (message.error) waiting.reject(new GtcError("BROWSER_UNAVAILABLE", "Chrome could not perform the requested page operation."));
      else waiting.resolve(message.result);
      return;
    }
    for (const listener of this.listeners) listener(message);
  }
}

export class ChromeTab {
  private constructor(
    private readonly connection: CdpConnection,
    private readonly targetId: string,
    private readonly sessionId: string,
  ) {}

  static async create(connection: CdpConnection): Promise<ChromeTab> {
    const { targetId } = await connection.send<{ targetId: string }>("Target.createTarget", { url: "about:blank", background: false });
    try {
      const { sessionId } = await connection.send<{ sessionId: string }>("Target.attachToTarget", { targetId, flatten: true });
      return new ChromeTab(connection, targetId, sessionId);
    } catch (error) {
      await connection.send("Target.closeTarget", { targetId }).catch(() => {});
      throw error;
    }
  }

  send<Result>(method: string, params: object = {}): Promise<Result> {
    return this.connection.send<Result>(method, params, this.sessionId);
  }

  async navigate(url: string): Promise<void> {
    const result = await this.send<{ errorText?: string }>("Page.navigate", { url });
    if (result.errorText) throw new GtcError("BROWSER_UNAVAILABLE", "Chrome could not load the GTC Go page.");
  }

  async evaluate<Result>(expression: string): Promise<Result> {
    const response = await this.send<{ result?: { value?: Result }; exceptionDetails?: unknown }>("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (response.exceptionDetails || response.result === undefined) {
      throw new GtcError("BROWSER_UNAVAILABLE", "Chrome could not inspect the GTC Go page.");
    }
    return response.result.value as Result;
  }

  onEvent(listener: (method: string, params: Record<string, unknown>) => void): () => void {
    return this.connection.onEvent((message) => {
      if (message.sessionId === this.sessionId && message.method && message.params) listener(message.method, message.params);
    });
  }

  async close(): Promise<void> {
    await this.connection.send("Target.closeTarget", { targetId: this.targetId }).catch(() => {});
  }
}
