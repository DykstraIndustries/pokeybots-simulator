export interface HintContent {
  title: string;
  body: string;
  example?: string;
}

const SHOW_DELAY_MS = 180;
const VIEW_PAD = 8;

/**
 * High-contrast classroom popover. Hover and tap/click both work, and the
 * bubble is clamped so it stays inside the viewport.
 */
export class HintPopover {
  private bubble: HTMLDivElement;
  private pinned = false;
  private showTimer = 0;
  private active: HTMLElement | null = null;

  constructor() {
    this.bubble = document.createElement("div");
    this.bubble.className = "hint-pop hidden";
    this.bubble.setAttribute("role", "tooltip");
    document.body.appendChild(this.bubble);
    document.addEventListener("pointerdown", this.onDocPointer, true);
    document.addEventListener("keydown", this.onKey);
    window.addEventListener("resize", this.onReposition);
    window.addEventListener("scroll", this.onReposition, true);
  }

  destroy(): void {
    this.hide(true);
    this.bubble.remove();
    document.removeEventListener("pointerdown", this.onDocPointer, true);
    document.removeEventListener("keydown", this.onKey);
    window.removeEventListener("resize", this.onReposition);
    window.removeEventListener("scroll", this.onReposition, true);
  }

  bind(el: HTMLElement, hint: HintContent, options?: { pinOnClick?: boolean }): void {
    const pinOnClick = options?.pinOnClick !== false;
    el.classList.add("hint-target");
    el.setAttribute("aria-description", `${hint.title}. ${hint.body}`);
    el.addEventListener("pointerenter", () => {
      if (this.pinned) return;
      this.scheduleShow(el, hint);
    });
    el.addEventListener("pointerleave", () => {
      if (this.pinned) return;
      this.hide();
    });
    if (pinOnClick) {
      el.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (this.pinned && this.active === el) {
          this.hide(true);
          return;
        }
        this.show(el, hint, true);
      });
    }
    el.addEventListener("focus", () => this.show(el, hint, false));
    el.addEventListener("blur", () => {
      if (!this.pinned) this.hide();
    });
  }

  hide(force = false): void {
    if (this.pinned && !force) return;
    window.clearTimeout(this.showTimer);
    this.pinned = false;
    this.active = null;
    this.bubble.classList.add("hidden");
  }

  private scheduleShow(el: HTMLElement, hint: HintContent): void {
    window.clearTimeout(this.showTimer);
    this.showTimer = window.setTimeout(() => this.show(el, hint, false), SHOW_DELAY_MS);
  }

  private show(el: HTMLElement, hint: HintContent, pin: boolean): void {
    window.clearTimeout(this.showTimer);
    this.active = el;
    this.pinned = pin;
    this.bubble.innerHTML = `
      <strong>${escapeHtml(hint.title)}</strong>
      <p>${escapeHtml(hint.body)}</p>
      ${hint.example ? `<pre>${escapeHtml(hint.example)}</pre>` : ""}
    `;
    this.bubble.classList.remove("hidden");
    this.place(el);
  }

  private place(el: HTMLElement): void {
    const rect = el.getBoundingClientRect();
    const tip = this.bubble.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let left = rect.left + rect.width / 2 - tip.width / 2;
    let top = rect.top - tip.height - 10;
    if (top < VIEW_PAD) top = rect.bottom + 10;
    if (top + tip.height > vh - VIEW_PAD) top = Math.max(VIEW_PAD, vh - tip.height - VIEW_PAD);
    left = Math.min(Math.max(VIEW_PAD, left), Math.max(VIEW_PAD, vw - tip.width - VIEW_PAD));
    this.bubble.style.left = `${Math.round(left)}px`;
    this.bubble.style.top = `${Math.round(top)}px`;
  }

  private onDocPointer = (event: PointerEvent): void => {
    if (!this.pinned) return;
    const target = event.target as Node | null;
    if (target && (this.bubble.contains(target) || this.active?.contains(target))) return;
    this.hide(true);
  };

  private onKey = (event: KeyboardEvent): void => {
    if (event.key === "Escape") this.hide(true);
  };

  private onReposition = (): void => {
    if (this.active && !this.bubble.classList.contains("hidden")) this.place(this.active);
  };
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
