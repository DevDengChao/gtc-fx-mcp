export interface Field {
  name: string;
  value: string;
  kind: "input" | "choice";
  label: string;
  selector?: string;
  opener?: string;
  identifier?: boolean;
}

export interface FormPlan {
  path: string;
  fields: Field[];
  order?: { id: string; view: "positions" | "pending" };
}

export interface FormResult {
  filled: string[];
  needsInput: string[];
  orderLocated?: boolean;
  onActionPage: boolean;
}

// Called through CDP in the action tab. Each click targets a navigation tab,
// a selector opener, or an option. The GTC submit control stays user-operated.
export async function prefillInPortal(plan: FormPlan): Promise<FormResult> {
  const filled: string[] = [];
  const needsInput: string[] = [];
  const path = location.pathname;
  const onActionPage = location.origin === "https://web.mygtc.app"
    && path === plan.path;
  if (!onActionPage) {
    return { filled, needsInput: plan.fields.map((field) => field.name), onActionPage };
  }

  const text = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
  const optionText = (node: Element) => [
    node.getAttribute("title"), node.getAttribute("aria-label"), node.textContent,
  ].filter(Boolean).join(" ");
  const visible = (node: Element): node is HTMLElement =>
    node instanceof HTMLElement && node.getClientRects().length > 0
    && getComputedStyle(node).visibility === "visible"
    && !node.closest("[hidden],[aria-hidden=true]")
    && !node.matches(":disabled,[aria-disabled=true],.ant-select-item-option-disabled");
  const activeScope = (): ParentNode => {
    const dialogs = [...document.querySelectorAll('[role="dialog"], .ant-modal')].filter(visible);
    return dialogs.at(-1) ?? document.querySelector("main,.ant-layout-content") ?? document.body;
  };

  function labelText(node: Element): string {
    const label = node.closest("label")
      ?? node.closest(".ant-form-item")?.querySelector(".ant-form-item-label")
      ?? node.closest(".transfer-field")?.querySelector("label");
    return [
      node.getAttribute("aria-label"), node.getAttribute("placeholder"), node.getAttribute("name"),
      node.id, label?.textContent,
    ].filter(Boolean).join(" ");
  }

  function matches(node: Element, field: Field): boolean {
    const candidate = optionText(node);
    if (text(node.textContent ?? "") === text(field.value)
      || text(node.getAttribute("title") ?? "") === text(field.value)
      || text(node.getAttribute("aria-label") ?? "") === text(field.value)) return true;
    if (node instanceof HTMLOptionElement && text(node.value) === text(field.value)) return true;
    if (!field.identifier || !/^\d+$/.test(field.value)) return false;
    return new RegExp("(?:^|[^0-9])" + field.value + "(?:$|[^0-9])").test(candidate);
  }

  function fillInput(field: Field): boolean {
    const scope = activeScope();
    const inputSelector = 'input:not([readonly]):not([type="password"]):not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([type="file"]):not([role="combobox"])';
    const inputs = [...scope.querySelectorAll(inputSelector)]
      .filter((node): node is HTMLInputElement => node instanceof HTMLInputElement && visible(node));
    const direct = field.selector ? inputs.filter((node) => node.matches(field.selector!)) : [];
    const byLabel = new RegExp(field.label, "i");
    const candidates = direct.length ? direct : inputs.filter((node) => byLabel.test(labelText(node)));
    if (candidates.length !== 1) return false;
    const input = candidates[0];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!setter) return false;
    setter.call(input, field.value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    const numeric = (value: string) => {
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value)) return undefined;
      const [integral, fractional = ""] = value.replace(/,/g, "").split(".");
      return integral.replace(/^0+(?=\d)/, "") + "." + fractional.replace(/0+$/, "");
    };
    return input.value === field.value || (numeric(input.value) !== undefined && numeric(input.value) === numeric(field.value));
  }

  async function fillChoice(field: Field): Promise<boolean> {
    const scope = activeScope();
    const label = new RegExp(field.label, "i");
    const radios = [...scope.querySelectorAll('label, [role="radio"], [role="tab"]')]
      .filter(visible)
      .filter((node) => node.matches('[role="radio"], [role="tab"]') || node.querySelector('input[type="radio"]:enabled'))
      .filter((node) => matches(node, field));
    if (["currency", "side", "orderType"].includes(field.name)
      && radios.length === 1 && !radios[0].closest("button,[type=submit]")) {
      radios[0].click();
      return true;
    }

    const selects = [...scope.querySelectorAll("select,.ant-select")].filter(visible);
    const candidates = selects.filter((node) => field.selector ? node.matches(field.selector) : label.test(labelText(node)));
    if (candidates.length === 1) {
      const select = candidates[0];
      if (select instanceof HTMLSelectElement) {
        const items = [...select.options].filter((option) => !option.disabled && matches(option, field));
        if (items.length !== 1) return false;
        select.value = items[0].value;
        select.dispatchEvent(new Event("input", { bubbles: true }));
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }
      const selected = select.querySelector(".ant-select-selection-item");
      if (selected && matches(selected, field)) return true;
      const control = select.querySelector(".ant-select-selector");
      if (control instanceof HTMLElement) {
        control.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
        await new Promise((resolve) => setTimeout(resolve, 180));
        const dropdowns = [...document.querySelectorAll(".ant-select-dropdown")].filter(visible);
        if (dropdowns.length === 1 && chooseOption(field, dropdowns[0])) return true;
        const search = select.querySelector("input[role=combobox]");
        if (search instanceof HTMLElement) {
          search.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          search.blur();
        }
      }
      return false;
    }

    if (!field.opener) return false;
    const openLabel = new RegExp(field.opener, "i");
    const openers = [...scope.querySelectorAll('button[type="button"]')]
      .filter(visible)
      .filter((node) => openLabel.test((node.textContent ?? "").trim()));
    if (openers.length !== 1) return false;
    openers[0].click();
    await new Promise((resolve) => setTimeout(resolve, 220));
    const nextScope = activeScope();
    if (nextScope === scope) return false;
    return chooseOption(field, nextScope);
  }

  function chooseOption(field: Field, scope: ParentNode): boolean {
    const options = [...scope.querySelectorAll('[role="option"],.ant-select-item-option')]
      .filter(visible)
      .filter((node) => !node.closest('button,[type="submit"]') && matches(node, field));
    if (options.length !== 1) return false;
    options[0].click();
    return true;
  }

  let orderLocated: boolean | undefined;
  if (plan.order) {
    const order = plan.order;
    const title = order.view === "pending"
      ? /^(挂单|掛單|pending orders?)(?:\s*\d+)?$/i
      : /^(未平仓|未平倉|open positions?)(?:\s*\d+)?$/i;
    const tabs = [...document.querySelectorAll('[role="tab"]')].filter(visible)
      .filter((node) => title.test((node.textContent ?? "").trim()));
    if (tabs.length === 1 && !tabs[0].closest('button,[type="submit"]') && tabs[0].getAttribute("aria-selected") !== "true") {
      tabs[0].click();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    const cells = [...document.querySelectorAll('td,[role="cell"]')].filter(visible)
      .filter((node) => (node.textContent ?? "").trim().replace(/^#\s*/, "") === order.id);
    const rows = [...new Set(cells.map((node) => node.closest('tr,[role="row"]')).filter(Boolean))];
    const row = rows.length === 1 && rows[0] instanceof HTMLElement ? rows[0] : null;
    if (row) {
      row.scrollIntoView({ block: "center" });
      row.style.outline = "2px solid #1d69d2";
    }
    orderLocated = Boolean(row);
  }

  for (const field of plan.fields) {
    const applied = field.kind === "input" ? fillInput(field) : await fillChoice(field);
    (applied ? filled : needsInput).push(field.name);
  }
  return { filled, needsInput, orderLocated, onActionPage };
}
