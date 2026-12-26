'use client';

import { useEffect, useRef, useState } from 'react';
import { Snowflake } from 'lucide-react';

/**
 * Create a pre-rendered 6-sided crystalline snowflake sprite on an offscreen canvas
 * so detailed snowflakes render smoothly at 60fps on both mobile and desktop.
 */
function createSnowflakeSprite(size, variant = 0) {
  const sprite = document.createElement('canvas');
  const pad = 6;
  const dim = size + pad * 2;
  sprite.width = dim;
  sprite.height = dim;
  const sctx = sprite.getContext('2d');
  if (!sctx) return sprite;

  const cx = dim / 2;
  const cy = dim / 2;
  const r = size / 2;

  sctx.save();
  sctx.translate(cx, cy);
  sctx.strokeStyle = variant === 1 ? 'rgba(228, 236, 255, 0.95)' : 'rgba(255, 255, 255, 0.95)';
  sctx.lineCap = 'round';
  sctx.shadowColor = 'rgba(196, 181, 253, 0.55)';
  sctx.shadowBlur = 4;

  for (let arm = 0; arm < 6; arm += 1) {
    sctx.save();
    sctx.rotate((arm * Math.PI) / 3);

    sctx.lineWidth = Math.max(1, size * 0.065);
    sctx.beginPath();
    sctx.moveTo(0, 0);
    sctx.lineTo(0, -r);
    sctx.stroke();

    const branch1 = r * 0.44;
    const branch2 = r * 0.72;
    const len1 = r * 0.28;
    const len2 = r * 0.22;

    sctx.lineWidth = Math.max(0.8, size * 0.05);
    sctx.beginPath();
    sctx.moveTo(0, -branch1);
    sctx.lineTo(-len1 * 0.7, -branch1 - len1 * 0.7);
    sctx.moveTo(0, -branch1);
    sctx.lineTo(len1 * 0.7, -branch1 - len1 * 0.7);

    sctx.moveTo(0, -branch2);
    sctx.lineTo(-len2 * 0.7, -branch2 - len2 * 0.7);
    sctx.moveTo(0, -branch2);
    sctx.lineTo(len2 * 0.7, -branch2 - len2 * 0.7);
    sctx.stroke();

    sctx.restore();
  }

  sctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
  sctx.beginPath();
  sctx.arc(0, 0, Math.max(1, size * 0.07), 0, Math.PI * 2);
  sctx.fill();

  sctx.restore();
  return sprite;
}

export default function FestiveSnowfall() {
  const canvasRef = useRef(null);
  const [snowEnabled, setSnowEnabled] = useState(true);

  useEffect(() => {
    if (!snowEnabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (motionQuery.matches) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animationFrameId = null;
    let width = document.documentElement.clientWidth || window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const sprites = [
      createSnowflakeSprite(18, 0),
      createSnowflakeSprite(24, 1),
      createSnowflakeSprite(30, 0),
    ];

    const resize = () => {
      width = document.documentElement.clientWidth || window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const getCounts = (w) => ({
      powder: w < 480 ? 36 : w < 768 ? 55 : w < 1024 ? 80 : 110,
      crystals: w < 480 ? 12 : w < 768 ? 18 : w < 1024 ? 26 : 36,
    });

    const createFlake = (isCrystal, spawnAtTop = false) => {
      const isSmallMobile = width < 480;

      if (isCrystal) {
        const size = isSmallMobile ? 8 + Math.random() * 9 : 10 + Math.random() * 14;
        return {
          kind: 'crystal',
          spriteIdx: Math.floor(Math.random() * sprites.length),
          x: Math.random() * width,
          y: spawnAtTop ? -20 - Math.random() * height * 0.25 : Math.random() * height,
          size,
          speedY: 0.75 + Math.random() * 0.85,
          windBias: (Math.random() - 0.35) * 0.3,
          swayAmp: isSmallMobile ? 0.2 + Math.random() * 0.35 : 0.35 + Math.random() * 0.65,
          swayFreq: 0.01 + Math.random() * 0.012,
          phase: Math.random() * Math.PI * 2,
          angle: Math.random() * Math.PI * 2,
          spin: (Math.random() - 0.5) * 0.018,
          opacity: 0.45 + Math.random() * 0.42,
        };
      }

      const isNear = Math.random() < 0.2;
      return {
        kind: 'powder',
        x: Math.random() * width,
        y: spawnAtTop ? -8 - Math.random() * height * 0.3 : Math.random() * height,
        radius: isNear ? 1.8 + Math.random() * 1.2 : 0.8 + Math.random() * 1.1,
        speedY: isNear ? 1.1 + Math.random() * 0.7 : 0.4 + Math.random() * 0.55,
        windBias: (Math.random() - 0.35) * 0.25,
        swayAmp: isSmallMobile ? 0.15 + Math.random() * 0.3 : 0.2 + Math.random() * 0.45,
        swayFreq: 0.008 + Math.random() * 0.012,
        phase: Math.random() * Math.PI * 2,
        opacity: isNear ? 0.35 + Math.random() * 0.25 : 0.18 + Math.random() * 0.28,
        isNear,
      };
    };

    const counts = getCounts(width);
    let flakes = [
      ...Array.from({ length: counts.powder }, () => createFlake(false, false)),
      ...Array.from({ length: counts.crystals }, () => createFlake(true, false)),
    ];

    const handleResize = () => {
      resize();
      const target = getCounts(width);
      const total = target.powder + target.crystals;
      if (flakes.length > total) {
        flakes = flakes.slice(0, total);
      } else {
        while (flakes.length < total) {
          flakes.push(createFlake(flakes.length % 4 === 0, true));
        }
      }
    };

    window.addEventListener('resize', handleResize, { passive: true });
    window.visualViewport?.addEventListener('resize', handleResize, { passive: true });

    let tick = 0;
    const render = () => {
      if (document.hidden) {
        animationFrameId = requestAnimationFrame(render);
        return;
      }

      tick += 1;
      ctx.clearRect(0, 0, width, height);

      const globalGust = Math.sin(tick * 0.004) * 0.32;

      for (let i = 0; i < flakes.length; i += 1) {
        const f = flakes[i];
        f.y += f.speedY;
        f.x += f.windBias + globalGust + Math.sin(tick * f.swayFreq + f.phase) * f.swayAmp;

        if (f.x > width + 24) f.x = -24;
        else if (f.x < -24) f.x = width + 24;

        if (f.y > height + 24) {
          const replacement = createFlake(f.kind === 'crystal', true);
          replacement.y = -18;
          flakes[i] = replacement;
          continue;
        }

        if (f.kind === 'crystal') {
          f.angle += f.spin;
          ctx.save();
          ctx.globalAlpha = f.opacity;
          ctx.translate(f.x, f.y);
          ctx.rotate(f.angle);
          ctx.drawImage(sprites[f.spriteIdx], -f.size / 2, -f.size / 2, f.size, f.size);
          ctx.restore();
        } else if (f.isNear) {
          const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.radius * 1.9);
          grad.addColorStop(0, `rgba(255, 255, 255, ${f.opacity})`);
          grad.addColorStop(0.55, `rgba(226, 232, 255, ${f.opacity * 0.45})`);
          grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius * 1.9, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = `rgba(255, 255, 255, ${f.opacity})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      animationFrameId = requestAnimationFrame(render);
    };

    animationFrameId = requestAnimationFrame(render);

    return () => {
      if (animationFrameId) cancelAnimationFrame(animationFrameId);
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleResize);
    };
  }, [snowEnabled]);

  return (
    <>
      {snowEnabled && (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="fixed inset-0 w-full h-full max-w-[100vw] overflow-hidden pointer-events-none z-30"
        />
      )}

      <button
        type="button"
        onClick={() => setSnowEnabled((prev) => !prev)}
        title={snowEnabled ? 'Pause snow' : 'Enable snow'}
        aria-label={snowEnabled ? 'Pause snow' : 'Enable snow'}
        className="fixed bottom-3 right-3 sm:bottom-4 sm:right-4 z-40 inline-flex items-center gap-1.5 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-full bg-[#0e0c1a]/85 hover:bg-[#19152e] border border-white/15 text-[10px] sm:text-[11px] font-medium text-zinc-200 shadow-lg backdrop-blur-xl transition-all cursor-pointer"
      >
        <Snowflake
          size={12}
          className={snowEnabled ? 'text-sky-300 animate-spin [animation-duration:8s]' : 'text-zinc-500'}
        />
        <span>{snowEnabled ? 'Snow On' : 'Snow Off'}</span>
      </button>
    </>
  );
}
