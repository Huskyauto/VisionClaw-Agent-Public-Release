interface WarmupModule { warmLegionModel(): Promise<void> }

/** Process-local lifecycle; not evidence about other VMs. */
export class LegionSupervisorLifecycle {
  private controller = new AbortController();
  private allowWarmup = true;
  private terminal = false;
  get signal() { return this.controller.signal; }
  start(warmup: boolean) {
    if (this.terminal) return false;
    this.allowWarmup = warmup;
    if (this.signal.aborted) this.controller = new AbortController();
    return true;
  }
  stop(terminal: boolean) {
    if (terminal) this.terminal = true;
    this.controller.abort();
  }
  async warmup(load: () => Promise<WarmupModule>, ready: () => boolean) {
    if (!this.allowWarmup || !ready()) return;
    const origin = this.signal;
    const module = await load();
    if (origin.aborted || origin !== this.signal || !this.allowWarmup || !ready()) return;
    await module.warmLegionModel();
  }
}
