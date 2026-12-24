import { goto, type AfterNavigate } from '$app/navigation';
import { navigating } from '$app/state';

class HistoryManager {
  #depth = 0;
  #length = 0;

  get canGoBack() {
    // eslint-disable-next-line tscompat/tscompat, compat/compat
    return typeof navigation === 'undefined' ? this.#depth > 0 : navigation.canGoBack;
  }

  track({ type, delta = 0 }: { type: AfterNavigate['type']; delta?: number }) {
    if (type === 'enter') {
      this.#depth = 0;
    } else if (type === 'popstate') {
      this.#depth += delta;
    } else if (history.length !== this.#length) {
      this.#depth++;
    }

    this.#length = history.length;
  }

  back(fallback: string) {
    if (navigating.type === 'popstate') {
      return;
    }

    if (this.canGoBack) {
      history.back();
      return;
    }

    void goto(fallback, { replace: true });
  }
}

export const historyManager = new HistoryManager();
