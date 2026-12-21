type Point = { x: number; y: number };
type View = Point & { scale: number };
type Size = { width: number; height: number };
type Actions = {
  previous: () => void;
  next: () => void;
  close: () => void;
  toggleControls: () => void;
};

const center = { x: 0, y: 0 };
const fit = { ...center, scale: 1 };

export function scaleAt(view: View, scale: number, from: Point, to = from): View {
  // Preserve the image point under the cursor or between the two fingers.
  const ratio = scale / view.scale;
  return { scale, x: to.x - (from.x - view.x) * ratio, y: to.y - (from.y - view.y) * ratio };
}

export function constrain(view: View, image: Size, stage: Size): View {
  const limit = (value: number, size: number, available: number) => {
    const edge = Math.max(0, (size * view.scale - available) / 2);
    return edge ? Math.min(edge, Math.max(-edge, value)) : 0;
  };
  return {
    scale: view.scale,
    x: limit(view.x, image.width, stage.width),
    y: limit(view.y, image.height, stage.height),
  };
}

export function swipe(dx: number, dy: number) {
  if (Math.abs(dx) > Math.abs(dy)) {
    if (Math.abs(dx) >= 50) return dx < 0 ? 'next' : 'previous';
  } else if (Math.abs(dy) >= 80) return 'close';
}

function pinch(points: Map<number, Point>) {
  const [a, b] = points.values();
  return {
    distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
  };
}

export function bindGestures(stage: HTMLElement, image: HTMLImageElement, actions: Actions) {
  const pointers = new Map<number, Point>();
  let view = fit;
  let start = center;
  let initial = fit;
  let initialPinch: ReturnType<typeof pinch> | undefined;
  let tapTimer: number | undefined;
  let lastTap = center;
  let onImage = false;
  let dragged = false;

  function position(event: MouseEvent): Point {
    const rect = stage.getBoundingClientRect();
    return { x: event.clientX - rect.left - rect.width / 2, y: event.clientY - rect.top - rect.height / 2 };
  }

  function draw(next: View) {
    view = next;
    image.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
    stage.classList.toggle('zoomed', view.scale > 1);
  }

  function clamp(next: View) {
    return constrain(next, image, { width: stage.clientWidth, height: stage.clientHeight });
  }

  function reset() {
    clearTimeout(tapTimer);
    tapTimer = undefined;
    pointers.clear();
    initialPinch = undefined;
    stage.classList.remove('dragging');
    draw(fit);
  }

  function toggleZoom(point = center) {
    draw(view.scale > 1 ? fit : clamp(scaleAt(view, 2, point)));
  }

  function pan(dx: number, dy: number) {
    const next = clamp({ ...view, x: view.x + dx, y: view.y + dy });
    const moved = next.x !== view.x || next.y !== view.y;
    draw(next);
    return moved;
  }

  function tap(point: Point, touch: boolean) {
    if (!touch) {
      if (onImage) toggleZoom(point);
      else actions.close();
      return;
    }
    clearTimeout(tapTimer);
    if (tapTimer && Math.hypot(point.x - lastTap.x, point.y - lastTap.y) < 36) {
      tapTimer = undefined;
      toggleZoom(point);
      return;
    }
    lastTap = point;
    tapTimer = window.setTimeout(() => {
      tapTimer = undefined;
      actions.toggleControls();
    }, 270);
  }

  stage.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointers.size >= 2) return;
    const point = position(event);
    stage.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, point);
    initial = view;
    start = point;
    onImage = event.target === image;
    dragged = false;
    stage.classList.add('dragging');
    if (pointers.size === 2) {
      clearTimeout(tapTimer);
      tapTimer = undefined;
      initialPinch = pinch(pointers);
    }
  });

  stage.addEventListener('pointermove', (event) => {
    if (!pointers.has(event.pointerId)) return;
    const point = position(event);
    pointers.set(event.pointerId, point);
    if (initialPinch) {
      const current = pinch(pointers);
      const scale = Math.max(0.5, Math.min(5, (initial.scale * current.distance) / initialPinch.distance));
      draw(clamp(scaleAt(initial, scale, initialPinch.center, current.center)));
      return;
    }
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    if (!dragged && Math.hypot(dx, dy) <= 6) return;
    dragged = true;
    if (initial.scale > 1) draw(clamp({ ...initial, x: initial.x + dx, y: initial.y + dy }));
    else draw(Math.abs(dx) > Math.abs(dy) ? { ...fit, x: dx } : { ...fit, y: dy });
  });

  stage.addEventListener('pointerup', (event) => {
    if (!pointers.delete(event.pointerId)) return;
    stage.classList.remove('dragging');
    if (initialPinch) {
      pointers.clear();
      initialPinch = undefined;
      if (view.scale < 0.75) actions.close();
      else if (view.scale < 1) draw(fit);
      return;
    }
    const point = position(event);
    const dx = point.x - start.x;
    const dy = point.y - start.y;
    if (!dragged && Math.hypot(dx, dy) <= 6) {
      tap(point, event.pointerType !== 'mouse');
      return;
    }
    // Only a touch swipe starting at a horizontal pan limit can change a zoomed photo.
    const atEdge = initial.x !== 0 && initial.x === view.x && Math.sign(dx) === Math.sign(initial.x);
    if (initial.scale > 1 && (event.pointerType === 'mouse' || !atEdge || Math.abs(dx) <= Math.abs(dy))) return;
    const action = swipe(dx, dy);
    if (action) actions[action]();
    else if (initial.scale === 1) draw(fit);
  });

  stage.addEventListener('pointercancel', reset);
  stage.addEventListener(
    'wheel',
    (event) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : 1;
      if (event.ctrlKey) {
        const scale = Math.max(1, Math.min(5, view.scale * Math.exp((-event.deltaY * unit) / 500)));
        draw(clamp(scaleAt(view, scale, position(event))));
      } else if (view.scale > 1) pan(-event.deltaX * unit, -event.deltaY * unit);
    },
    { passive: false }
  );
  return { reset, toggleZoom, pan };
}
