// the lines of text on the drawn resume: how far down the page and where each one ends
const TEXT_LINES = [
  { y: 70, end: 220 },
  { y: 115, end: 310 },
  { y: 135, end: 280 },
  { y: 155, end: 250 },
  { y: 215, end: 310 },
  { y: 235, end: 270 },
  { y: 300, end: 310 },
  { y: 320, end: 230 },
];

// the three spots on it that need work
const CALLOUTS = [
  { name: "A", x: 92, y: 95 },
  { name: "B", x: 262, y: 155 },
  { name: "C", x: 222, y: 320 },
];

// the way the pen goes in the entrance, without ever lifting: once around the page, then down through the text, back and forth.
// each line learns when the pen gets to it and how long it stays, as a share of the whole trip
const PEN = (() => {
  const points: [number, number][] = [[60, 30], [340, 30], [340, 430], [60, 430], [60, 30]];
  TEXT_LINES.forEach(({ y, end }, index) => points.push(...((index % 2 === 0 ? [[90, y], [end, y]] : [[end, y], [90, y]]) as [number, number][])));
  // how far the pen has come at each point
  const far = [0];
  for (let i = 1; i < points.length; i++) far.push(far[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const share = (from: number, to: number, start = 1000) =>
    ({ "--at": (far[from] / far[far.length - 1]).toFixed(4), "--for": ((far[to] - far[from]) / far[far.length - 1]).toFixed(4), "--start": start }) as React.CSSProperties;
  return {
    path: `M${points.map((point) => point.join(" ")).join("L")}`,
    outline: share(0, 4),
    // every second line is drawn from its far end
    lines: TEXT_LINES.map((_, index) => share(5 + index * 2, 6 + index * 2, index % 2 === 0 ? 1000 : -1000)),
  };
})();

// the made up resume drawn as a technical part. it's the drawing in the landing page's hero, and the one the dashboard opens out of
export function BlueprintPage({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 400 470" className={className} aria-hidden>
      {/* the page outline and its lines of text */}
      <rect className="trace" style={PEN.outline} pathLength={1000} x="60" y="30" width="280" height="400" fill="none" stroke="var(--bp-line)" strokeWidth="2" />
      <g stroke="var(--bp-line)" strokeWidth="1.5">
        {TEXT_LINES.map((line, index) => (
          <line key={line.y} className="trace" style={PEN.lines[index]} pathLength={1000} x1="90" y1={line.y} x2={line.end} y2={line.y} />
        ))}
      </g>
      {/* the pen of the entrance: wet yellow ink behind its tip, along one line through the whole page */}
      <g className="pen" fill="none" stroke="var(--bp-hot)" strokeLinecap="round">
        <path className="pen-ink" pathLength={1000} d={PEN.path} strokeWidth="2" />
        <path className="pen-tip" pathLength={1000} d={PEN.path} strokeWidth="9" />
      </g>
      {/* measurements along the top and the side */}
      <g stroke="var(--bp-muted)" strokeWidth="1">
        <g className="measure-x">
          <line x1="60" y1="12" x2="340" y2="12" />
          <line x1="60" y1="6" x2="60" y2="18" />
          <line x1="340" y1="6" x2="340" y2="18" />
        </g>
        <g className="measure-y">
          <line x1="356" y1="30" x2="356" y2="430" />
          <line x1="350" y1="30" x2="362" y2="30" />
          <line x1="350" y1="430" x2="362" y2="430" />
        </g>
      </g>
      <text x="180" y="8" fontSize="10" fill="var(--bp-muted)" className="snap font-drawing">
        1 PAGE
      </text>
      {/* the three callouts, circled in yellow */}
      {CALLOUTS.map((callout) => (
        <g key={callout.name} className="snap">
          <circle cx={callout.x} cy={callout.y} r="12" stroke="var(--bp-hot)" strokeWidth="2" fill="none" />
          <text x={callout.x + 18} y={callout.y + 4} fill="var(--bp-hot)" className="font-drawing" fontSize="11">
            {callout.name}
          </text>
        </g>
      ))}
      {/* the title block with the match rate */}
      <g className="snap">
        <rect x="220" y="370" width="110" height="50" fill="var(--bp-deep)" stroke="var(--bp-line)" />
        <text x="232" y="388" fontSize="9" fill="var(--bp-muted)" className="font-drawing">
          MATCH RATE
        </text>
        <text x="232" y="410" fontSize="19" fill="var(--bp-text)" className="font-drawing">
          62 / 100
        </text>
      </g>
    </svg>
  );
}
