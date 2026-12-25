export interface DxfPoint {
  x: number;
  y: number;
}

export interface DxfLayer {
  name: string;
  colorIndex: number;
  visible: boolean;
}

export type DxfEntity =
  | { type: 'LINE'; layer: string; colorIndex?: number; x1: number; y1: number; x2: number; y2: number }
  | { type: 'POLYLINE'; layer: string; colorIndex?: number; points: DxfPoint[]; closed: boolean }
  | { type: 'CIRCLE'; layer: string; colorIndex?: number; cx: number; cy: number; r: number }
  | {
      type: 'ARC';
      layer: string;
      colorIndex?: number;
      cx: number;
      cy: number;
      r: number;
      startAngle: number; // degrees
      endAngle: number; // degrees
    }
  | {
      type: 'TEXT';
      layer: string;
      colorIndex?: number;
      x: number;
      y: number;
      height: number;
      text: string;
      rotation: number;
    }
  | {
      type: 'SOLID';
      layer: string;
      colorIndex?: number;
      points: DxfPoint[];
    };

export interface DxfDocument {
  layers: DxfLayer[];
  entities: DxfEntity[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  entityCountsByLayer: Record<string, number>;
  truncatedEntities?: number;
}

const MAX_REASONABLE_COORD = 1e9;
const MAX_ENTITIES_CAP = 120_000;

const ACI_DARK_THEME: Record<number, string> = {
  1: '#ef4444', // Red
  2: '#facc15', // Yellow
  3: '#22c55e', // Green
  4: '#06b6d4', // Cyan
  5: '#60a5fa', // Blue
  6: '#e879f9', // Magenta
  7: '#f1f5f9', // White/Light gray on dark CAD canvas
  8: '#94a3b8', // Gray
  9: '#cbd5e1', // Light gray
  30: '#fb923c', // Orange
  40: '#fde047', // Gold
  140: '#38bdf8', // Sky
  251: '#64748b',
  252: '#94a3b8',
  253: '#cbd5e1',
};

const ACI_LIGHT_THEME: Record<number, string> = {
  1: '#b91c1c', // Red
  2: '#a16207', // Dark yellow/ochre
  3: '#15803d', // Green
  4: '#0e7490', // Teal/Cyan
  5: '#1d4ed8', // Blue
  6: '#a21caf', // Magenta
  7: '#0f172a', // Ink dark slate on paper
  8: '#64748b', // Gray
  9: '#475569', // Slate
  30: '#c2410c', // Burnt orange
  40: '#854d0e', // Amber
  140: '#0369a1', // Deep sky
  251: '#64748b',
  252: '#475569',
  253: '#334155',
};

export function resolveAciColor(colorIndex: number | undefined, darkTheme: boolean): string {
  const idx = colorIndex !== undefined && colorIndex > 0 ? Math.abs(colorIndex) : 7;
  const map = darkTheme ? ACI_DARK_THEME : ACI_LIGHT_THEME;
  return map[idx] ?? (darkTheme ? '#e2e8f0' : '#0f172a');
}

function cleanMText(raw: string): string {
  return raw
    .replace(/\\P/g, '\n')
    .replace(/\\[^;]+;/g, '')
    .replace(/[{}]/g, '')
    .replace(/%%[cCdDpP]/g, (m) => {
      const k = m[2].toLowerCase();
      if (k === 'c') return 'Ø';
      if (k === 'd') return '°';
      if (k === 'p') return '±';
      return m;
    })
    .trim();
}

function isReasonableCoord(v: number): boolean {
  return Number.isFinite(v) && Math.abs(v) < MAX_REASONABLE_COORD;
}

function toNum(v: string, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Streaming zero-array-allocation DXF pair reader.
 * Uses indexOf('\n') instead of split('\n') so 20-40 MB CAD files parse
 * several times faster with minimal GC pressure.
 */
function createDxfScanner(content: string) {
  const len = content.length;
  let pos = 0;

  return {
    nextPair(out: { code: number; value: string }): boolean {
      while (pos < len) {
        // Line 1: group code
        let nl1 = content.indexOf('\n', pos);
        if (nl1 === -1) nl1 = len;
        let end1 = nl1;
        if (end1 > pos && content.charCodeAt(end1 - 1) === 13) end1--;
        const codeStr = content.slice(pos, end1).trim();
        pos = nl1 < len ? nl1 + 1 : len;

        if (pos >= len && !codeStr) return false;

        // Line 2: group value
        let nl2 = content.indexOf('\n', pos);
        if (nl2 === -1) nl2 = len;
        let end2 = nl2;
        if (end2 > pos && content.charCodeAt(end2 - 1) === 13) end2--;
        const valueStr = content.slice(pos, end2).trim();
        pos = nl2 < len ? nl2 + 1 : len;

        const code = Number(codeStr);
        if (!Number.isFinite(code)) continue;
        out.code = code;
        out.value = valueStr;
        return true;
      }
      return false;
    },
  };
}

function computeRobustBounds(
  xs: number[],
  ys: number[],
  rawMinX: number,
  rawMinY: number,
  rawMaxX: number,
  rawMaxY: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  if (!Number.isFinite(rawMinX)) {
    return { minX: 0, minY: 0, maxX: 100, maxY: 100 };
  }

  let minX = rawMinX;
  let minY = rawMinY;
  let maxX = rawMaxX;
  let maxY = rawMaxY;

  // For real-world large CAD exports, stray points at (0,0) or far outside the drawing
  // can make the full bbox 50x wider than the actual floor plan. Trim extreme 1% outliers
  // only when the raw span dramatically exceeds the core drawing span.
  if (xs.length >= 160) {
    xs.sort((a, b) => a - b);
    ys.sort((a, b) => a - b);
    const loIdx = Math.floor(xs.length * 0.015);
    const hiIdx = Math.min(xs.length - 1, Math.floor(xs.length * 0.985));
    const coreMinX = xs[loIdx];
    const coreMaxX = xs[hiIdx];
    const coreMinY = ys[loIdx];
    const coreMaxY = ys[hiIdx];
    const coreSpanX = Math.max(1e-3, coreMaxX - coreMinX);
    const coreSpanY = Math.max(1e-3, coreMaxY - coreMinY);
    const rawSpanX = rawMaxX - rawMinX;
    const rawSpanY = rawMaxY - rawMinY;
    if (rawSpanX > coreSpanX * 10 || rawSpanY > coreSpanY * 10) {
      minX = coreMinX;
      maxX = coreMaxX;
      minY = coreMinY;
      maxY = coreMaxY;
    }
  }

  const padX = Math.max(1, (maxX - minX) * 0.04);
  const padY = Math.max(1, (maxY - minY) * 0.04);
  return {
    minX: minX - padX,
    minY: minY - padY,
    maxX: maxX + padX,
    maxY: maxY + padY,
  };
}

export function parseDxfString(content: string): DxfDocument {
  const scanner = createDxfScanner(content);
  const layersMap = new Map<string, DxfLayer>();
  const entities: DxfEntity[] = [];
  const entityCountsByLayer: Record<string, number> = {};
  let truncatedEntities = 0;

  let rawMinX = Infinity;
  let rawMinY = Infinity;
  let rawMaxX = -Infinity;
  let rawMaxY = -Infinity;

  // Sample coordinates for outlier-resistant framing on huge drawings
  const sampleXs: number[] = [];
  const sampleYs: number[] = [];
  let sampleCounter = 0;

  const expand = (x: number, y: number) => {
    if (!isReasonableCoord(x) || !isReasonableCoord(y)) return;
    if (x < rawMinX) rawMinX = x;
    if (y < rawMinY) rawMinY = y;
    if (x > rawMaxX) rawMaxX = x;
    if (y > rawMaxY) rawMaxY = y;
    if (sampleXs.length < 4000 && (sampleCounter++ % 3 === 0)) {
      sampleXs.push(x);
      sampleYs.push(y);
    }
  };

  const pair = { code: 0, value: '' };
  let hasLookahead = scanner.nextPair(pair);

  let section = '';
  let inLayerTable = false;
  let activePolyline: { layer: string; colorIndex?: number; closed: boolean; points: DxfPoint[] } | null = null;

  const pushEntity = (entity: DxfEntity) => {
    if (entities.length >= MAX_ENTITIES_CAP) {
      truncatedEntities++;
      return;
    }
    entities.push(entity);
    entityCountsByLayer[entity.layer] = (entityCountsByLayer[entity.layer] ?? 0) + 1;
    if (!layersMap.has(entity.layer)) {
      layersMap.set(entity.layer, {
        name: entity.layer,
        colorIndex: entity.colorIndex ?? 7,
        visible: true,
      });
    }
  };

  while (hasLookahead) {
    const code = pair.code;
    const value = pair.value;

    if (code === 0) {
      const upper = value.toUpperCase();

      if (upper === 'SECTION') {
        hasLookahead = scanner.nextPair(pair);
        if (hasLookahead && pair.code === 2) {
          section = pair.value.toUpperCase();
          hasLookahead = scanner.nextPair(pair);
        }
        continue;
      }

      if (upper === 'ENDSEC') {
        section = '';
        inLayerTable = false;
        activePolyline = null;
        hasLookahead = scanner.nextPair(pair);
        continue;
      }

      if (section === 'TABLES') {
        if (upper === 'TABLE') {
          hasLookahead = scanner.nextPair(pair);
          if (hasLookahead && pair.code === 2) {
            inLayerTable = pair.value.toUpperCase() === 'LAYER';
            hasLookahead = scanner.nextPair(pair);
          }
          continue;
        }
        if (upper === 'ENDTAB') {
          inLayerTable = false;
          hasLookahead = scanner.nextPair(pair);
          continue;
        }
        if (inLayerTable && upper === 'LAYER') {
          let name = '0';
          let colorIndex = 7;
          hasLookahead = scanner.nextPair(pair);
          while (hasLookahead && pair.code !== 0) {
            if (pair.code === 2) name = pair.value || '0';
            else if (pair.code === 62) {
              const c = Number(pair.value);
              if (Number.isFinite(c)) colorIndex = Math.abs(c) || 7;
            }
            hasLookahead = scanner.nextPair(pair);
          }
          if (name) {
            layersMap.set(name, { name, colorIndex, visible: true });
          }
          continue;
        }
      }

      if (section === 'ENTITIES') {
        if (activePolyline && upper !== 'VERTEX' && upper !== 'SEQEND') {
          if (activePolyline.points.length >= 2) {
            pushEntity({
              type: 'POLYLINE',
              layer: activePolyline.layer,
              colorIndex: activePolyline.colorIndex,
              points: activePolyline.points,
              closed: activePolyline.closed,
            });
          }
          activePolyline = null;
        }

        if (upper === 'VERTEX' && activePolyline) {
          let vx = 0;
          let vy = 0;
          hasLookahead = scanner.nextPair(pair);
          while (hasLookahead && pair.code !== 0) {
            if (pair.code === 10) vx = toNum(pair.value);
            else if (pair.code === 20) vy = toNum(pair.value);
            hasLookahead = scanner.nextPair(pair);
          }
          if (isReasonableCoord(vx) && isReasonableCoord(vy)) {
            activePolyline.points.push({ x: vx, y: vy });
            expand(vx, vy);
          }
          continue;
        }

        if (upper === 'SEQEND') {
          if (activePolyline && activePolyline.points.length >= 2) {
            pushEntity({
              type: 'POLYLINE',
              layer: activePolyline.layer,
              colorIndex: activePolyline.colorIndex,
              points: activePolyline.points,
              closed: activePolyline.closed,
            });
          }
          activePolyline = null;
          hasLookahead = scanner.nextPair(pair);
          while (hasLookahead && pair.code !== 0) hasLookahead = scanner.nextPair(pair);
          continue;
        }

        // Fast per-entity streaming field extraction (no intermediate Pair[] array)
        let layer = '0';
        let colorIndex: number | undefined;
        let x1 = 0, y1 = 0, x2 = 0, y2 = 0;
        let x3 = 0, y3 = 0, x4 = 0, y4 = 0;
        let radius = 0;
        let startAngle = 0, endAngle = 90;
        let flag70 = 0;
        let textHeight = 1;
        let rotation = 0;
        let textBuf = '';
        let polyPts: DxfPoint[] | null = null;
        let curPolyX: number | null = null;
        const isPolyLike = upper === 'LWPOLYLINE' || upper === 'SPLINE';

        hasLookahead = scanner.nextPair(pair);
        while (hasLookahead && pair.code !== 0) {
          const fc = pair.code;
          const fv = pair.value;
          switch (fc) {
            case 8:
              layer = fv || '0';
              break;
            case 62: {
              const c = Math.abs(Number(fv));
              if (Number.isFinite(c) && c > 0) colorIndex = c;
              break;
            }
            case 10: {
              const n = toNum(fv);
              if (isPolyLike) {
                curPolyX = n;
              } else {
                x1 = n;
              }
              break;
            }
            case 20: {
              const n = toNum(fv);
              if (isPolyLike && curPolyX !== null) {
                if (!polyPts) polyPts = [];
                if (isReasonableCoord(curPolyX) && isReasonableCoord(n)) {
                  polyPts.push({ x: curPolyX, y: n });
                  expand(curPolyX, n);
                }
                curPolyX = null;
              } else {
                y1 = n;
              }
              break;
            }
            case 11: {
              const n = toNum(fv);
              if (upper === 'SPLINE') curPolyX = n;
              else x2 = n;
              break;
            }
            case 21: {
              const n = toNum(fv);
              if (upper === 'SPLINE' && curPolyX !== null) {
                if (!polyPts) polyPts = [];
                if (isReasonableCoord(curPolyX) && isReasonableCoord(n)) {
                  polyPts.push({ x: curPolyX, y: n });
                  expand(curPolyX, n);
                }
                curPolyX = null;
              } else {
                y2 = n;
              }
              break;
            }
            case 12:
              x3 = toNum(fv);
              break;
            case 22:
              y3 = toNum(fv);
              break;
            case 13:
              x4 = toNum(fv);
              break;
            case 23:
              y4 = toNum(fv);
              break;
            case 40:
              radius = Math.abs(toNum(fv));
              textHeight = Math.max(0.1, radius);
              break;
            case 50:
              startAngle = toNum(fv);
              rotation = startAngle;
              break;
            case 51:
              endAngle = toNum(fv);
              break;
            case 70:
              flag70 = Number(fv) || 0;
              break;
            case 1:
            case 3:
              textBuf += fv;
              break;
          }
          hasLookahead = scanner.nextPair(pair);
        }

        if (upper === 'LINE') {
          if (isReasonableCoord(x1) && isReasonableCoord(y1) && isReasonableCoord(x2) && isReasonableCoord(y2)) {
            expand(x1, y1);
            expand(x2, y2);
            pushEntity({ type: 'LINE', layer, colorIndex, x1, y1, x2, y2 });
          }
        } else if (isPolyLike) {
          if (polyPts && polyPts.length >= 2) {
            pushEntity({
              type: 'POLYLINE',
              layer,
              colorIndex,
              points: polyPts,
              closed: (flag70 & 1) === 1,
            });
          }
        } else if (upper === 'POLYLINE') {
          activePolyline = {
            layer,
            colorIndex,
            closed: (flag70 & 1) === 1,
            points: [],
          };
        } else if (upper === 'CIRCLE') {
          if (radius > 0 && isReasonableCoord(x1) && isReasonableCoord(y1)) {
            expand(x1 - radius, y1 - radius);
            expand(x1 + radius, y1 + radius);
            pushEntity({ type: 'CIRCLE', layer, colorIndex, cx: x1, cy: y1, r: radius });
          }
        } else if (upper === 'ARC') {
          if (radius > 0 && isReasonableCoord(x1) && isReasonableCoord(y1)) {
            expand(x1 - radius, y1 - radius);
            expand(x1 + radius, y1 + radius);
            pushEntity({
              type: 'ARC',
              layer,
              colorIndex,
              cx: x1,
              cy: y1,
              r: radius,
              startAngle,
              endAngle,
            });
          }
        } else if (upper === 'TEXT' || upper === 'MTEXT') {
          const text = cleanMText(textBuf);
          if (text && isReasonableCoord(x1) && isReasonableCoord(y1)) {
            expand(x1, y1);
            expand(x1 + Math.min(text.length, 40) * textHeight * 0.5, y1 + textHeight);
            pushEntity({
              type: 'TEXT',
              layer,
              colorIndex,
              x: x1,
              y: y1,
              height: textHeight,
              text,
              rotation,
            });
          }
        } else if (upper === 'SOLID' || upper === '3DFACE') {
          const p1 = { x: x1, y: y1 };
          const p2 = { x: x2, y: y2 };
          const p3 = { x: x3, y: y3 };
          const p4 = { x: x4, y: y4 };
          if (
            isReasonableCoord(p1.x) &&
            isReasonableCoord(p1.y) &&
            isReasonableCoord(p2.x) &&
            isReasonableCoord(p2.y) &&
            isReasonableCoord(p3.x) &&
            isReasonableCoord(p3.y)
          ) {
            expand(p1.x, p1.y);
            expand(p2.x, p2.y);
            expand(p3.x, p3.y);
            expand(p4.x, p4.y);
            pushEntity({ type: 'SOLID', layer, colorIndex, points: [p1, p2, p4, p3] });
          }
        }
        continue;
      }
    }

    hasLookahead = scanner.nextPair(pair);
  }

  return {
    layers: Array.from(layersMap.values()).filter((l) => (entityCountsByLayer[l.name] ?? 0) > 0),
    entities,
    bounds: computeRobustBounds(sampleXs, sampleYs, rawMinX, rawMinY, rawMaxX, rawMaxY),
    entityCountsByLayer,
    truncatedEntities: truncatedEntities > 0 ? truncatedEntities : undefined,
  };
}

export function summarizeDxfForAi(doc: DxfDocument): string {
  const layerNames = doc.layers.map((l) => `${l.name} (${doc.entityCountsByLayer[l.name] ?? 0})`);
  const texts = doc.entities
    .filter((e): e is Extract<DxfEntity, { type: 'TEXT' }> => e.type === 'TEXT')
    .slice(0, 80)
    .map((t) => `[${t.layer}] ${t.text}`);
  return [
    `Layers: ${layerNames.join(', ')}`,
    `Total Entities: ${doc.entities.length}`,
    texts.length > 0 ? `Annotations:\n${texts.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}
