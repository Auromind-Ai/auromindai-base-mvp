'use client';

import { useEffect, useRef } from 'react';

/**
 * Pre-render a lightweight 6-sided crystalline snowflake sprite onto an offscreen canvas.
 */
function createSnowflakeSprite(size) {
  const sprite = document.createElement('canvas');
  const pad = 2;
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
  sctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  sctx.lineCap = 'round';

  for (let arm = 0; arm < 6; arm += 1) {
    sctx.save();
    sctx.rotate((arm * Math.PI) / 3);

    sctx.lineWidth = Math.max(1, size * 0.07);
    sctx.beginPath();
    sctx.moveTo(0, 0);
    sctx.lineTo(0, -r);
    sctx.stroke();

    const b1 = r * 0.45;
    const b2 = r * 0.74;
    const l1 = r * 0.28;
    const l2 = r * 0.2;

    sctx.lineWidth = Math.max(0.8, size * 0.05);
    sctx.beginPath();
    sctx.moveTo(0, -b1);
    sctx.lineTo(-l1 * 0.7, -b1 - l1 * 0.7);
    sctx.moveTo(0, -b1);
    sctx.lineTo(l1 * 0.7, -b1 - l1 * 0.7);

    sctx.moveTo(0, -b2);
    sctx.lineTo(-l2 * 0.7, -b2 - l2 * 0.7);
    sctx.moveTo(0, -b2);
    sctx.lineTo(l2 * 0.7, -b2 - l2 * 0.7);
    sctx.stroke();

    sctx.restore();
  }

  sctx.restore();
  return sprite;
}

/**
 * Pre-render a soft radial bokeh dot sprite once to avoid per-frame gradient allocations.
 */
function createGlowSprite(radius) {
  const sprite = document.createElement('canvas');
  const dim = Math.ceil(radius * 4);
  sprite.width = dim;
  sprite.height = dim;
  const sctx = sprite.getContext('2d');
  if (!sctx) return sprite;

  const c = dim / 2;
  const grad = sctx.createRadialGradient(c, c, 0, c, c, c);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
  grad.addColorStop(0.5, 'rgba(226, 232, 255, 0.45)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  sctx.fillStyle = grad;
  sctx.beginPath();
  sctx.arc(c, c, c, 0, Math.PI * 2);
  sctx.fill();
  return sprite;
}

export default function FestiveSnowfall() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d', { alpha: true });
    if (!ctx) return;

    let animationFrameId = null;
    let width = window.innerWidth || document.documentElement.clientWidth || 375;
    let height = window.innerHeight || 667;
    // Use dpr=1 on mobile so high-DPI phones don't stall rendering huge canvases
    const getDpr = (w) => (w < 768 ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
    let dpr = getDpr(width);

    const crystalSprites = [createSnowflakeSprite(16), createSnowflakeSprite(22)];
    const glowSprite = createGlowSprite(4);

    const resize = () => {
      const nextW = window.innerWidth || document.documentElement.clientWidth || 375;
      const nextH = window.innerHeight || 667;
      // Ignore minor mobile address-bar height jitters (< 80px) unless width changed
      if (nextW === width && Math.abs(nextH - height) < 80 && canvas.width > 0) {
        return;
      }
      width = nextW;
      height = nextH;
      dpr = getDpr(width);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const getCounts = (w) => ({
      powder: w < 640 ? 28 : w < 1024 ? 55 : 85,
      crystals: w < 640 ? 10 : w < 1024 ? 20 : 30,
    });

    const resetFlake = (f, spawnAtTop) => {
      const isMobile = width < 640;
      f.x = Math.random() * width;
      f.y = spawnAtTop ? -12 - Math.random() * 40 : Math.random() * height;

      if (f.kind === 'crystal') {
        f.size = isMobile ? 9 + Math.random() * 7 : 10 + Math.random() * 12;
        f.speedY = 0.75 + Math.random() * 0.75;
        f.windBias = (Math.random() - 0.35) * 0.25;
        f.swayAmp = isMobile ? 0.2 + Math.random() * 0.3 : 0.35 + Math.random() * 0.55;
        f.swayFreq = 0.01 + Math.random() * 0.01;
        f.phase = Math.random() * Math.PI * 2;
        f.angle = Math.random() * Math.PI * 2;
        f.spin = (Math.random() - 0.5) * 0.016;
        f.opacity = 0.45 + Math.random() * 0.4;
      } else {
        f.isNear = Math.random() < 0.22;
        f.radius = f.isNear ? 2.2 + Math.random() * 1.4 : 0.9 + Math.random() * 1.1;
        f.speedY = f.isNear ? 1.05 + Math.random() * 0.65 : 0.45 + Math.random() * 0.55;
        f.windBias = (Math.random() - 0.35) * 0.22;
        f.swayAmp = isMobile ? 0.15 + Math.random() * 0.25 : 0.2 + Math.random() * 0.4;
        f.swayFreq = 0.008 + Math.random() * 0.01;
        f.phase = Math.random() * Math.PI * 2;
        f.opacity = f.isNear ? 0.45 + Math.random() * 0.25 : 0.22 + Math.random() * 0.3;
      }
      return f;
    };

    const counts = getCounts(width);
    let flakes = [
      ...Array.from({ length: counts.powder }, () => resetFlake({ kind: 'powder' }, false)),
      ...Array.from({ length: counts.crystals }, (_, i) =>
        resetFlake({ kind: 'crystal', spriteIdx: i % crystalSprites.length }, false)
      ),
    ];

    const handleResize = () => {
      resize();
      const target = getCounts(width);
      const total = target.powder + target.crystals;
      if (flakes.length > total) {
        flakes.length = total;
      } else {
        while (flakes.length < total) {
          const isCrystal = flakes.length % 4 === 0;
          flakes.push(
            resetFlake(
              isCrystal
                ? { kind: 'crystal', spriteIdx: flakes.length % crystalSprites.length }
                : { kind: 'powder' },
              true
            )
          );
        }
      }
    };

    window.addEventListener('resize', handleResize, { passive: true });

    let tick = 0;
    const render = () => {
      if (document.hidden) {
        animationFrameId = requestAnimationFrame(render);
        return;
      }

      tick += 1;
      ctx.clearRect(0, 0, width, height);

      const globalGust = Math.sin(tick * 0.004) * 0.28;

      for (let i = 0; i < flakes.length; i += 1) {
        const f = flakes[i];
        f.y += f.speedY;
        f.x += f.windBias + globalGust + Math.sin(tick * f.swayFreq + f.phase) * f.swayAmp;

        if (f.x > width + 20) f.x = -20;
        else if (f.x < -20) f.x = width + 20;

        if (f.y > height + 20) {
          resetFlake(f, true);
          continue;
        }

        if (f.kind === 'crystal') {
          f.angle += f.spin;
          ctx.save();
          ctx.globalAlpha = f.opacity;
          ctx.translate(f.x, f.y);
          ctx.rotate(f.angle);
          ctx.drawImage(crystalSprites[f.spriteIdx], -f.size / 2, -f.size / 2, f.size, f.size);
          ctx.restore();
        } else if (f.isNear) {
          const d = f.radius * 3.2;
          ctx.globalAlpha = f.opacity;
          ctx.drawImage(glowSprite, f.x - d / 2, f.y - d / 2, d, d);
          ctx.globalAlpha = 1;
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
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 w-full h-full max-w-[100vw] overflow-hidden pointer-events-none z-[60]"
    />
  );
}
