'use client';

import { useEffect, useState } from 'react';

// Deterministic flake specs so SSR/hydration is clean and zero random math runs per frame
const SNOWFLAKES = [
  // Mobile + Desktop flakes (22 lightweight GPU-composited layers)
  { left: 3, size: 15, dur: 11, delay: -2, drift: 26, opacity: 0.85, crystal: true, mobile: true },
  { left: 8, size: 5, dur: 9, delay: -6, drift: -18, opacity: 0.65, crystal: false, mobile: true },
  { left: 13, size: 12, dur: 14, delay: -4, drift: 22, opacity: 0.75, crystal: true, mobile: true },
  { left: 18, size: 4, dur: 8.5, delay: -1, drift: -14, opacity: 0.55, crystal: false, mobile: true },
  { left: 23, size: 16, dur: 12.5, delay: -9, drift: 30, opacity: 0.88, crystal: true, mobile: true },
  { left: 28, size: 6, dur: 10.5, delay: -3, drift: -20, opacity: 0.7, crystal: false, mobile: true },
  { left: 33, size: 13, dur: 13.5, delay: -7, drift: 18, opacity: 0.78, crystal: true, mobile: true },
  { left: 38, size: 4, dur: 9.5, delay: -5, drift: -16, opacity: 0.55, crystal: false, mobile: true },
  { left: 43, size: 17, dur: 11.5, delay: -10, drift: 24, opacity: 0.9, crystal: true, mobile: true },
  { left: 48, size: 5, dur: 8, delay: -2.5, drift: -22, opacity: 0.65, crystal: false, mobile: true },
  { left: 53, size: 14, dur: 13, delay: -8, drift: 28, opacity: 0.82, crystal: true, mobile: true },
  { left: 58, size: 4, dur: 10, delay: -4.5, drift: -15, opacity: 0.58, crystal: false, mobile: true },
  { left: 63, size: 16, dur: 12, delay: -6.5, drift: 20, opacity: 0.86, crystal: true, mobile: true },
  { left: 68, size: 6, dur: 9.2, delay: -1.5, drift: -24, opacity: 0.68, crystal: false, mobile: true },
  { left: 73, size: 12, dur: 14.5, delay: -11, drift: 26, opacity: 0.76, crystal: true, mobile: true },
  { left: 78, size: 5, dur: 8.8, delay: -3.5, drift: -18, opacity: 0.6, crystal: false, mobile: true },
  { left: 83, size: 15, dur: 11.8, delay: -7.5, drift: 22, opacity: 0.85, crystal: true, mobile: true },
  { left: 88, size: 4, dur: 9.8, delay: -5.5, drift: -14, opacity: 0.55, crystal: false, mobile: true },
  { left: 93, size: 14, dur: 13.2, delay: -9.5, drift: 20, opacity: 0.8, crystal: true, mobile: true },
  { left: 97, size: 5, dur: 10.2, delay: -2.2, drift: -20, opacity: 0.65, crystal: false, mobile: true },
  { left: 26, size: 11, dur: 15, delay: -12, drift: -16, opacity: 0.72, crystal: true, mobile: true },
  { left: 71, size: 11, dur: 14.2, delay: -10.5, drift: 16, opacity: 0.72, crystal: true, mobile: true },

  // Additional Desktop-only flakes (hidden on < 640px for maximum mobile speed)
  { left: 5, size: 18, dur: 12.2, delay: -4.2, drift: 28, opacity: 0.88, crystal: true, mobile: false },
  { left: 11, size: 5, dur: 9.6, delay: -7.1, drift: -16, opacity: 0.62, crystal: false, mobile: false },
  { left: 16, size: 13, dur: 14.8, delay: -1.8, drift: 24, opacity: 0.75, crystal: true, mobile: false },
  { left: 21, size: 4, dur: 8.9, delay: -5.3, drift: -20, opacity: 0.55, crystal: false, mobile: false },
  { left: 31, size: 17, dur: 11.4, delay: -8.6, drift: 22, opacity: 0.86, crystal: true, mobile: false },
  { left: 36, size: 6, dur: 10.4, delay: -2.9, drift: -18, opacity: 0.68, crystal: false, mobile: false },
  { left: 41, size: 14, dur: 13.8, delay: -6.4, drift: 26, opacity: 0.8, crystal: true, mobile: false },
  { left: 46, size: 4, dur: 9.1, delay: -10.2, drift: -14, opacity: 0.54, crystal: false, mobile: false },
  { left: 55, size: 19, dur: 12.6, delay: -3.7, drift: 30, opacity: 0.9, crystal: true, mobile: false },
  { left: 61, size: 5, dur: 8.7, delay: -7.9, drift: -22, opacity: 0.64, crystal: false, mobile: false },
  { left: 66, size: 13, dur: 14.1, delay: -1.2, drift: 18, opacity: 0.76, crystal: true, mobile: false },
  { left: 76, size: 6, dur: 10.9, delay: -9.1, drift: -20, opacity: 0.66, crystal: false, mobile: false },
  { left: 81, size: 17, dur: 11.9, delay: -5.8, drift: 25, opacity: 0.85, crystal: true, mobile: false },
  { left: 86, size: 4, dur: 9.4, delay: -2.4, drift: -16, opacity: 0.56, crystal: false, mobile: false },
  { left: 91, size: 15, dur: 13.4, delay: -8.1, drift: 20, opacity: 0.82, crystal: true, mobile: false },
  { left: 95, size: 5, dur: 10.1, delay: -4.9, drift: -18, opacity: 0.62, crystal: false, mobile: false },
];

function SnowflakeSvg({ size }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="drop-shadow-[0_0_4px_rgba(255,255,255,0.65)]"
    >
      <path
        d="M12 2V22M2 12H22M4.93 4.93L19.07 19.07M19.07 4.93L4.93 19.07"
        stroke="white"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
      <path
        d="M9.5 4.5L12 7L14.5 4.5M9.5 19.5L12 17L14.5 19.5M4.5 9.5L7 12L4.5 14.5M19.5 9.5L17 12L19.5 14.5"
        stroke="white"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function FestiveSnowfall() {
  // Defer mount slightly so critical above-the-fold content & hydration finish first
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const id = setTimeout(() => setReady(true), 120);
    return () => clearTimeout(id);
  }, []);

  if (!ready) return null;

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 w-full h-full max-w-[100vw] overflow-hidden pointer-events-none z-30 select-none"
    >
      {SNOWFLAKES.map((flake, idx) => (
        <span
          key={idx}
          className={`orbion-snow-flake ${flake.mobile ? 'block' : 'hidden sm:block'}`}
          style={{
            left: `${flake.left}%`,
            opacity: flake.opacity,
            '--snow-dur': `${flake.dur}s`,
            '--snow-delay': `${flake.delay}s`,
            '--snow-drift': `${flake.drift}px`,
          }}
        >
          {flake.crystal ? (
            <SnowflakeSvg size={flake.size} />
          ) : (
            <span
              className="block rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.75)]"
              style={{ width: `${flake.size}px`, height: `${flake.size}px` }}
            />
          )}
        </span>
      ))}

      <style jsx>{`
        .orbion-snow-flake {
          position: absolute;
          top: -32px;
          will-change: transform;
          animation: orbionSnowFall var(--snow-dur, 12s) linear var(--snow-delay, 0s) infinite;
        }
        @keyframes orbionSnowFall {
          0% {
            transform: translate3d(0, -5vh, 0) rotate(0deg);
          }
          50% {
            transform: translate3d(var(--snow-drift, 20px), 52vh, 0) rotate(180deg);
          }
          100% {
            transform: translate3d(0, 108vh, 0) rotate(360deg);
          }
        }
      `}</style>
    </div>
  );
}
