import { useEffect, useRef } from 'react';

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

function buildFibonacciNodes(count: number, radius: number): Vec3[] {
  const nodes: Vec3[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < count; i += 1) {
    const y = 1 - (i / (count - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i;
    nodes.push({
      x: Math.cos(theta) * r * radius,
      y: y * radius,
      z: Math.sin(theta) * r * radius,
    });
  }
  return nodes;
}

function buildMeshEdges(nodes: Vec3[], maxDist: number): Array<[number, number]> {
  const edges: Array<[number, number]> = [];
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const a = nodes[i]!;
      const b = nodes[j]!;
      const d = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
      if (d <= maxDist) edges.push([i, j]);
    }
  }
  return edges;
}

function buildRingPoints(segments: number, radius: number, tiltX: number, tiltZ: number): Vec3[] {
  const pts: Vec3[] = [];
  const cx = Math.cos(tiltX);
  const sx = Math.sin(tiltX);
  const cz = Math.cos(tiltZ);
  const sz = Math.sin(tiltZ);
  for (let i = 0; i < segments; i += 1) {
    const a = (i / segments) * Math.PI * 2;
    const x0 = Math.cos(a) * radius;
    const y0 = 0;
    const z0 = Math.sin(a) * radius;
    // Rotate X then Z
    const y1 = y0 * cx - z0 * sx;
    const z1 = y0 * sx + z0 * cx;
    const x2 = x0 * cz - y1 * sz;
    const y2 = x0 * sz + y1 * cz;
    pts.push({ x: x2, y: y2, z: z1 });
  }
  return pts;
}

function rotate3D(p: Vec3, ax: number, ay: number): Vec3 {
  const cy = Math.cos(ay);
  const sy = Math.sin(ay);
  const cx = Math.cos(ax);
  const sx = Math.sin(ax);

  const x1 = p.x * cy + p.z * sy;
  const z1 = -p.x * sy + p.z * cy;
  const y2 = p.y * cx - z1 * sx;
  const z2 = p.y * sx + z1 * cx;

  return { x: x1, y: y2, z: z2 };
}

/**
 * Pure Canvas 3D revolving geometric lattice + GPU-friendly mouse-response driver.
 * Zero external 3D dependencies; respects prefers-reduced-motion and pauses when tab is hidden.
 */
export function AmbientMotionLayer() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const spotlightRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

    const nodes = buildFibonacciNodes(22, 165);
    const edges = buildMeshEdges(nodes, 132);
    const ringA = buildRingPoints(72, 235, 0.55, 0.25);
    const ringB = buildRingPoints(72, 275, -0.75, 0.6);
    const ringC = buildRingPoints(56, 120, 1.1, -0.4);

    let width = window.innerWidth;
    let height = window.innerHeight;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    let mouseNormX = 0.5;
    let mouseNormY = 0.45;
    let clientX = width * 0.5;
    let clientY = height * 0.45;
    let smoothX = 0.5;
    let smoothY = 0.45;
    let baseAngleY = 0.4;
    let baseAngleX = 0.28;
    let rafId = 0;
    let cardRafPending = false;
    let lastHoveredReactive: HTMLElement | null = null;

    const updateReactiveSurfaces = () => {
      cardRafPending = false;
      if (spotlightRef.current) {
        spotlightRef.current.style.background = `radial-gradient(560px circle at ${clientX}px ${clientY}px, rgba(232, 218, 178, 0.42), rgba(192, 214, 223, 0.16) 42%, transparent 72%)`;
      }
      const elUnder = document.elementFromPoint(clientX, clientY);
      const reactive =
        elUnder instanceof Element ? (elUnder.closest('.fs-reactive, .fs-reactive-dark') as HTMLElement | null) : null;
      if (lastHoveredReactive && lastHoveredReactive !== reactive) {
        lastHoveredReactive.style.removeProperty('--fs-rx');
        lastHoveredReactive.style.removeProperty('--fs-ry');
      }
      if (reactive) {
        const rect = reactive.getBoundingClientRect();
        reactive.style.setProperty('--fs-rx', `${Math.round(clientX - rect.left)}px`);
        reactive.style.setProperty('--fs-ry', `${Math.round(clientY - rect.top)}px`);
      }
      lastHoveredReactive = reactive;
    };

    const onPointerMove = (e: PointerEvent) => {
      clientX = e.clientX;
      clientY = e.clientY;
      mouseNormX = width > 0 ? clientX / width : 0.5;
      mouseNormY = height > 0 ? clientY / height : 0.5;
      if (!reduceMotion && !cardRafPending) {
        cardRafPending = true;
        window.requestAnimationFrame(updateReactiveSurfaces);
      }
    };

    const project = (v: Vec3, cx: number, cy: number, scale: number) => {
      const fov = 720;
      const zCam = fov + v.z;
      const persp = fov / Math.max(120, zCam);
      return {
        x: cx + v.x * persp * scale,
        y: cy + v.y * persp * scale,
        z: v.z,
        p: persp,
      };
    };

    const drawRing = (
      ringPts: Vec3[],
      ax: number,
      ay: number,
      cx: number,
      cy: number,
      scale: number,
      strokeStyle: string,
      lineWidth: number,
    ) => {
      ctx.beginPath();
      for (let i = 0; i <= ringPts.length; i += 1) {
        const pt = ringPts[i % ringPts.length]!;
        const r = rotate3D(pt, ax, ay);
        const pr = project(r, cx, cy, scale);
        if (i === 0) ctx.moveTo(pr.x, pr.y);
        else ctx.lineTo(pr.x, pr.y);
      }
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    };

    const renderFrame = (tickTime: number) => {
      ctx.clearRect(0, 0, width, height);

      smoothX += (mouseNormX - smoothX) * 0.06;
      smoothY += (mouseNormY - smoothY) * 0.06;

      if (!reduceMotion) {
        baseAngleY += 0.0028;
        baseAngleX = 0.25 + Math.sin(tickTime * 0.00035) * 0.14;
      }

      const camYaw = baseAngleY + (smoothX - 0.5) * 0.85;
      const camPitch = baseAngleX + (smoothY - 0.5) * 0.6;

      // Anchor sculpture off-center toward upper-right so workspace content breathes cleanly
      const centerX = width * 0.72 + (smoothX - 0.5) * -36;
      const centerY = height * 0.44 + (smoothY - 0.5) * -28;
      const scale = Math.max(0.85, Math.min(1.45, Math.min(width, height) / 680));

      // Orbital rings
      drawRing(ringB, camPitch * 0.9, -camYaw * 0.7, centerX, centerY, scale, 'rgba(79, 109, 122, 0.18)', 1.15);
      drawRing(ringA, camPitch, camYaw, centerX, centerY, scale, 'rgba(192, 214, 223, 0.65)', 1.4);
      drawRing(ringC, -camPitch * 1.2, camYaw * 1.3, centerX, centerY, scale, 'rgba(221, 110, 66, 0.22)', 1.1);

      // Transform & project 3D lattice nodes
      const projected = nodes.map((n) => {
        const r = rotate3D(n, camPitch, camYaw);
        return project(r, centerX, centerY, scale);
      });

      // Draw mesh edges with depth-graded alpha
      for (const [ia, ib] of edges) {
        const a = projected[ia]!;
        const b = projected[ib]!;
        const avgZ = (a.z + b.z) * 0.5;
        const alpha = Math.max(0.06, Math.min(0.28, 0.16 - avgZ / 950));
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.strokeStyle = `rgba(79, 109, 122, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Depth-sort nodes so front nodes render crisply over back nodes
      const sorted = projected
        .map((p, idx) => ({ ...p, idx }))
        .sort((a, b) => b.z - a.z);

      for (const node of sorted) {
        const depthRatio = Math.max(0, Math.min(1, (180 - node.z) / 360));
        const radius = (1.8 + depthRatio * 2.4) * Math.min(1.2, scale);
        ctx.beginPath();
        ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
        if (node.idx % 5 === 0) {
          ctx.fillStyle = `rgba(221, 110, 66, ${(0.25 + depthRatio * 0.55).toFixed(3)})`;
        } else if (node.idx % 3 === 0) {
          ctx.fillStyle = `rgba(232, 218, 178, ${(0.45 + depthRatio * 0.45).toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(79, 109, 122, ${(0.2 + depthRatio * 0.45).toFixed(3)})`;
        }
        ctx.fill();
      }

      if (!reduceMotion && !document.hidden) {
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    const onVisibility = () => {
      if (document.hidden) {
        window.cancelAnimationFrame(rafId);
      } else if (!reduceMotion) {
        window.cancelAnimationFrame(rafId);
        rafId = window.requestAnimationFrame(renderFrame);
      }
    };

    window.addEventListener('resize', resize);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    rafId = window.requestAnimationFrame(renderFrame);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('visibilitychange', onVisibility);
      if (lastHoveredReactive) {
        lastHoveredReactive.style.removeProperty('--fs-rx');
        lastHoveredReactive.style.removeProperty('--fs-ry');
      }
    };
  }, []);

  return (
    <div
      aria-hidden="true"
      data-formsaathi-ui="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
    >
      <div ref={spotlightRef} className="absolute inset-0 transition-opacity duration-300" />
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
