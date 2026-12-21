// Explicit pixel heights keep the scroll extent stable across theme density changes.
export const STRIDE = 37;
export const VIRTUALIZE_OVER = 32;
const BUFFER = 10;
const EDGE = 3;

export function spacer(rows: number): string {
  return `shrink-0 h-[${rows * STRIDE}px]`;
}

export type Metrics = { scrollTop: number; viewportHeight: number };

export class Viewport {
  start = 0;
  end = 0;
  scrollTop = 0;
  nonce = 0;
  private height = 740;
  private count = 0;
  private filter = "";
  private scope = "";
  private active: string | null = null;
  private measured = false;
  private reveal = -1;

  private clamp(top: number): number {
    return Math.max(0, Math.min(top, this.count * STRIDE - this.height));
  }

  private position(top: number): void {
    this.scrollTop = this.clamp(top);
    this.nonce++;
  }

  private show(index: number): void {
    const top = index * STRIDE;
    if (top < this.scrollTop) this.position(top);
    else if (top + STRIDE > this.scrollTop + this.height) this.position(top + STRIDE - this.height);
  }

  private slice(force: boolean): boolean {
    const first = Math.floor(this.scrollTop / STRIDE);
    const last = Math.ceil((this.scrollTop + this.height) / STRIDE);
    if (!force && (!this.start || first - this.start > EDGE) &&
        (this.end === this.count || this.end - last > EDGE)) return false;
    const small = this.count <= VIRTUALIZE_OVER;
    const start = small ? 0 : Math.max(0, first - BUFFER);
    const end = small ? this.count : Math.min(this.count, last + BUFFER);
    if (start === this.start && end === this.end) return false;
    this.start = start;
    this.end = end;
    return true;
  }

  update(count: number, scope: string, filter: string, active: string | null, index: number): void {
    const reset = scope !== this.scope || filter !== this.filter;
    const resized = count !== this.count;
    this.count = count;
    const nonce = this.nonce;
    if (reset) this.position(0);
    else if (resized && this.scrollTop !== this.clamp(this.scrollTop)) this.position(this.scrollTop);
    if (reset || active !== this.active) {
      this.reveal = reset && filter ? -1 : index;
      if (this.reveal >= 0) this.show(this.reveal);
    }
    this.active = active;
    this.scope = scope;
    this.filter = filter;
    this.slice(resized || nonce !== this.nonce);
  }

  // Coalesced prepaint events still reach JS. Only a changed slice needs a snapshot.
  onViewport({ scrollTop, viewportHeight }: Metrics): boolean {
    if (!(viewportHeight > 0) || !Number.isFinite(scrollTop)) return false;
    const resized = Math.abs(this.height - viewportHeight) >= STRIDE;
    this.height = viewportHeight;
    this.scrollTop = this.clamp(scrollTop);
    const nonce = this.nonce;
    if (!this.measured && this.reveal >= 0) this.show(this.reveal);
    const changed = this.slice(!this.measured || resized || this.nonce !== nonce);
    this.measured = true;
    return changed || this.nonce !== nonce;
  }
}

export function groupIndent(depth: number): string {
  return `pl-[${Math.min(depth, 8) * 16}px]`;
}
