import { historyManager } from '#lib/managers/history-manager.ts';

type Step = Parameters<typeof historyManager.track>[0] & { length: number };

const enter: Step = { type: 'enter', length: 2 };

describe('HistoryManager', () => {
  describe('without the Navigation API', () => {
    beforeEach(() => {
      vi.stubGlobal('navigation', undefined);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it.each<{ name: string; steps: Step[]; expected: boolean }>([
      { name: 'entering the app', steps: [], expected: false },
      { name: 'a push', steps: [{ type: 'link', length: 3 }], expected: true },
      { name: 'a replace', steps: [{ type: 'goto', length: 2 }], expected: false },
      {
        name: 'a push and a replace',
        steps: [
          { type: 'goto', length: 3 },
          { type: 'goto', length: 3 },
        ],
        expected: true,
      },
      {
        name: 'a push and a pop',
        steps: [
          { type: 'link', length: 3 },
          { type: 'popstate', delta: -1, length: 3 },
        ],
        expected: false,
      },
      {
        name: 'two pushes and a pop',
        steps: [
          { type: 'link', length: 3 },
          { type: 'link', length: 4 },
          { type: 'popstate', delta: -1, length: 4 },
        ],
        expected: true,
      },
      {
        name: 'a push that drops two popped entries',
        steps: [
          { type: 'link', length: 3 },
          { type: 'link', length: 4 },
          { type: 'popstate', delta: -2, length: 4 },
          { type: 'link', length: 3 },
        ],
        expected: true,
      },
      {
        name: 'a pop and a forward',
        steps: [
          { type: 'link', length: 3 },
          { type: 'popstate', delta: -1, length: 3 },
          { type: 'popstate', delta: 1, length: 3 },
        ],
        expected: true,
      },
      { name: 'a pop past the entry', steps: [{ type: 'popstate', delta: -1, length: 2 }], expected: false },
      {
        name: 'a pop past the entry and a push',
        steps: [
          { type: 'popstate', delta: -1, length: 2 },
          { type: 'link', length: 3 },
        ],
        expected: false,
      },
      {
        name: 'entering again',
        steps: [{ type: 'link', length: 3 }, enter],
        expected: false,
      },
    ])('knows if it can go back after $name', ({ steps, expected }) => {
      const length = vi.spyOn(History.prototype, 'length', 'get');
      for (const step of [enter, ...steps]) {
        length.mockReturnValue(step.length);
        historyManager.track(step);
      }

      expect(historyManager.canGoBack).toBe(expected);
    });
  });
});
