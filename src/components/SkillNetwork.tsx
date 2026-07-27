import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Course } from '../data/types';
import type { SkillGraph } from '../skills/skills';
import { layoutNetwork, bounds, nodeRadius, type LayoutEdge, type LayoutNode, type NodeKind } from '../skills/layout';
import { useLang } from '../i18n/lang';

interface Props {
  courses: Course[];
  graph: SkillGraph;
  selectedSkillId: string | null;
  onSelectSkill: (id: string | null) => void;
  onSelectCourse: (id: string) => void;
}

/** Validated categorical palette (dataviz slots 1–3; light / dark pairs). */
const NODE_FILL: Record<NodeKind, string> = {
  course: 'fill-[#2a78d6] dark:fill-[#3987e5]',
  domain: 'fill-[#1baf7a] dark:fill-[#199e70]',
  transferable: 'fill-[#eda100] dark:fill-[#c98500]',
};

const truncate = (s: string, n = 22) => (s.length > n ? `${s.slice(0, n)}…` : s);

interface View {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Courts a label: how much this node anchors the picture. Courses get a head
 *  start so the skeleton stays readable even when skills out-connect them. */
const prominence = (n: LayoutNode) => (n.kind === 'course' ? n.degree + 5 : n.degree);

/** How many labels the frame can carry at this zoom, before culling. Zoomed out
 *  only the hubs are named; zoom in and the fringe fills in. */
const labelBudget = (zoom: number) => Math.round(16 * Math.pow(zoom, 1.7));

/** Grow the shorter side so the graph fills the frame instead of letterboxing. */
function fitAspect(b: View, aspect: number): View {
  const w = Math.max(b.w, b.h / aspect);
  const h = Math.max(b.h, b.w * aspect);
  return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h };
}

/** The node mark: courses are rounded squares, domain skills circles,
 *  transferable skills diamonds — identity never rides on color alone. */
function NodeShape({ kind, r, className }: { kind: NodeKind; r: number; className: string }) {
  if (kind === 'course') {
    return <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={5} className={className} />;
  }
  if (kind === 'transferable') {
    return (
      <rect
        x={-r * 0.9}
        y={-r * 0.9}
        width={r * 1.8}
        height={r * 1.8}
        rx={2.5}
        transform="rotate(45)"
        className={className}
      />
    );
  }
  return <circle r={r} className={className} />;
}

export function SkillNetwork({ courses, graph, selectedSkillId, onSelectSkill, onSelectCourse }: Props) {
  const { t, courseTitle } = useLang();
  const [sharedOnly, setSharedOnly] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  // Element fullscreen is unreliable across browsers, so the CSS overlay is the
  // real mechanism; the Fullscreen API is attempted as a bonus and its exit
  // event keeps our state in sync.
  useEffect(() => {
    if (!fullscreen) return;
    void containerRef.current?.requestFullscreen?.().catch(() => {});
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreen(false);
    };
    const onFsChange = () => {
      if (!document.fullscreenElement) setFullscreen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => {});
    };
  }, [fullscreen]);

  const { nodes, edges, neighbors } = useMemo(() => {
    const skills = graph.skills.filter((s) => !sharedOnly || s.courseIds.length >= 2);
    const skillCount = new Map<string, number>();
    for (const s of skills) for (const cid of s.courseIds) skillCount.set(cid, (skillCount.get(cid) ?? 0) + 1);

    const rawNodes = [
      ...courses.map((c) => {
        const degree = skillCount.get(c.id) ?? 0;
        return {
          id: c.id,
          kind: 'course' as NodeKind,
          label: courseTitle(c),
          degree,
          r: nodeRadius('course', degree),
        };
      }),
      ...skills.map((s) => ({
        id: s.id,
        kind: s.type as NodeKind,
        label: s.label,
        degree: s.courseIds.length,
        r: nodeRadius(s.type, s.courseIds.length),
      })),
    ];
    const rawEdges: LayoutEdge[] = [
      ...skills.flatMap((s) => s.courseIds.map((cid) => ({ source: s.id, target: cid, kind: 'skill' as const }))),
      ...graph.courseLinks.map((l) => ({ source: l.a, target: l.b, kind: 'related' as const })),
    ];

    const neighbors = new Map<string, Set<string>>();
    const link = (a: string, b: string) => {
      (neighbors.get(a) ?? neighbors.set(a, new Set()).get(a)!).add(b);
      (neighbors.get(b) ?? neighbors.set(b, new Set()).get(b)!).add(a);
    };
    for (const e of rawEdges) link(e.source, e.target);

    return { nodes: layoutNetwork(rawNodes, rawEdges), edges: rawEdges, neighbors };
  }, [courses, graph, sharedOnly, courseTitle]);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  // Font sizes live in SVG user units, so we need the on-screen size both to
  // keep labels at a constant physical size and to fit the graph to the frame.
  // ResizeObserver does not report a contentRect for <svg>, so the wrapper
  // carries the sizing classes and the SVG simply fills it.
  const frameRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 900, h: 600 });
  useLayoutEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width && height) setBox((b) => (b.w === width && b.h === height ? b : { w: width, h: height }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // `home` frames the whole graph; `view` is what you are actually looking at.
  const extent = useMemo(() => bounds(nodes), [nodes]);
  const home = useMemo(() => fitAspect(extent, box.h / box.w), [extent, box]);
  const homeRef = useRef(home);
  homeRef.current = home;
  const [view, setView] = useState<View>(home);
  // `touched` is false while the view is still the automatic fit, so resizing
  // (and the first real measurement of the box) re-frames — but once the reader
  // has zoomed or panned, only a new graph or Reset view moves the camera.
  const touched = useRef(false);
  useEffect(() => {
    touched.current = false;
    setView(homeRef.current);
  }, [extent]);
  useEffect(() => {
    if (!touched.current) setView(home);
  }, [home]);

  const pxWidth = box.w;

  /** SVG user units per CSS pixel. */
  const unit = view.w / Math.max(pxWidth, 1);

  const clampView = useCallback(
    (v: View): View => {
      const minW = home.w / 12;
      const maxW = home.w * 1.4;
      const w = Math.min(Math.max(v.w, minW), maxW);
      const h = (w / v.w) * v.h;
      return { x: v.x + (v.w - w) / 2, y: v.y + (v.h - h) / 2, w, h };
    },
    [home.w],
  );

  /** Centre the view on a node at a comfortable reading zoom. */
  const focusOn = useCallback(
    (n: LayoutNode) => {
      touched.current = true;
      setView((v) => {
        const w = Math.min(v.w, Math.max(home.w / 5, 420));
        const h = (w / v.w) * v.h;
        return clampView({ x: n.x - w / 2, y: n.y - h / 2, w, h });
      });
    },
    [home.w, clampView],
  );

  // Selecting a skill anywhere — including the Talking-points chips — brings it
  // into view, which is what makes those chips useful on a large graph.
  useEffect(() => {
    if (!selectedSkillId) return;
    const n = nodeById.get(selectedSkillId);
    if (n) focusOn(n);
  }, [selectedSkillId, nodeById, focusOn]);

  // Wheel zoom about the cursor. Registered manually because the handler has to
  // call preventDefault, which React's passive listener would not allow.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      touched.current = true;
      const rect = el.getBoundingClientRect();
      setView((v) => {
        const fx = (e.clientX - rect.left) / rect.width;
        const fy = (e.clientY - rect.top) / rect.height;
        const px = v.x + fx * v.w;
        const py = v.y + fy * v.h;
        const k = Math.pow(1.0015, e.deltaY);
        const next = { x: px - fx * v.w * k, y: py - fy * v.h * k, w: v.w * k, h: v.h * k };
        return clampView(next);
      });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [clampView]);

  // Drag to pan. `moved` tells a pan apart from a click on the background.
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const [panning, setPanning] = useState(false);
  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    if (!d.moved) setPanning(true);
    d.moved = true;
    touched.current = true;
    d.x = e.clientX;
    d.y = e.clientY;
    const rect = e.currentTarget.getBoundingClientRect();
    setView((v) => ({ ...v, x: v.x - (dx / rect.width) * v.w, y: v.y - (dy / rect.height) * v.h }));
  };
  const endDrag = (e: React.PointerEvent<SVGSVGElement>) => {
    if (drag.current?.id === e.pointerId) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
      // Cleared on the next tick so the click that follows can read `moved`.
      const d = drag.current;
      drag.current = null;
      setPanning(false);
      if (d.moved) suppressClick.current = true;
    }
  };
  const suppressClick = useRef(false);

  const focus = hovered ?? selectedSkillId;
  const isDimmed = (id: string) =>
    !!focus && focus !== id && !(neighbors.get(focus)?.has(id) ?? false);
  const edgeActive = (e: LayoutEdge) => !!focus && (e.source === focus || e.target === focus);

  // Label the most prominent nodes that are actually on screen, up to a budget
  // that grows as you zoom, and drop any label that would land on one already
  // placed. Ranking within the viewport means a zoomed-in corner of the fringe
  // still gets named.
  const labelled = useMemo(() => {
    const u = view.w / Math.max(pxWidth, 1);
    const m = 40 * u;
    const onScreen = nodes.filter(
      (n) =>
        n.x > view.x - m && n.x < view.x + view.w + m && n.y > view.y - m && n.y < view.y + view.h + m,
    );
    onScreen.sort((a, b) => prominence(b) - prominence(a));

    const budget = labelBudget(home.w / view.w);
    const taken: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const keep = new Set<string>();
    for (const n of onScreen) {
      if (keep.size >= budget) break;
      // Rough glyph width: CJK runs about one em, latin about half.
      const text = truncate(n.label);
      const em = (n.kind === 'course' ? 12 : 11) * u;
      const w = [...text].reduce((s, c) => s + (c.charCodeAt(0) > 0x2e80 ? em : em * 0.55), 0);
      const cy = n.y + n.r + 11 * u;
      const b = { x0: n.x - w / 2, x1: n.x + w / 2, y0: cy - em, y1: cy + em * 0.35 };
      if (taken.some((o) => b.x0 < o.x1 && b.x1 > o.x0 && b.y0 < o.y1 && b.y1 > o.y0)) continue;
      taken.push(b);
      keep.add(n.id);
    }
    return keep;
  }, [nodes, view, pxWidth, home.w]);

  const showLabel = (n: LayoutNode) =>
    labelled.has(n.id) || !!(focus && (focus === n.id || neighbors.get(focus)?.has(n.id)));

  if (!graph.skills.length) {
    return (
      <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-400 dark:border-slate-800 dark:bg-slate-900">
        {t('noSkills')}
      </p>
    );
  }

  const btn =
    'rounded-lg border border-slate-300 px-2 py-1 text-xs text-slate-600 transition-colors hover:border-blue-400 hover:text-blue-600 dark:border-slate-600 dark:text-slate-300';

  return (
    <div
      ref={containerRef}
      className={
        fullscreen
          ? 'fixed inset-0 z-50 overflow-auto bg-white p-5 dark:bg-slate-900'
          : 'rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900'
      }
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-800 dark:text-slate-100">{t('skillNetworkTitle')}</h2>
        <div className="flex items-center gap-3">
          <span className="text-xs tabular-nums text-slate-400">
            {nodes.length} {t('nodesShown')}
          </span>
          <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <input
              type="checkbox"
              checked={sharedOnly}
              onChange={(e) => setSharedOnly(e.target.checked)}
              className="accent-blue-600"
            />
            {t('sharedOnly')}
          </label>
          <button
            onClick={() => {
              touched.current = false;
              setView(home);
            }}
            className={btn}
          >
            {t('resetView')}
          </button>
          <button
            onClick={() => setFullscreen((v) => !v)}
            aria-pressed={fullscreen}
            title={fullscreen ? t('exitFullscreen') : t('fullscreen')}
            aria-label={fullscreen ? t('exitFullscreen') : t('fullscreen')}
            className={`${btn} text-sm`}
          >
            {fullscreen ? '✕' : '⛶'}
          </button>
        </div>
      </div>

      {/* Legend — identity by shape + color */}
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="-7 -7 14 14">
            <NodeShape kind="course" r={6} className={NODE_FILL.course} />
          </svg>
          {t('legendCourse')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="-7 -7 14 14">
            <NodeShape kind="domain" r={6} className={NODE_FILL.domain} />
          </svg>
          {t('legendKnowledge')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <svg width="12" height="12" viewBox="-8 -8 16 16">
            <NodeShape kind="transferable" r={6} className={NODE_FILL.transferable} />
          </svg>
          {t('legendTransferable')}
        </span>
      </div>

      <div
        ref={frameRef}
        className={fullscreen ? 'h-[calc(100vh-11rem)] w-full' : 'h-[420px] w-full sm:h-[520px] lg:h-[600px]'}
      >
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        className={`h-full w-full touch-none select-none ${
          panning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
        role="img"
        aria-label={t('networkAria')}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onClick={() => {
          if (suppressClick.current) {
            suppressClick.current = false;
            return;
          }
          onSelectSkill(null);
        }}
      >
        {/* Edges under nodes */}
        {edges.map((e, i) => {
          const a = nodeById.get(e.source);
          const b = nodeById.get(e.target);
          if (!a || !b) return null;
          const active = edgeActive(e);
          const dim = !!focus && !active;
          return (
            <line
              key={i}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              strokeDasharray={e.kind === 'related' ? '5 4' : undefined}
              className={`stroke-[#c9c8c1] transition-opacity dark:stroke-[#3a3a37] ${
                active ? 'opacity-100' : dim ? 'opacity-10' : 'opacity-30'
              }`}
              strokeWidth={active ? 2 : 0.8}
            />
          );
        })}

        {nodes.map((n) => {
          const dim = isDimmed(n.id);
          const selected = n.id === selectedSkillId;
          const isCourse = n.kind === 'course';
          const active = focus === n.id;
          return (
            <g
              key={n.id}
              transform={`translate(${n.x},${n.y})${active ? ' scale(1.15)' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={n.label}
              className={`cursor-pointer transition-opacity ${dim ? 'opacity-25' : 'opacity-100'}`}
              onClick={(ev) => {
                ev.stopPropagation();
                if (suppressClick.current) {
                  suppressClick.current = false;
                  return;
                }
                if (isCourse) onSelectCourse(n.id);
                else onSelectSkill(selected ? null : n.id);
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault();
                  if (isCourse) onSelectCourse(n.id);
                  else onSelectSkill(selected ? null : n.id);
                }
              }}
              onMouseEnter={() => setHovered(n.id)}
              onMouseLeave={() => setHovered(null)}
            >
              <title>{n.label}</title>
              {/* 2px surface ring separates overlapping marks. */}
              <NodeShape kind={n.kind} r={n.r + 2} className="fill-white dark:fill-slate-900" />
              <NodeShape kind={n.kind} r={n.r} className={NODE_FILL[n.kind]} />
              {/* Selection halo — keeps the node's own category color. */}
              {selected && (
                <NodeShape
                  kind={n.kind}
                  r={n.r + 4}
                  className="fill-none stroke-slate-800 stroke-2 dark:stroke-slate-100"
                />
              )}
            </g>
          );
        })}

        {/* Labels ride above every mark, so a neighbouring node can never
            paint over the text that names this one. */}
        {nodes.filter(showLabel).map((n) => (
          <text
            key={`l:${n.id}`}
            x={n.x}
            y={n.y + n.r + (n.kind === 'transferable' ? 6 : 3) + 11 * unit}
            textAnchor="middle"
            fontSize={(n.kind === 'course' ? 12 : 11) * unit}
            strokeWidth={3.5 * unit}
            className={`pointer-events-none fill-slate-700 stroke-white transition-opacity [paint-order:stroke] dark:fill-slate-200 dark:stroke-slate-900 ${
              n.kind === 'course' ? 'font-semibold' : ''
            } ${isDimmed(n.id) ? 'opacity-25' : 'opacity-100'}`}
          >
            {truncate(n.label)}
          </text>
        ))}
      </svg>
      </div>

      <p className="mt-2 text-xs text-slate-400">
        {t('networkHint')}
      </p>
    </div>
  );
}
