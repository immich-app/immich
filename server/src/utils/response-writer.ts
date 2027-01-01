import type { Writable } from 'node:stream';

export class ClientDisconnectedError extends Error {}

export class ResponseWriter {
  private readonly response: Writable;
  private pending?: PromiseWithResolvers<void>;
  private error?: Error;

  constructor(response: Writable) {
    this.response = response;
    response.on('drain', this.onDrain);
    response.once('close', this.onClose);
    response.once('error', this.onError);
  }

  async write(chunk: string): Promise<void> {
    this.assertOpen();
    if (this.pending) {
      throw new Error('Another write is waiting for the response to drain');
    }

    if (!this.response.write(chunk)) {
      this.assertOpen();
      this.pending = Promise.withResolvers<void>();
      return this.pending.promise;
    }
  }

  end() {
    this.response.end();
  }

  [Symbol.dispose]() {
    this.onClose();
    this.response.off('drain', this.onDrain);
    this.response.off('close', this.onClose);
    this.response.off('error', this.onError);
  }

  private assertOpen() {
    const error = this.error ?? this.response.errored;
    if (error) {
      throw error;
    }

    if (this.response.destroyed || this.response.writableEnded) {
      throw new ClientDisconnectedError();
    }
  }

  private onDrain = () => {
    const pending = this.pending;
    this.pending = undefined;
    pending?.resolve();
  };

  private onClose = () => this.onError(new ClientDisconnectedError());

  private onError = (error: Error) => {
    this.error ??= error;
    const pending = this.pending;
    this.pending = undefined;
    pending?.reject(this.error);
  };
}
