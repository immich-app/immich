type Box = Pick<DOMRect, 'x' | 'y' | 'width' | 'height'>;
type Measured = { element: Element; origin: Element; box: Box };
export type Layout = Measured[];

const sides = ['x', 'y', 'width', 'height'] as const;
const subpixel = 0.5;

const boxIn = (element: Element, origin: Element): Box => {
  const { x, y, width, height } = element.getBoundingClientRect();
  const from = origin.getBoundingClientRect();
  return { x: element === origin ? 0 : x - from.x, y: element === origin ? 0 : y - from.y, width, height };
};

const isShown = (element: Element) => {
  const { width, height } = element.getBoundingClientRect();
  return width > 0 && height > 0 && element.checkVisibility({ visibilityProperty: true });
};

const settled = async () => {
  await document.fonts.ready;
  await Promise.all(
    document
      .getAnimations()
      .filter((animation) => Number.isFinite(animation.effect?.getComputedTiming().endTime))
      .map((animation) => animation.finished.catch(() => animation)),
  );
};

const describeElement = (element: Element) =>
  `${element.tagName.toLowerCase()} "${(element.textContent ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 60)}"`;

const describeBox = ({ x, y, width, height }: Box) =>
  `${x.toFixed(1)},${y.toFixed(1)} ${width.toFixed(1)}×${height.toFixed(1)}`;

export const takeLayout = async (...origins: Element[]): Promise<Layout> => {
  await settled();
  return origins.flatMap((origin) =>
    [origin, ...origin.querySelectorAll('*')]
      .filter((element) => isShown(element))
      .map((element) => ({ element, origin, box: boxIn(element, origin) })),
  );
};

export const movedSince = async (before: Layout) => {
  await settled();
  return before
    .filter(
      ({ element, origin, box }) =>
        element.isConnected && sides.some((side) => Math.abs(boxIn(element, origin)[side] - box[side]) > subpixel),
    )
    .map(
      ({ element, origin, box }) =>
        `${describeElement(element)} ${describeBox(box)} → ${describeBox(boxIn(element, origin))}`,
    );
};
