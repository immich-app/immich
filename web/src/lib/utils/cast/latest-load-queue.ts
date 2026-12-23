/** Keeps only the latest prepared selection while allowing one load command at a time, unless a load interrupts. */
export class LatestLoadQueue {
  private generation = 0;
  private chain: Promise<void> = Promise.resolve();

  invalidate(): void {
    this.generation++;
  }

  async run<T>(
    prepare: () => Promise<T>,
    load: (prepared: T) => Promise<void>,
    { interrupt = false }: { interrupt?: boolean } = {},
  ): Promise<void> {
    const generation = ++this.generation;
    const prepared = await prepare();
    if (generation !== this.generation) {
      return;
    }

    const loadIfLatest = async () => {
      if (generation === this.generation) {
        await load(prepared);
      }
    };
    const next = interrupt ? loadIfLatest() : this.chain.catch(() => {}).then(loadIfLatest);
    this.chain = next;
    await next;
  }
}
