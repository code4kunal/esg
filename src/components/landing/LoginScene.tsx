/**
 * Illustrated background for the sign-in brand panel: an electric bus driving
 * through the city past a solar-roofed depot, chargers and wind turbines.
 * Pure SVG + CSS (landing.css `sc-*`); motion stops for reduced-motion users.
 */
import { useEffect, useState } from "react";

function useReducedMotion() {
  const [reduce, setReduce] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduce(m.matches);
    const on = () => setReduce(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return reduce;
}

function Turbine({
  x,
  y,
  h,
  dur,
  reduce,
}: {
  x: number;
  y: number;
  h: number;
  dur: number;
  reduce: boolean;
}) {
  const r = h * 0.42;
  return (
    <g>
      <path
        d={`M${x - 2.2} ${y + h} L${x - 0.8} ${y} L${x + 0.8} ${y} L${x + 2.2} ${y + h} Z`}
        fill="#2c6b70"
        className="sc-tower"
      />
      <g>
        {[0, 120, 240].map((a) => (
          <path
            key={a}
            d={`M${x} ${y} Q${x + 3} ${y - r * 0.5} ${x} ${y - r} Q${x - 2} ${y - r * 0.5} ${x} ${y} Z`}
            fill="#cdeee9"
            className="sc-blade"
            transform={`rotate(${a} ${x} ${y})`}
          />
        ))}
        {!reduce && (
          <animateTransform
            attributeName="transform"
            type="rotate"
            from={`0 ${x} ${y}`}
            to={`360 ${x} ${y}`}
            dur={`${dur}s`}
            repeatCount="indefinite"
          />
        )}
      </g>
      <circle cx={x} cy={y} r={2.4} fill="#e6fffa" />
    </g>
  );
}

function Bus({ className, flip = false }: { className: string; flip?: boolean }) {
  // drawn facing right, 160 × 54, wheels on y = 0 baseline at the bottom
  return (
    <g className={className}>
      <g transform={flip ? "translate(160 0) scale(-1 1)" : undefined}>
        <g className="sc-bob">
          {/* headlight beam */}
          <path d="M158 34 L230 26 L230 50 Z" fill="url(#sc-beam)" />
          <rect x="0" y="4" width="158" height="40" rx="9" fill="#f0fdfa" />
          <rect x="0" y="4" width="158" height="9" rx="6" fill="#ccfbf1" />
          {/* windows */}
          {[10, 34, 58, 82, 106].map((wx) => (
            <rect key={wx} x={wx} y="15" width="19" height="13" rx="2.5" fill="#134e4a" />
          ))}
          <path d="M132 15 H150 Q155 15 155 21 V30 H132 Z" fill="#134e4a" />
          {/* livery stripe + EV mark */}
          <rect x="0" y="31" width="158" height="5" fill="#14b8a6" />
          <rect x="0" y="36" width="158" height="2" fill="#34d399" />
          <path d="M70 24 l-4 7 h4 l-2 6 6 -9 h-4 l2 -4 z" fill="#facc15" opacity="0.95" />
          <circle cx="154" cy="38" r="2.4" fill="#fef9c3" />
          {/* wheels */}
          {[30, 124].map((cx) => (
            <g key={cx}>
              <circle cx={cx} cy="45" r="9" fill="#0f172a" />
              <circle cx={cx} cy="45" r="3.4" fill="#94a3b8" />
              <path
                d={`M${cx - 6} 45 H${cx + 6} M${cx} 39 V51`}
                stroke="#cbd5e1"
                strokeWidth="1"
                className="sc-spin"
              />
            </g>
          ))}
        </g>
      </g>
    </g>
  );
}

export function LoginScene() {
  const reduce = useReducedMotion();
  // building blocks of the skyline: [x, width, height]
  const city: [number, number, number][] = [
    [0, 46, 88],
    [50, 30, 120],
    [84, 52, 72],
    [140, 34, 140],
    [178, 44, 96],
    [226, 28, 118],
    [258, 50, 80],
    [312, 36, 104],
    [352, 40, 70],
  ];
  return (
    <svg
      className="absolute inset-x-0 bottom-0 h-[52%] w-full"
      viewBox="0 0 800 380"
      preserveAspectRatio="xMidYMax slice"
      aria-hidden
    >
      <defs>
        <radialGradient id="sc-sun" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#6ee7b7" stopOpacity="0.55" />
          <stop offset="1" stopColor="#6ee7b7" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="sc-beam" x1="0" x2="1">
          <stop offset="0" stopColor="#fef9c3" stopOpacity="0.55" />
          <stop offset="1" stopColor="#fef9c3" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="sc-panel" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#38bdf8" />
          <stop offset="1" stopColor="#1e3a8a" />
        </linearGradient>
        <linearGradient id="sc-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0B2E33" stopOpacity="1" />
          <stop offset="0.35" stopColor="#0B2E33" stopOpacity="0" />
        </linearGradient>
        <radialGradient id="sc-sun-day" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#fde68a" stopOpacity="0.85" />
          <stop offset="1" stopColor="#fde68a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="sc-fade-day" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#dff4f6" stopOpacity="1" />
          <stop offset="0.35" stopColor="#dff4f6" stopOpacity="0" />
        </linearGradient>
      </defs>

      {/* sun glow over the hills */}
      <circle cx="640" cy="150" r="150" fill="url(#sc-sun)" className="sc-glow sc-sunglow" />
      <g className="sc-rays" opacity="0.35">
        {Array.from({ length: 12 }).map((_, i) => (
          <rect
            key={i}
            x="638"
            y="70"
            width="4"
            height="34"
            rx="2"
            fill="#a7f3d0"
            className="sc-ray"
            transform={`rotate(${i * 30} 640 150)`}
          />
        ))}
      </g>
      <circle cx="640" cy="150" r="34" fill="#a7f3d0" opacity="0.5" className="sc-disc" />

      {/* drifting clouds */}
      {[
        [80, 0.9, "0s", 70],
        [300, 0.7, "-25s", 90],
        [560, 0.55, "-50s", 110],
      ].map(([y, sc, d, dur], i) => (
        <g
          key={i}
          className="sc-cloud"
          style={{ animationDelay: d as string, animationDuration: `${dur}s` }}
        >
          <g
            transform={`translate(0 ${80 + i * 22}) scale(${sc})`}
            opacity="0.16"
            className="sc-cloud-body"
          >
            <ellipse cx="40" cy="20" rx="40" ry="12" fill="#e6fffa" />
            <ellipse cx="62" cy="12" rx="24" ry="12" fill="#e6fffa" />
            <ellipse cx="26" cy="14" rx="18" ry="10" fill="#e6fffa" />
          </g>
        </g>
      ))}

      {/* birds */}
      <g className="sc-birds" opacity="0.6">
        {[
          [0, 0],
          [16, 6],
          [30, -4],
        ].map(([bx, by], i) => (
          <path
            key={i}
            d={`M${bx} ${by} q4 -4 8 0 q4 -4 8 0`}
            fill="none"
            stroke="#d1fae5"
            strokeWidth="1.4"
            strokeLinecap="round"
            className="sc-flap sc-bird"
            style={{ animationDelay: `${i * 0.15}s` }}
          />
        ))}
      </g>

      {/* far hills + turbines */}
      <path
        d="M0 262 Q110 214 230 246 T470 236 T800 228 V380 H0 Z"
        fill="#0f3c41"
        className="sc-hill"
      />
      <Turbine x={520} y={150} h={88} dur={7} reduce={reduce} />
      <Turbine x={592} y={170} h={70} dur={5.5} reduce={reduce} />
      <Turbine x={666} y={140} h={92} dur={8} reduce={reduce} />
      <Turbine x={742} y={176} h={60} dur={6} reduce={reduce} />

      {/* city skyline with lit windows */}
      {city.map(([x, w, h], i) => (
        <g key={x}>
          <rect
            x={x}
            y={300 - h}
            width={w}
            height={h}
            fill={i % 2 ? "#0c3237" : "#0e383d"}
            className={i % 2 ? "sc-bld-a" : "sc-bld-b"}
          />
          {Array.from({ length: Math.floor(h / 18) }).map((_, r) =>
            Array.from({ length: Math.max(1, Math.floor(w / 14)) }).map((__, c) =>
              (r + c + i) % 3 === 0 ? (
                <rect
                  key={`${r}-${c}`}
                  x={x + 5 + c * 13}
                  y={300 - h + 8 + r * 18}
                  width="5"
                  height="7"
                  fill="#fde68a"
                  className={(r + i) % 4 === 0 ? "sc-win sc-twinkle" : "sc-win"}
                  opacity="0.55"
                  style={{ animationDelay: `${(r * 7 + c * 3 + i) % 9}s` }}
                />
              ) : null,
            ),
          )}
        </g>
      ))}

      {/* depot with a solar roof */}
      <rect x="420" y="250" width="210" height="50" fill="#124449" className="sc-depot" />
      <rect x="420" y="246" width="210" height="6" fill="#1b5a60" className="sc-depot-top" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <path
          key={i}
          d={`M${428 + i * 33} 246 L${436 + i * 33} 228 L${462 + i * 33} 228 L${454 + i * 33} 246 Z`}
          fill="url(#sc-panel)"
          stroke="#7dd3fc"
          strokeWidth="0.6"
          strokeOpacity="0.6"
        />
      ))}
      {/* sunlight sweeping across the panels */}
      <clipPath id="sc-panels-clip">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={i}
            d={`M${428 + i * 33} 246 L${436 + i * 33} 228 L${462 + i * 33} 228 L${454 + i * 33} 246 Z`}
          />
        ))}
      </clipPath>
      <g clipPath="url(#sc-panels-clip)">
        <rect
          x="380"
          y="220"
          width="18"
          height="40"
          fill="#e0f2fe"
          opacity="0.55"
          className="sc-sweep"
        />
      </g>
      {/* energy flowing from the roof to the chargers */}
      <path
        d="M630 250 Q650 252 660 268"
        fill="none"
        stroke="#34d399"
        strokeWidth="1.6"
        strokeDasharray="3 5"
        className="sc-energy"
      />
      <path
        d="M630 250 Q680 248 698 268"
        fill="none"
        stroke="#34d399"
        strokeWidth="1.6"
        strokeDasharray="3 5"
        className="sc-energy"
      />
      <rect x="440" y="266" width="44" height="34" fill="#0b2e33" className="sc-door" />
      <rect x="500" y="266" width="44" height="34" fill="#0b2e33" className="sc-door" />
      <rect x="560" y="262" width="56" height="12" rx="2" fill="#14b8a6" opacity="0.85" />
      <text
        x="588"
        y="271"
        textAnchor="middle"
        fontSize="7.5"
        fontWeight="700"
        fill="#f0fdfa"
        letterSpacing="1"
      >
        EV DEPOT
      </text>

      {/* chargers */}
      {[652, 690].map((x, i) => (
        <g key={x}>
          <rect x={x} y="268" width="16" height="32" rx="3" fill="#e6fffa" />
          <rect x={x + 3} y="272" width="10" height="7" rx="1" fill="#0f766e" />
          <path
            d={`M${x + 9} 283 l-4 6 h3 l-1 5 5 -7 h-3 l1 -4 z`}
            fill="#22c55e"
            className="sc-charge"
            style={{ animationDelay: `${i * 0.8}s` }}
          />
        </g>
      ))}

      {/* trees */}
      {[
        [372, 286, 14],
        [398, 290, 10],
        [722, 284, 15],
        [760, 290, 11],
        [20, 292, 10],
      ].map(([x, y, r]) => (
        <g key={x}>
          <rect x={x - 1.5} y={y} width="3" height={300 - y} fill="#134e4a" />
          <circle cx={x} cy={y - r * 0.4} r={r} fill="#15803d" opacity="0.9" />
          <circle cx={x + r * 0.4} cy={y - r * 0.8} r={r * 0.6} fill="#22c55e" opacity="0.6" />
        </g>
      ))}
      {/* leaves lifting off the trees */}
      {[
        [372, 270, "0s"],
        [722, 266, "2.2s"],
        [398, 280, "4.1s"],
        [760, 278, "6s"],
        [20, 282, "3.1s"],
      ].map(([x, y, d], i) => (
        <path
          key={i}
          d={`M${x} ${y} q3 -4 7 0 q-3 4 -7 0 z`}
          fill="#86efac"
          className="sc-leaf"
          style={{ animationDelay: d as string }}
        />
      ))}

      {/* ground and road */}
      <rect x="0" y="300" width="800" height="80" fill="#072428" className="sc-ground" />
      <rect x="0" y="312" width="800" height="40" fill="#0a1d20" />
      <line
        x1="0"
        y1="332"
        x2="800"
        y2="332"
        stroke="#e2e8f0"
        strokeOpacity="0.35"
        strokeWidth="2"
        strokeDasharray="18 16"
        className="sc-lane"
      />

      {/* buses (the far one smaller, going the other way) */}
      <g transform="translate(0 270) scale(0.62)">
        <Bus className="sc-bus-back" flip />
      </g>
      <g transform="translate(0 288)">
        <Bus className="sc-bus" />
      </g>

      {/* soften where the scene meets the text */}
      <rect x="0" y="0" width="800" height="200" fill="url(#sc-fade)" className="sc-fadefill" />
    </svg>
  );
}
