const svgNamespace = "http://www.w3.org/2000/svg";
const chartWidth = 1000;
const chartHeight = 300;
const plot = {
  left: 120,
  right: 976,
  top: 18,
  bottom: 254,
} as const;

export type PointLineSeriesId = "income" | "expense" | "net";

export interface PointLineSeries {
  readonly id: PointLineSeriesId;
  readonly label: string;
  readonly values: readonly number[];
}

export interface PointLineChartOptions {
  readonly animate?: boolean;
  readonly durationMs?: number;
  readonly selectedIndex?: number;
}

interface TickDescriptor {
  readonly value: number;
  readonly y: number;
  readonly isZero: boolean;
}

interface NormalizedPoint {
  readonly u: number;
  readonly y: number;
}

interface StoredPoint {
  readonly u: number;
  readonly y: number;
  readonly value: number;
}

interface StoredSeriesState {
  readonly id: PointLineSeriesId;
  readonly label: string;
  readonly coords: readonly NormalizedPoint[];
  readonly pointCoords: readonly StoredPoint[];
}

interface ChartSnapshot {
  readonly labels: readonly string[];
  readonly ticks: readonly TickDescriptor[];
  readonly zeroY: number;
  readonly domainMinimum: number;
  readonly domainMaximum: number;
  readonly series: readonly StoredSeriesState[];
  frameId: number | null;
}

const chartStates = new WeakMap<SVGSVGElement, ChartSnapshot>();

function svgElement<K extends keyof SVGElementTagNameMap>(
  name: K,
): SVGElementTagNameMap[K] {
  return document.createElementNS(svgNamespace, name);
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

function easeOutCubic(progress: number): number {
  return 1 - (1 - progress) ** 3;
}

function uForIndex(index: number, count: number): number {
  return count <= 1 ? 0.5 : index / (count - 1);
}

function xForU(u: number): number {
  return plot.left + u * (plot.right - plot.left);
}

function sampleYAtU(coords: readonly NormalizedPoint[], u: number): number {
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (!first || !last) {
    return plot.bottom;
  }
  if (coords.length === 1 || u <= first.u) {
    return first.y;
  }
  if (u >= last.u) {
    return last.y;
  }

  for (let index = 0; index < coords.length - 1; index += 1) {
    const start = coords[index];
    const end = coords[index + 1];
    if (!start || !end) {
      continue;
    }
    if (u <= end.u) {
      const span = end.u - start.u;
      return span <= 1e-9
        ? end.y
        : lerp(start.y, end.y, (u - start.u) / span);
    }
  }

  return last.y;
}

function buildUnionKnots(
  first: readonly NormalizedPoint[],
  second: readonly NormalizedPoint[],
): number[] {
  const raw = [...first.map((item) => item.u), ...second.map((item) => item.u)]
    .sort((a, b) => a - b);
  const unique: number[] = [];
  for (const value of raw) {
    const previous = unique[unique.length - 1];
    if (previous === undefined || value - previous > 1e-6) {
      unique.push(value);
    }
  }
  return unique;
}

function buildLinePath(coords: readonly NormalizedPoint[]): string {
  return coords
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${xForU(point.u).toFixed(2)} ${point.y.toFixed(2)}`,
    )
    .join(" ");
}

function buildAreaPath(
  coords: readonly NormalizedPoint[],
  zeroY: number,
): string {
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (!first || !last) {
    return "";
  }
  return `${buildLinePath(coords)} L ${xForU(last.u).toFixed(2)} ${zeroY.toFixed(2)} L ${xForU(first.u).toFixed(2)} ${zeroY.toFixed(2)} Z`;
}

function computeTargetSnapshot(
  labels: readonly string[],
  series: readonly PointLineSeries[],
): ChartSnapshot {
  const values = series.flatMap((item) => item.values);
  const minimum = Math.min(0, ...values);
  const maximum = Math.max(0, ...values);
  const range = Math.max(maximum - minimum, 100);
  const roughTickStep = range / 4;
  const tickMagnitude = 10 ** Math.floor(Math.log10(roughTickStep));
  const normalizedTickStep = roughTickStep / tickMagnitude;
  const tickStep = Math.max(
    100,
    (normalizedTickStep <= 1
      ? 1
      : normalizedTickStep <= 2
        ? 2
        : normalizedTickStep <= 5
          ? 5
          : 10) * tickMagnitude,
  );
  const firstTick = Math.floor(minimum / tickStep) * tickStep;
  const lastTick = Math.ceil(maximum / tickStep) * tickStep;
  const domainPadding = tickStep * 0.25;
  const domainMinimum = firstTick - domainPadding;
  const domainMaximum = lastTick + domainPadding;

  const yForValue = (value: number): number =>
    plot.top +
    ((domainMaximum - value) / (domainMaximum - domainMinimum)) *
      (plot.bottom - plot.top);

  const ticks: TickDescriptor[] = [];
  for (let value = firstTick; value <= lastTick; value += tickStep) {
    const rounded = Math.round(value);
    ticks.push({
      value: rounded,
      y: yForValue(rounded),
      isZero: rounded === 0 && minimum < 0 && maximum > 0,
    });
  }

  const storedSeries: StoredSeriesState[] = series.map((item) => {
    const pointCoords: StoredPoint[] = item.values.map((value, index) => ({
      u: uForIndex(index, labels.length),
      y: yForValue(value),
      value,
    }));
    const coords: NormalizedPoint[] = pointCoords.map(({ u, y }) => ({ u, y }));
    return {
      id: item.id,
      label: item.label,
      coords,
      pointCoords,
    };
  });

  return {
    labels: [...labels],
    ticks,
    zeroY: yForValue(0),
    domainMinimum,
    domainMaximum,
    series: storedSeries,
    frameId: null,
  };
}

function createBackdropGroup(
  ticks: readonly TickDescriptor[],
  labels: readonly string[],
  formatValue: (value: number) => string,
): SVGGElement {
  const group = svgElement("g");

  const grid = svgElement("g");
  grid.setAttribute("class", "point-line-grid");
  const yAxis = svgElement("g");
  yAxis.setAttribute("class", "point-line-axis point-line-y-axis");

  for (const tick of ticks) {
    const line = svgElement("line");
    line.setAttribute("x1", String(plot.left));
    line.setAttribute("x2", String(plot.right));
    line.setAttribute("y1", tick.y.toFixed(2));
    line.setAttribute("y2", tick.y.toFixed(2));
    line.setAttribute(
      "class",
      tick.isZero
        ? "point-line-grid-line point-line-zero-line"
        : "point-line-grid-line",
    );
    grid.append(line);

    const label = svgElement("text");
    label.setAttribute("x", String(plot.left - 10));
    label.setAttribute("y", (tick.y + 4).toFixed(2));
    label.setAttribute("text-anchor", "end");
    label.textContent = formatValue(tick.value);
    yAxis.append(label);
  }

  const xAxis = svgElement("g");
  xAxis.setAttribute("class", "point-line-axis");
  labels.forEach((label, index) => {
    const stride = labels.length >= 24 ? 7 : labels.length >= 14 ? 3 : 1;
    if (
      labels.length > 12 &&
      index !== 0 &&
      index !== labels.length - 1 &&
      index % stride !== 0
    ) {
      return;
    }
    const text = svgElement("text");
    text.setAttribute("x", xForU(uForIndex(index, labels.length)).toFixed(2));
    text.setAttribute("y", "284");
    text.setAttribute("text-anchor", "middle");
    text.textContent = label;
    xAxis.append(text);
  });

  group.append(grid, yAxis, xAxis);
  return group;
}

function commitStaticChart(
  chart: SVGSVGElement,
  snapshot: ChartSnapshot,
  formatValue: (value: number) => string,
  selectedIndex?: number,
): void {
  chart.setAttribute("viewBox", `0 0 ${chartWidth} ${chartHeight}`);
  chart.replaceChildren();

  const description = svgElement("desc");
  description.textContent =
    chart.getAttribute("aria-label") ?? "Gráfico financeiro";

  const backdrop = createBackdropGroup(
    snapshot.ticks,
    snapshot.labels,
    formatValue,
  );

  const selectedGuide =
    selectedIndex !== undefined &&
    selectedIndex >= 0 &&
    selectedIndex < snapshot.labels.length
      ? (() => {
          const line = svgElement("line");
          const x = xForU(uForIndex(selectedIndex, snapshot.labels.length));
          line.setAttribute("x1", x.toFixed(2));
          line.setAttribute("x2", x.toFixed(2));
          line.setAttribute("y1", String(plot.top));
          line.setAttribute("y2", String(plot.bottom));
          line.setAttribute("class", "point-line-selected-guide");
          return line;
        })()
      : null;

  const tooltip = svgElement("g");
  tooltip.setAttribute("class", "point-line-tooltip");
  tooltip.setAttribute("role", "tooltip");
  tooltip.setAttribute("visibility", "hidden");
  tooltip.setAttribute("aria-hidden", "true");
  const tooltipBackground = svgElement("rect");
  tooltipBackground.setAttribute("width", "196");
  tooltipBackground.setAttribute("height", "48");
  tooltipBackground.setAttribute("rx", "8");
  tooltipBackground.setAttribute("class", "point-line-tooltip-background");
  const tooltipLabel = svgElement("text");
  tooltipLabel.setAttribute("x", "12");
  tooltipLabel.setAttribute("y", "19");
  tooltipLabel.setAttribute("class", "point-line-tooltip-label");
  const tooltipValue = svgElement("text");
  tooltipValue.setAttribute("x", "12");
  tooltipValue.setAttribute("y", "38");
  tooltipValue.setAttribute("class", "point-line-tooltip-value");
  tooltip.append(tooltipBackground, tooltipLabel, tooltipValue);

  const showTooltip = (
    x: number,
    y: number,
    label: string,
    value: string,
  ): void => {
    const tooltipWidth = 196;
    const tooltipHeight = 48;
    const tooltipX = Math.max(
      6,
      Math.min(x + 12, chartWidth - tooltipWidth - 6),
    );
    const aboveY = y - tooltipHeight - 12;
    const tooltipY =
      aboveY >= 6
        ? aboveY
        : Math.min(y + 12, chartHeight - tooltipHeight - 6);
    tooltip.setAttribute("transform", `translate(${tooltipX} ${tooltipY})`);
    tooltipLabel.textContent = label;
    tooltipValue.textContent = value;
    tooltip.setAttribute("visibility", "visible");
    tooltip.setAttribute("aria-hidden", "false");
  };
  const hideTooltip = (): void => {
    tooltip.setAttribute("visibility", "hidden");
    tooltip.setAttribute("aria-hidden", "true");
  };

  const seriesGroups = snapshot.series.map((item) => {
    const group = svgElement("g");
    group.setAttribute("class", `point-line-series ${item.id}`);

    const area = svgElement("path");
    area.setAttribute("d", buildAreaPath(item.coords, snapshot.zeroY));
    area.setAttribute("class", "point-line-area");
    group.append(area);

    const path = svgElement("path");
    path.setAttribute("d", buildLinePath(item.coords));
    path.setAttribute("class", "point-line-path");
    group.append(path);

    item.pointCoords.forEach((pt, index) => {
      const point = svgElement("circle");
      const cx = xForU(pt.u);
      const isSelected = selectedIndex === index;
      point.setAttribute("cx", cx.toFixed(2));
      point.setAttribute("cy", pt.y.toFixed(2));
      point.setAttribute("r", isSelected ? "6.5" : "5");
      point.setAttribute("class", "point-line-point");
      if (isSelected) {
        point.classList.add("is-selected");
      }
      const labelText = snapshot.labels[index] ?? "";
      const pointValue = formatValue(pt.value);
      point.setAttribute(
        "aria-label",
        `${item.label}, ${labelText}: ${pointValue}`,
      );
      if (item.id === "net" && pt.value < 0) {
        point.classList.add("negative");
      }
      point.addEventListener("pointerenter", () =>
        showTooltip(cx, pt.y, `${item.label} · ${labelText}`, pointValue),
      );
      point.addEventListener("pointerleave", hideTooltip);
      group.append(point);
    });

    return group;
  });

  if (selectedGuide) {
    chart.append(description, backdrop, selectedGuide, ...seriesGroups, tooltip);
  } else {
    chart.append(description, backdrop, ...seriesGroups, tooltip);
  }
}

function hasMatchingSeries(
  previous: ChartSnapshot,
  next: ChartSnapshot,
): boolean {
  if (previous.series.length !== next.series.length) {
    return false;
  }
  return next.series.every((item) =>
    previous.series.some((candidate) => candidate.id === item.id),
  );
}

export function renderPointLineChart(
  chart: SVGSVGElement,
  labels: readonly string[],
  series: readonly PointLineSeries[],
  formatValue: (value: number) => string,
  options?: PointLineChartOptions,
): void {
  if (
    labels.length === 0 ||
    series.some((item) => item.values.length !== labels.length)
  ) {
    throw new RangeError("O gráfico precisa de séries alinhadas aos períodos.");
  }

  const previous = chartStates.get(chart);
  if (previous?.frameId !== null && previous?.frameId !== undefined) {
    window.cancelAnimationFrame(previous.frameId);
    previous.frameId = null;
  }

  const target = computeTargetSnapshot(labels, series);
  const canAnimate =
    Boolean(previous) &&
    options?.animate !== false &&
    !prefersReducedMotion() &&
    typeof window !== "undefined" &&
    typeof window.requestAnimationFrame === "function" &&
    chart.getBoundingClientRect().width > 0 &&
    previous !== undefined &&
    hasMatchingSeries(previous, target);

  if (!canAnimate || !previous) {
    commitStaticChart(chart, target, formatValue, options?.selectedIndex);
    chartStates.set(chart, target);
    return;
  }

  const durationMs = options?.durationMs ?? 340;
  chart.setAttribute("viewBox", `0 0 ${chartWidth} ${chartHeight}`);
  chart.replaceChildren();

  const description = svgElement("desc");
  description.textContent =
    chart.getAttribute("aria-label") ?? "Gráfico financeiro";

  const prevBackdrop = createBackdropGroup(
    previous.ticks,
    previous.labels,
    formatValue,
  );
  const nextBackdrop = createBackdropGroup(
    target.ticks,
    target.labels,
    formatValue,
  );
  nextBackdrop.setAttribute("opacity", "0");

  interface AnimatedSeriesBinding {
    readonly id: PointLineSeriesId;
    readonly label: string;
    readonly knots: readonly number[];
    readonly fromY: readonly number[];
    readonly toY: readonly number[];
    readonly sameCount: boolean;
    readonly prevPoints: readonly StoredPoint[];
    readonly nextPoints: readonly StoredPoint[];
    readonly area: SVGPathElement;
    readonly path: SVGPathElement;
    readonly prevCircles: readonly SVGCircleElement[];
    readonly nextCircles: readonly SVGCircleElement[];
  }

  const bindings: AnimatedSeriesBinding[] = [];
  const seriesGroups: SVGGElement[] = [];

  for (const nextSeries of target.series) {
    const prevSeries = previous.series.find(
      (candidate) => candidate.id === nextSeries.id,
    );
    if (!prevSeries) {
      commitStaticChart(chart, target, formatValue, options?.selectedIndex);
      chartStates.set(chart, target);
      return;
    }

    const group = svgElement("g");
    group.setAttribute("class", `point-line-series ${nextSeries.id}`);

    const area = svgElement("path");
    area.setAttribute("class", "point-line-area");
    const path = svgElement("path");
    path.setAttribute("class", "point-line-path");
    group.append(area, path);

    const knots = buildUnionKnots(prevSeries.coords, nextSeries.coords);
    const fromY = knots.map((u) => sampleYAtU(prevSeries.coords, u));
    const toY = knots.map((u) => sampleYAtU(nextSeries.coords, u));
    const sameCount =
      prevSeries.pointCoords.length === nextSeries.pointCoords.length;

    const prevCircles: SVGCircleElement[] = [];
    if (!sameCount) {
      for (const pt of prevSeries.pointCoords) {
        const circle = svgElement("circle");
        circle.setAttribute("cx", xForU(pt.u).toFixed(2));
        circle.setAttribute("cy", pt.y.toFixed(2));
        circle.setAttribute("r", "5");
        circle.setAttribute("class", "point-line-point");
        if (nextSeries.id === "net" && pt.value < 0) {
          circle.classList.add("negative");
        }
        group.append(circle);
        prevCircles.push(circle);
      }
    }

    const nextCircles: SVGCircleElement[] = [];
    nextSeries.pointCoords.forEach((pt, index) => {
      const circle = svgElement("circle");
      circle.setAttribute("cx", xForU(pt.u).toFixed(2));
      circle.setAttribute("cy", pt.y.toFixed(2));
      circle.setAttribute(
        "r",
        options?.selectedIndex === index ? "6.5" : "5",
      );
      circle.setAttribute("class", "point-line-point");
      if (options?.selectedIndex === index) {
        circle.classList.add("is-selected");
      }
      if (nextSeries.id === "net" && pt.value < 0) {
        circle.classList.add("negative");
      }
      if (!sameCount) {
        circle.setAttribute("opacity", "0");
      }
      group.append(circle);
      nextCircles.push(circle);
    });

    bindings.push({
      id: nextSeries.id,
      label: nextSeries.label,
      knots,
      fromY,
      toY,
      sameCount,
      prevPoints: prevSeries.pointCoords,
      nextPoints: nextSeries.pointCoords,
      area,
      path,
      prevCircles,
      nextCircles,
    });
    seriesGroups.push(group);
  }

  chart.append(description, prevBackdrop, nextBackdrop, ...seriesGroups);

  const liveSnapshot: ChartSnapshot = {
    labels: target.labels,
    ticks: previous.ticks,
    zeroY: previous.zeroY,
    domainMinimum: previous.domainMinimum,
    domainMaximum: previous.domainMaximum,
    series: previous.series,
    frameId: null,
  };
  chartStates.set(chart, liveSnapshot);

  const startTime = performance.now();

  const step = (now: number): void => {
    const rawProgress = Math.min(1, Math.max(0, (now - startTime) / durationMs));
    const t = easeOutCubic(rawProgress);

    prevBackdrop.setAttribute(
      "opacity",
      Math.max(0, 1 - rawProgress * 1.6).toFixed(3),
    );
    nextBackdrop.setAttribute(
      "opacity",
      Math.max(0, Math.min(1, (rawProgress - 0.25) / 0.75)).toFixed(3),
    );

    const frameZeroY = lerp(previous.zeroY, target.zeroY, t);
    const frameSeries: StoredSeriesState[] = [];

    for (const binding of bindings) {
      const coords: NormalizedPoint[] = binding.knots.map((u, index) => ({
        u,
        y: lerp(
          binding.fromY[index] ?? plot.bottom,
          binding.toY[index] ?? plot.bottom,
          t,
        ),
      }));

      binding.path.setAttribute("d", buildLinePath(coords));
      binding.area.setAttribute("d", buildAreaPath(coords, frameZeroY));

      if (binding.sameCount) {
        const pointCoords: StoredPoint[] = binding.nextPoints.map(
          (nextPt, index) => {
            const prevPt = binding.prevPoints[index] ?? nextPt;
            const u = lerp(prevPt.u, nextPt.u, t);
            const y = lerp(prevPt.y, nextPt.y, t);
            const circle = binding.nextCircles[index];
            if (circle) {
              circle.setAttribute("cx", xForU(u).toFixed(2));
              circle.setAttribute("cy", y.toFixed(2));
            }
            return { u, y, value: lerp(prevPt.value, nextPt.value, t) };
          },
        );
        frameSeries.push({
          id: binding.id,
          label: binding.label,
          coords,
          pointCoords,
        });
      } else {
        const prevOpacity = Math.max(0, 1 - rawProgress * 2.2);
        const nextOpacity = Math.max(0, Math.min(1, (rawProgress - 0.2) / 0.8));

        binding.prevPoints.forEach((pt, index) => {
          const circle = binding.prevCircles[index];
          if (circle) {
            circle.setAttribute("cy", sampleYAtU(coords, pt.u).toFixed(2));
            circle.setAttribute("opacity", prevOpacity.toFixed(3));
          }
        });

        const pointCoords: StoredPoint[] = binding.nextPoints.map(
          (pt, index) => {
            const y = sampleYAtU(coords, pt.u);
            const circle = binding.nextCircles[index];
            if (circle) {
              circle.setAttribute("cy", y.toFixed(2));
              circle.setAttribute("opacity", nextOpacity.toFixed(3));
            }
            return { u: pt.u, y, value: pt.value };
          },
        );

        frameSeries.push({
          id: binding.id,
          label: binding.label,
          coords,
          pointCoords,
        });
      }
    }

    if (rawProgress < 1) {
      chartStates.set(chart, {
        labels: rawProgress < 0.5 ? previous.labels : target.labels,
        ticks: rawProgress < 0.5 ? previous.ticks : target.ticks,
        zeroY: frameZeroY,
        domainMinimum: lerp(previous.domainMinimum, target.domainMinimum, t),
        domainMaximum: lerp(previous.domainMaximum, target.domainMaximum, t),
        series: frameSeries,
        frameId: window.requestAnimationFrame(step),
      });
      return;
    }

    commitStaticChart(chart, target, formatValue, options?.selectedIndex);
    chartStates.set(chart, target);
  };

  liveSnapshot.frameId = window.requestAnimationFrame(step);
}