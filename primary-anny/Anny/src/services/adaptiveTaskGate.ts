/** Fair, resource-aware concurrency gate for expensive local inference tasks. */
export class AdaptiveTaskGate {
  private active = 0;
  private readonly waiters: Array<{ limit: number; resolve: () => void }> = [];

  public get activeTasks(): number {
    return this.active;
  }

  public get queuedTasks(): number {
    return this.waiters.length;
  }

  public async run<T>(limit: number, operation: () => Promise<T>): Promise<T> {
    const safeLimit = Math.max(1, Math.floor(Number.isFinite(limit) ? limit : 1));
    await this.acquire(safeLimit);
    try {
      return await operation();
    } finally {
      this.release();
    }
  }

  private acquire(limit: number): Promise<void> {
    if (this.active < limit && this.waiters.length === 0) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise(resolve => this.waiters.push({ limit, resolve }));
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    while (this.waiters.length > 0) {
      const next = this.waiters[0];
      if (this.active >= next.limit) return;
      this.waiters.shift();
      this.active += 1;
      next.resolve();
    }
  }
}
