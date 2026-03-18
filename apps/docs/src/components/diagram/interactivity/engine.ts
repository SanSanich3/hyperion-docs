import type { InteractivityOptions, InteractivityHandle } from './types';

const HIGHLIGHT_COLOR = '#e94560';
const DATA_ATTR = 'data-diagram-interactivity';
const SHAPE_SELECTOR = 'rect, circle, polygon, path, ellipse';
const HIT_AREA_MULTIPLIER = 10;
const EDGE_ID_REGEX = /^L_(.+?)(?:_\d+)+$/;
const NODE_ID_REGEX = /^flowchart-(.+)-(\d+)$/;

// ── Topology parsing ────────────────────────────────────────

function parseNodeKey(elementId: string): string | null {
  return elementId.match(NODE_ID_REGEX)?.[1] ?? null;
}

interface GraphTopology {
  nodeKeyCache: Map<SVGGElement, string>;
  nodeByKey: Map<string, SVGGElement>;
  edgeEndpoints: Map<SVGPathElement, [string, string]>;
  nodeEdges: Map<string, SVGPathElement[]>;
}

/**
 * Parse the Mermaid SVG's graph topology by extracting node keys and
 * resolving edge IDs against known entity keys.
 *
 * Edge IDs use the format `L_{src}_{tgt}_{index}` where src/tgt may
 * contain underscores. Resolution tries every `_` split position against
 * known keys, with a discovery loop for subgraph names.
 */
function parseTopology(
  nodes: SVGGElement[],
  edges: SVGPathElement[],
): GraphTopology {
  const nodeKeyCache = new Map<SVGGElement, string>();
  const entityKeys = new Set<string>();
  const nodeByKey = new Map<string, SVGGElement>();

  for (const el of nodes) {
    const key = parseNodeKey(el.id);
    if (key) {
      nodeKeyCache.set(el, key);
      entityKeys.add(key);
      nodeByKey.set(key, el);
    }
  }

  const edgeEndpoints = new Map<SVGPathElement, [string, string]>();
  const nodeEdges = new Map<string, SVGPathElement[]>();

  function register(edge: SVGPathElement, src: string, tgt: string) {
    edgeEndpoints.set(edge, [src, tgt]);
    for (const k of [src, tgt]) {
      if (!nodeEdges.has(k)) nodeEdges.set(k, []);
      nodeEdges.get(k)!.push(edge);
    }
  }

  function tryParse(edge: SVGPathElement): boolean {
    const m = edge.id.match(EDGE_ID_REGEX);
    if (!m) return false;
    const middle = m[1];
    for (let i = middle.indexOf('_'); i !== -1; i = middle.indexOf('_', i + 1)) {
      const src = middle.substring(0, i);
      const tgt = middle.substring(i + 1);
      if (entityKeys.has(src) && entityKeys.has(tgt)) {
        register(edge, src, tgt);
        return true;
      }
    }
    return false;
  }

  // First pass: resolve using known node keys
  const unresolved = edges.filter((e) => !tryParse(e));

  // Discovery pass: infer subgraph keys from partially matched edges
  let changed = true;
  while (changed && unresolved.length > 0) {
    changed = false;
    for (let i = unresolved.length - 1; i >= 0; i--) {
      if (tryParse(unresolved[i])) {
        unresolved.splice(i, 1);
        changed = true;
        continue;
      }
      const m = unresolved[i].id.match(EDGE_ID_REGEX);
      if (!m) continue;
      const middle = m[1];
      const candidates: [string, string][] = [];
      for (let j = middle.indexOf('_'); j !== -1; j = middle.indexOf('_', j + 1)) {
        const src = middle.substring(0, j);
        const tgt = middle.substring(j + 1);
        if (entityKeys.has(src) || entityKeys.has(tgt)) {
          candidates.push([src, tgt]);
        }
      }
      if (candidates.length === 1) {
        const [src, tgt] = candidates[0];
        entityKeys.add(src);
        entityKeys.add(tgt);
        register(unresolved[i], src, tgt);
        unresolved.splice(i, 1);
        changed = true;
      }
    }
  }

  return { nodeKeyCache, nodeByKey, edgeEndpoints, nodeEdges };
}

// ── Label extraction ────────────────────────────────────────

function getNodeLabel(nodeEl: SVGGElement): string {
  const labelEl = nodeEl.querySelector('.nodeLabel');
  if (!labelEl) return '?';
  const clone = labelEl.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('br, small, p').forEach((el) => {
    if (el.tagName === 'BR') el.replaceWith('\n');
    else if (el.tagName === 'SMALL') el.remove();
  });
  const firstLine = (clone.textContent ?? '').split('\n')[0].trim();
  return firstLine || labelEl.textContent?.trim() || '?';
}

function getEdgeLabel(svgEl: SVGSVGElement, edge: SVGPathElement): string | null {
  const labelEl = svgEl.querySelector(`.label[data-id="${edge.id}"]`);
  if (!labelEl) return null;
  return labelEl.textContent?.trim() || null;
}

// ── Main setup ──────────────────────────────────────────────

export function setupInteractivity(
  container: HTMLElement,
  options: InteractivityOptions = {},
): InteractivityHandle {
  const svgEl = container.querySelector('svg')!;
  if (!svgEl) return { cleanup: () => {} };

  const edges = [...svgEl.querySelectorAll<SVGPathElement>('.flowchart-link')];
  const nodes = [...svgEl.querySelectorAll<SVGGElement>('.node')];
  if (edges.length === 0 && nodes.length === 0) return { cleanup: () => {} };

  const highlightColor = options.highlightColor ?? HIGHLIGHT_COLOR;
  const abort = new AbortController();
  const on = <K extends keyof HTMLElementEventMap>(
    el: EventTarget,
    evt: K,
    fn: (e: HTMLElementEventMap[K]) => void,
    capture = true,
  ) => el.addEventListener(evt, fn as EventListener, { signal: abort.signal, capture });

  // O(1) lookups
  const nodeSet = new Set<SVGElement>(nodes);
  const edgeSet = new Set<SVGElement>(edges);

  // ── Topology ──

  const { nodeKeyCache, nodeByKey, edgeEndpoints, nodeEdges } = parseTopology(nodes, edges);

  function connectedEdges(nodeEl: SVGGElement): SVGPathElement[] {
    const key = nodeKeyCache.get(nodeEl);
    return key ? (nodeEdges.get(key) ?? []) : [];
  }

  function isEdgeOwnedBySelectedNode(edge: SVGPathElement): boolean {
    const keys = edgeEndpoints.get(edge);
    return (
      keys?.some((k) => {
        const el = nodeByKey.get(k);
        return el !== undefined && selection.has(el);
      }) ?? false
    );
  }

  // ── Highlighted arrowhead markers ──

  const hlMarkerIds = new Map<string, string>();
  svgEl.querySelectorAll('marker').forEach((marker) => {
    const clone = marker.cloneNode(true) as SVGMarkerElement;
    clone.id = marker.id + '-hl';
    clone.setAttribute(DATA_ATTR, 'marker');
    clone.querySelectorAll('.arrowMarkerPath').forEach((el) => {
      (el as SVGElement).style.fill = highlightColor;
      (el as SVGElement).style.stroke = highlightColor;
    });
    marker.parentNode!.insertBefore(clone, marker.nextSibling);
    hlMarkerIds.set(marker.id, clone.id);
  });

  // Precompute marker swap data per edge
  const edgeMarkerSwap = new Map<SVGPathElement, Array<{ attr: string; orig: string; hl: string }>>();
  for (const edge of edges) {
    const swaps: Array<{ attr: string; orig: string; hl: string }> = [];
    for (const attr of ['marker-end', 'marker-start'] as const) {
      const val = edge.getAttribute(attr);
      if (!val) continue;
      const m = val.match(/url\(#(.+?)\)/);
      if (!m) continue;
      const hlId = hlMarkerIds.get(m[1]);
      if (hlId) swaps.push({ attr, orig: val, hl: `url(#${hlId})` });
    }
    if (swaps.length > 0) edgeMarkerSwap.set(edge, swaps);
  }

  // ── Hit areas (wider invisible strokes for easier edge targeting) ──

  const hitAreaToEdge = new Map<SVGPathElement, SVGPathElement>();

  for (const edge of edges) {
    const strokeWidth = parseFloat(getComputedStyle(edge).strokeWidth) || 1;
    const hitWidth = Math.max(8, strokeWidth * HIT_AREA_MULTIPLIER);

    const hitArea = edge.cloneNode() as SVGPathElement;
    hitArea.setAttribute('class', 'edge-hitarea');
    hitArea.removeAttribute('marker-end');
    hitArea.removeAttribute('marker-start');
    hitArea.removeAttribute('id');
    hitArea.setAttribute(DATA_ATTR, 'hitarea');
    hitArea.setAttribute(
      'style',
      `stroke: transparent !important; stroke-width: ${hitWidth}px !important; fill: none !important; pointer-events: stroke; cursor: pointer;`,
    );
    edge.parentNode!.insertBefore(hitArea, edge);
    hitAreaToEdge.set(hitArea, edge);
  }

  // ── Visual highlighting ──

  // Precompute shape elements per node for fast style toggling
  const nodeShapes = new Map<SVGGElement, SVGElement[]>();
  for (const node of nodes) {
    nodeShapes.set(node, [...node.querySelectorAll<SVGElement>(SHAPE_SELECTOR)]);
  }

  function setEdgeHighlight(edge: SVGPathElement, active: boolean) {
    if (active) {
      edge.style.setProperty('stroke', highlightColor, 'important');
      edge.style.setProperty('stroke-width', '2.5px', 'important');
    } else {
      edge.style.removeProperty('stroke');
      edge.style.removeProperty('stroke-width');
    }
    const swaps = edgeMarkerSwap.get(edge);
    if (swaps) {
      for (const { attr, orig, hl } of swaps) {
        edge.setAttribute(attr, active ? hl : orig);
      }
    }
  }

  function setNodeHighlight(node: SVGGElement, active: boolean) {
    const shapes = nodeShapes.get(node);
    if (!shapes) return;
    for (const shape of shapes) {
      if (active) {
        shape.style.setProperty('stroke', highlightColor, 'important');
        shape.style.setProperty('stroke-width', '2.5px', 'important');
      } else {
        shape.style.removeProperty('stroke');
        shape.style.removeProperty('stroke-width');
      }
    }
  }

  // ── Selection state ──

  const selection = new Set<SVGElement>();
  let hovered: SVGElement | null = null;

  function select(target: SVGElement) {
    selection.add(target);
    if (nodeSet.has(target)) {
      connectedEdges(target as SVGGElement).forEach((e) => selection.add(e));
    }
  }

  function deselect(target: SVGElement) {
    selection.delete(target);
    if (nodeSet.has(target)) {
      connectedEdges(target as SVGGElement).forEach((e) => {
        if (!isEdgeOwnedBySelectedNode(e)) selection.delete(e);
      });
    }
  }

  function clearSelection() {
    selection.clear();
  }

  function syncVisuals() {
    let hoveredNodeEdges: Set<SVGPathElement> | null = null;
    if (hovered && nodeSet.has(hovered)) {
      hoveredNodeEdges = new Set(connectedEdges(hovered as SVGGElement));
    }

    for (const edge of edges) {
      const active = selection.has(edge) || hovered === edge || (hoveredNodeEdges?.has(edge) ?? false);
      setEdgeHighlight(edge, active);
    }

    for (const node of nodes) {
      const active = selection.has(node) || hovered === node;
      setNodeHighlight(node, active);
    }
  }

  // ── Target resolution via elementsFromPoint ──
  // Scans the full z-stack at the cursor to find nodes, edges, hit areas,
  // and labels. Prioritizes: node > edge label > direct edge > hit area.

  function resolveTarget(e: MouseEvent): SVGElement | null {
    const elements = document.elementsFromPoint(e.clientX, e.clientY);

    let foundNode: SVGGElement | null = null;
    let foundDirectEdge: SVGPathElement | null = null;
    let foundHitAreaEdge: SVGPathElement | null = null;
    let foundLabelEdge: SVGPathElement | null = null;

    for (const el of elements) {
      if (!svgEl.contains(el)) continue;

      if (!foundNode) {
        const node = el.closest('.node') as SVGGElement | null;
        if (node && nodeSet.has(node)) foundNode = node;
      }

      if (!foundDirectEdge) {
        const edge = el.closest('.flowchart-link') as SVGPathElement | null;
        if (edge && edgeSet.has(edge)) foundDirectEdge = edge;
      }

      if (!foundHitAreaEdge && el.classList.contains('edge-hitarea')) {
        const mapped = hitAreaToEdge.get(el as SVGPathElement);
        if (mapped) foundHitAreaEdge = mapped;
      }

      if (!foundLabelEdge) {
        const label = el.closest('.edgeLabel') as SVGGElement | null;
        if (label) {
          const inner = label.querySelector('.label[data-id]') as SVGGElement | null;
          if (inner) {
            const edgeEl = svgEl.getElementById(inner.dataset.id!) as SVGPathElement | null;
            if (edgeEl && edgeSet.has(edgeEl)) foundLabelEdge = edgeEl;
          }
        }
      }

      if (foundNode && foundDirectEdge) break;
    }

    const foundEdge = foundDirectEdge ?? foundHitAreaEdge;
    return foundNode ?? foundLabelEdge ?? foundEdge ?? null;
  }

  // ── Event handlers ──

  on(document, 'click', (e: MouseEvent) => {
    if (!container.contains(e.target as Node)) {
      // Click outside container: dismiss dialog only
      if (dialog) dismissDialog();
      return;
    }

    // Link navigation
    const anchor = (e.target as Element).closest('a[href]') as HTMLAnchorElement | null;
    if (anchor) {
      const href = anchor.getAttribute('href');
      if (href) {
        e.preventDefault();
        e.stopPropagation();
        if (href.startsWith('http://') || href.startsWith('https://')) {
          window.open(href, '_blank', 'noopener');
        } else {
          window.location.href = href;
        }
        return;
      }
    }

    // Selection
    const target = resolveTarget(e);
    const isMulti = e.ctrlKey || e.metaKey;

    if (target) {
      if (isMulti) {
        selection.has(target) ? deselect(target) : select(target);
      } else if (selection.has(target) && selection.size === 1) {
        clearSelection();
      } else {
        clearSelection();
        select(target);
      }
    } else if (!isMulti) {
      clearSelection();
      dismissDialog();
    }

    syncVisuals();
  });

  on(document, 'mouseover', (e: MouseEvent) => {
    if (!container.contains(e.target as Node)) return;
    const target = resolveTarget(e);
    if (target !== hovered) {
      hovered = target;
      syncVisuals();
    }
  });

  on(document, 'mouseout', (e: MouseEvent) => {
    if (!container.contains(e.target as Node)) return;
    const related = e.relatedTarget as Node | null;
    if (!related || !container.contains(related)) {
      hovered = null;
      syncVisuals();
    }
  });

  on(document, 'dblclick', (e: MouseEvent) => {
    if (!container.contains(e.target as Node)) return;
    const target = resolveTarget(e);
    if (!target) {
      dismissDialog();
      return;
    }

    e.stopPropagation();
    const html = nodeSet.has(target)
      ? buildNodeDialog(target as SVGGElement)
      : buildEdgeDialog(target as SVGPathElement);
    showDialog(html, e);
  });

  // ── Info dialog (vanilla DOM — avoids React re-renders that replace SVG) ──

  let dialog: HTMLDivElement | null = null;

  function dismissDialog() {
    if (dialog) {
      dialog.remove();
      dialog = null;
    }
  }

  function showDialog(html: string, e: MouseEvent) {
    dismissDialog();

    dialog = document.createElement('div');
    dialog.setAttribute(DATA_ATTR, 'dialog');
    dialog.innerHTML = html;

    // Use a dedicated panel (e.g. whiteboard sidebar) if available
    const sidePanel = document.querySelector<HTMLElement>('[data-diagram-dialog-target]');
    if (sidePanel) {
      dialog.className = 'diagram-info-dialog text-zinc-800 text-[13px]';
      sidePanel.appendChild(dialog);
      return;
    }

    // Otherwise position near cursor inside the container wrapper
    dialog.className =
      'diagram-info-dialog absolute z-10 bg-white border border-zinc-300 rounded-lg p-4 text-zinc-800 text-[13px] min-w-[200px] max-w-[360px] shadow-lg pointer-events-none';

    const wrapper = container.parentElement ?? container;
    wrapper.appendChild(dialog);

    const rect = wrapper.getBoundingClientRect();
    let x = e.clientX - rect.left + wrapper.scrollLeft + 12;
    let y = e.clientY - rect.top + wrapper.scrollTop + 12;

    const dRect = dialog.getBoundingClientRect();
    if (x + dRect.width > wrapper.scrollWidth - 12) x = x - dRect.width - 24;
    if (y + dRect.height > wrapper.scrollHeight - 12) y = y - dRect.height - 24;

    dialog.style.left = `${Math.max(8, x)}px`;
    dialog.style.top = `${Math.max(8, y)}px`;
  }

  function buildNodeDialog(nodeEl: SVGGElement): string {
    const key = nodeKeyCache.get(nodeEl);
    const label = getNodeLabel(nodeEl);
    const edgeList = connectedEdges(nodeEl);

    let items = '';
    for (const edge of edgeList) {
      const keys = edgeEndpoints.get(edge);
      if (!keys) continue;
      const [src, tgt] = keys;
      const isOutgoing = src === key;
      const otherKey = isOutgoing ? tgt : src;
      const otherNode = nodeByKey.get(otherKey);
      const otherLabel = otherNode ? getNodeLabel(otherNode) : otherKey;
      const edgeLbl = getEdgeLabel(svgEl, edge);
      const dir = isOutgoing ? '→' : '←';
      const lblHtml = edgeLbl ? `<span class="text-zinc-500 italic ml-1">(${edgeLbl})</span>` : '';
      items += `<li><span class="text-rose-500 font-semibold mr-1">${dir}</span> ${otherLabel} ${lblHtml}</li>`;
    }

    if (!items) items = '<li class="text-zinc-500">No connections</li>';
    return `<h3 class="text-sm font-semibold mb-2 pb-2 border-b border-zinc-200">${label}</h3><ul class="flex flex-col gap-1.5 list-none">${items}</ul>`;
  }

  function buildEdgeDialog(edge: SVGPathElement): string {
    const keys = edgeEndpoints.get(edge);
    if (!keys) return '<h3>Edge</h3><p>Unknown</p>';
    const [srcKey, tgtKey] = keys;
    const srcLabel = nodeByKey.has(srcKey) ? getNodeLabel(nodeByKey.get(srcKey)!) : srcKey;
    const tgtLabel = nodeByKey.has(tgtKey) ? getNodeLabel(nodeByKey.get(tgtKey)!) : tgtKey;
    const edgeLbl = getEdgeLabel(svgEl, edge);

    const title = edgeLbl ? `Edge: ${edgeLbl}` : 'Edge';
    return `<h3 class="text-sm font-semibold mb-2 pb-2 border-b border-zinc-200">${title}</h3>
      <ul class="flex flex-col gap-1.5 list-none">
        <li><span class="text-rose-500 font-semibold mr-1">From</span> ${srcLabel}</li>
        <li><span class="text-rose-500 font-semibold mr-1">To</span> ${tgtLabel}</li>
      </ul>`;
  }

  // ── Cleanup ──

  function cleanup() {
    abort.abort();
    dismissDialog();
    svgEl.querySelectorAll(`[${DATA_ATTR}]`).forEach((el) => el.remove());
    for (const edge of edges) {
      edge.style.removeProperty('stroke');
      edge.style.removeProperty('stroke-width');
      const swaps = edgeMarkerSwap.get(edge);
      if (swaps) {
        for (const { attr, orig } of swaps) edge.setAttribute(attr, orig);
      }
    }
    for (const node of nodes) {
      setNodeHighlight(node, false);
    }
  }

  return { cleanup };
}
