import type { DrawingEntry } from '../types/reports';

function dxfPair(code: number, value: string | number): string {
  return `${code}\n${value}\n`;
}

function dxfLayer(name: string, colorIndex: number): string {
  return (
    dxfPair(0, 'LAYER') +
    dxfPair(2, name) +
    dxfPair(70, 0) +
    dxfPair(62, colorIndex) +
    dxfPair(6, 'CONTINUOUS')
  );
}

function dxfLine(layer: string, x1: number, y1: number, x2: number, y2: number): string {
  return (
    dxfPair(0, 'LINE') +
    dxfPair(8, layer) +
    dxfPair(10, x1) +
    dxfPair(20, y1) +
    dxfPair(11, x2) +
    dxfPair(21, y2)
  );
}

function dxfRect(layer: string, x: number, y: number, w: number, h: number): string {
  return (
    dxfPair(0, 'LWPOLYLINE') +
    dxfPair(8, layer) +
    dxfPair(90, 4) +
    dxfPair(70, 1) +
    dxfPair(10, x) +
    dxfPair(20, y) +
    dxfPair(10, x + w) +
    dxfPair(20, y) +
    dxfPair(10, x + w) +
    dxfPair(20, y + h) +
    dxfPair(10, x) +
    dxfPair(20, y + h)
  );
}

function dxfSolidRect(layer: string, x: number, y: number, w: number, h: number): string {
  return (
    dxfPair(0, 'SOLID') +
    dxfPair(8, layer) +
    dxfPair(10, x) +
    dxfPair(20, y) +
    dxfPair(11, x + w) +
    dxfPair(21, y) +
    dxfPair(12, x) +
    dxfPair(22, y + h) +
    dxfPair(13, x + w) +
    dxfPair(23, y + h)
  );
}

function dxfCircle(layer: string, cx: number, cy: number, r: number): string {
  return dxfPair(0, 'CIRCLE') + dxfPair(8, layer) + dxfPair(10, cx) + dxfPair(20, cy) + dxfPair(40, r);
}

function dxfArc(
  layer: string,
  cx: number,
  cy: number,
  r: number,
  startAngle: number,
  endAngle: number
): string {
  return (
    dxfPair(0, 'ARC') +
    dxfPair(8, layer) +
    dxfPair(10, cx) +
    dxfPair(20, cy) +
    dxfPair(40, r) +
    dxfPair(50, startAngle) +
    dxfPair(51, endAngle)
  );
}

function dxfText(layer: string, x: number, y: number, height: number, text: string): string {
  return (
    dxfPair(0, 'TEXT') +
    dxfPair(8, layer) +
    dxfPair(10, x) +
    dxfPair(20, y) +
    dxfPair(40, height) +
    dxfPair(1, text)
  );
}

function buildDxfDoc(layers: Array<[string, number]>, entities: string[]): string {
  return (
    dxfPair(0, 'SECTION') +
    dxfPair(2, 'HEADER') +
    dxfPair(0, 'ENDSEC') +
    dxfPair(0, 'SECTION') +
    dxfPair(2, 'TABLES') +
    dxfPair(0, 'TABLE') +
    dxfPair(2, 'LAYER') +
    dxfPair(70, layers.length) +
    layers.map(([n, c]) => dxfLayer(n, c)).join('') +
    dxfPair(0, 'ENDTAB') +
    dxfPair(0, 'ENDSEC') +
    dxfPair(0, 'SECTION') +
    dxfPair(2, 'ENTITIES') +
    entities.join('') +
    dxfPair(0, 'ENDSEC') +
    dxfPair(0, 'EOF')
  );
}

function buildTitleBlock(
  dwgNo: string,
  title: string,
  building: string,
  discipline: string,
  scale: string,
  rev: string,
  width: number
): string[] {
  const c1 = Math.round(width * 0.5);
  const c2 = Math.round(width * 0.67);
  const c3 = Math.round(width * 0.84);
  return [
    dxfRect('TITLE-BLOCK', 0, 0, width, 740),
    dxfRect('TITLE-BLOCK', 10, 10, width - 20, 720),
    dxfRect('TITLE-BLOCK', 10, 10, width - 20, 78),
    dxfLine('TITLE-BLOCK', c1, 10, c1, 88),
    dxfLine('TITLE-BLOCK', c2, 10, c2, 88),
    dxfLine('TITLE-BLOCK', c3, 10, c3, 88),
    dxfText('TITLE-BLOCK', 24, 58, 11, `SITELEDGER · ${discipline.toUpperCase()}`),
    dxfText('TITLE-BLOCK', 24, 30, 12.5, title),
    dxfText('TITLE-BLOCK', c1 + 14, 58, 10, 'BLDG / CORR'),
    dxfText('TITLE-BLOCK', c1 + 14, 28, 18, building),
    dxfText('TITLE-BLOCK', c2 + 14, 58, 10, 'SHEET NO.'),
    dxfText('TITLE-BLOCK', c2 + 14, 30, 13, dwgNo),
    dxfText('TITLE-BLOCK', c3 + 14, 58, 10, 'REV / SCALE'),
    dxfText('TITLE-BLOCK', c3 + 14, 30, 12, `${rev} · ${scale}`),
  ];
}

// 1. Building A11 — Structural Slab, Column & Beam Framing Plan
function createA11StructuralDxf(): string {
  const cols = [140, 360, 580, 800];
  const rows = [180, 390, 600];
  const ents: string[] = [
    ...buildTitleBlock(
      'S-A11-101',
      'LEVEL 4 COLUMN, BEAM & SLAB FRAMING PLAN',
      'A11',
      'Structural',
      '1:100',
      'R2',
      1000
    ),
    // Perimeter slab outline
    dxfRect('S-SLAB', 110, 150, 720, 480),
  ];

  // Grid lines & bubbles
  const colLabels = ['A', 'B', 'C', 'D'];
  cols.forEach((x, idx) => {
    ents.push(dxfLine('GRID', x, 110, x, 675));
    ents.push(dxfCircle('GRID', x, 690, 15));
    ents.push(dxfText('GRID', x - 5, 684, 13, colLabels[idx]));
  });
  const rowLabels = ['1', '2', '3'];
  rows.forEach((y, idx) => {
    ents.push(dxfLine('GRID', 65, y, 870, y));
    ents.push(dxfCircle('GRID', 50, y, 15));
    ents.push(dxfText('GRID', 45, y - 6, 13, rowLabels[idx]));
  });

  // Beams between columns
  for (const y of rows) {
    ents.push(dxfRect('S-BEAMS', 140, y - 8, 660, 16));
    ents.push(dxfText('S-TEXT', 210, y + 14, 10, 'B401 (300x600) T20-4+3'));
    ents.push(dxfText('S-TEXT', 430, y + 14, 10, 'B402 (300x600) T20-4+3'));
    ents.push(dxfText('S-TEXT', 650, y + 14, 10, 'B403 (300x600) T16-4+2'));
  }
  for (const x of cols) {
    ents.push(dxfRect('S-BEAMS', x - 8, 180, 16, 420));
  }

  // Columns at grid intersections
  cols.forEach((x, ci) => {
    rows.forEach((y, ri) => {
      ents.push(dxfSolidRect('S-COLS', x - 16, y - 16, 32, 32));
      ents.push(dxfText('S-TEXT', x + 20, y - 24, 10, `C${ri + 1}${ci + 1} 600x600`));
    });
  });

  // Slab opening / MEP shaft cross-hatch
  ents.push(dxfRect('S-OPENING', 430, 240, 90, 90));
  ents.push(dxfLine('S-OPENING', 430, 240, 520, 330));
  ents.push(dxfLine('S-OPENING', 520, 240, 430, 330));
  ents.push(dxfText('S-TEXT', 438, 224, 10, 'STAIR / SHAFT OPN'));

  // Slab notes & rebar callout
  ents.push(dxfText('S-REBAR', 180, 480, 12, 'S1: 200 THK RC SLAB · M35'));
  ents.push(dxfText('S-REBAR', 180, 460, 11, 'BOT: T12 @ 150 c/c BOTH WAYS'));
  ents.push(dxfText('S-REBAR', 620, 480, 12, 'S2: 200 THK RC SLAB · M35'));
  ents.push(dxfText('S-REBAR', 620, 460, 11, 'TOP: T12 @ 175 c/c EXTRA'));
  ents.push(dxfText('S-TEXT', 220, 124, 11, 'ALL DIMENSIONS IN MM · POUR QTY REF: 120 m3'));

  return buildDxfDoc(
    [
      ['TITLE-BLOCK', 7],
      ['GRID', 8],
      ['S-SLAB', 4],
      ['S-BEAMS', 2],
      ['S-COLS', 1],
      ['S-REBAR', 3],
      ['S-OPENING', 6],
      ['S-TEXT', 7],
    ],
    ents
  );
}

// 2. Building A02 — Structural Core Shear Wall & Rebar Schedule
function createA02StructuralDxf(): string {
  const ents: string[] = [
    ...buildTitleBlock(
      'S-A02-204',
      'CORE SHEAR WALL & COLUMN REBAR LAYOUT',
      'A02',
      'Structural',
      '1:50',
      'R1',
      1000
    ),
    dxfLine('GRID', 180, 120, 180, 680),
    dxfLine('GRID', 500, 120, 500, 680),
    dxfLine('GRID', 820, 120, 820, 680),
    dxfLine('GRID', 100, 260, 900, 260),
    dxfLine('GRID', 100, 540, 900, 540),
    dxfCircle('GRID', 180, 695, 14),
    dxfText('GRID', 175, 689, 12, '1'),
    dxfCircle('GRID', 500, 695, 14),
    dxfText('GRID', 495, 689, 12, '2'),
    dxfCircle('GRID', 820, 695, 14),
    dxfText('GRID', 815, 689, 12, '3'),
    // Shear wall U-core
    dxfRect('S-WALLS', 260, 260, 480, 28),
    dxfRect('S-WALLS', 260, 260, 28, 280),
    dxfRect('S-WALLS', 712, 260, 28, 280),
    dxfRect('S-WALLS', 260, 512, 170, 28),
    dxfRect('S-WALLS', 570, 512, 170, 28),
    // Core boundary columns
    dxfSolidRect('S-COLS', 162, 242, 36, 36),
    dxfSolidRect('S-COLS', 802, 242, 36, 36),
    dxfSolidRect('S-COLS', 162, 522, 36, 36),
    dxfSolidRect('S-COLS', 802, 522, 36, 36),
    // Rebar rings / callouts inside core
    dxfRect('S-REBAR', 268, 268, 464, 12),
    dxfRect('S-REBAR', 268, 268, 12, 264),
    dxfRect('S-REBAR', 720, 268, 12, 264),
    dxfText('S-TEXT', 360, 415, 16, 'LIFT & STAIR CORE A02'),
    dxfText('S-REBAR', 320, 385, 11, 'VERT: T25 @ 125 c/c BOTH FACES'),
    dxfText('S-REBAR', 320, 362, 11, 'HORIZ: T12 @ 150 c/c LINKS T10'),
    dxfText('S-TEXT', 120, 190, 11, 'C4-C7 CRITICAL PATH · STEEL QTY: 12.0 TONS'),
    dxfText('S-TEXT', 120, 165, 11, 'LAP LENGTH: 50d · COVER: 40 MM · GRADE Fe550D'),
    // Dimension arrow line
    dxfLine('DIM', 260, 225, 740, 225),
    dxfLine('DIM', 260, 215, 260, 235),
    dxfLine('DIM', 740, 215, 740, 235),
    dxfText('DIM', 475, 206, 12, '9600 MM'),
  ];

  return buildDxfDoc(
    [
      ['TITLE-BLOCK', 7],
      ['GRID', 8],
      ['S-WALLS', 5],
      ['S-COLS', 1],
      ['S-REBAR', 3],
      ['DIM', 2],
      ['S-TEXT', 7],
    ],
    ents
  );
}

// 3. Corridor C02 — Architectural Grano Flooring & Partition Plan
function createC02ArchitecturalDxf(): string {
  const ents: string[] = [
    ...buildTitleBlock(
      'A-C02-102',
      'CORRIDOR C02 GRANO FLOORING & PARTITION PLAN',
      'C02',
      'Architectural',
      '1:100',
      'R3',
      1000
    ),
    // Outer corridor walls
    dxfRect('A-WALLS', 80, 260, 840, 260),
    dxfRect('A-WALLS', 92, 272, 816, 236),
    // Grano expansion joints / bays 1-6
  ];

  const bayCount = 6;
  const bayWidth = 816 / bayCount;
  for (let b = 0; b < bayCount; b++) {
    const x = 92 + b * bayWidth;
    if (b > 0) {
      ents.push(dxfLine('A-GRANO', x, 272, x, 508));
    }
    ents.push(dxfLine('A-GRANO', x + 12, 284, x + bayWidth - 12, 496));
    ents.push(dxfText('A-TEXT', x + 36, 392, 12, `BAY ${b + 1}`));
    ents.push(dxfText('A-GRANO', x + 22, 370, 10, '50mm GRANO'));
    // Dimension tick
    ents.push(dxfText('DIM', x + 42, 232, 10, '4000'));
  }

  // Door openings along top corridor wall
  ents.push(dxfArc('A-DOORS', 200, 520, 42, 0, 90));
  ents.push(dxfLine('A-DOORS', 200, 520, 200, 562));
  ents.push(dxfArc('A-DOORS', 520, 520, 42, 0, 90));
  ents.push(dxfLine('A-DOORS', 520, 520, 520, 562));
  ents.push(dxfArc('A-DOORS', 790, 520, 42, 0, 90));
  ents.push(dxfLine('A-DOORS', 790, 520, 790, 562));

  ents.push(dxfText('A-TEXT', 92, 600, 14, 'FINISH SCHEDULE: GF-02 GRANOLITHIC HARDENER FLOORING (M25 + NON-METALLIC TOPPING)'));
  ents.push(dxfText('A-TEXT', 92, 578, 11, 'TOTAL AREA: 200 SQ M · CONTROL JOINTS SAWCUT @ 4000x4000 MM · CURE 7 DAYS'));
  ents.push(dxfText('A-TEXT', 92, 185, 11, 'PRW REF: DECCAN GRANO & FLOORINGS · SKIRTING: 100mm COVED GRANO'));

  return buildDxfDoc(
    [
      ['TITLE-BLOCK', 7],
      ['A-WALLS', 5],
      ['A-GRANO', 3],
      ['A-DOORS', 4],
      ['DIM', 2],
      ['A-TEXT', 7],
    ],
    ents
  );
}

// 4. Building A04 — Architectural Level 3 Lobby, Finishes & Door Layout
function createA04ArchitecturalDxf(): string {
  const ents: string[] = [
    ...buildTitleBlock(
      'A-A04-105',
      'LEVEL 3 LOBBY, GRANO FINISHES & DOOR SCHEDULE',
      'A04',
      'Architectural',
      '1:100',
      'R1',
      1000
    ),
    // Perimeter masonry walls
    dxfRect('A-WALLS', 110, 150, 780, 510),
    dxfRect('A-WALLS', 124, 164, 752, 482),
    // Internal partitions
    dxfLine('A-WALLS', 410, 164, 410, 440),
    dxfLine('A-WALLS', 410, 440, 876, 440),
    dxfLine('A-WALLS', 640, 164, 640, 440),
    // Door swings
    dxfArc('A-DOORS', 410, 340, 48, 0, 90),
    dxfLine('A-DOORS', 410, 340, 458, 340),
    dxfArc('A-DOORS', 640, 290, 48, 90, 180),
    dxfLine('A-DOORS', 640, 290, 592, 290),
    dxfArc('A-DOORS', 490, 646, 56, 180, 270),
    dxfLine('A-DOORS', 490, 646, 490, 590),
    // Grano finish zone hatch
    dxfRect('A-GRANO', 140, 180, 254, 450),
    dxfLine('A-GRANO', 140, 330, 394, 330),
    dxfLine('A-GRANO', 140, 480, 394, 480),
    // Labels
    dxfText('A-TEXT', 175, 550, 13, 'SERVICE CORRIDOR'),
    dxfText('A-GRANO', 175, 526, 11, 'FINISH: GRANO 50mm'),
    dxfText('A-TEXT', 485, 540, 15, 'MAIN LOBBY A04'),
    dxfText('A-TEXT', 485, 514, 11, 'CEILING: +3200 AFFL'),
    dxfText('A-TEXT', 468, 300, 13, 'OFFICE 301'),
    dxfText('A-TEXT', 698, 300, 13, 'ELECTRICAL RM'),
    dxfText('A-TEXT', 468, 274, 10, 'D-01: 1000x2100 FD60'),
    dxfText('A-TEXT', 698, 274, 10, 'D-02: 1200x2100 LVR'),
    dxfText('DIM', 110, 125, 11, 'OVERALL 15600 x 10200 MM · A04 LEVEL 3 ARCHITECTURAL PLAN'),
  ];

  return buildDxfDoc(
    [
      ['TITLE-BLOCK', 7],
      ['A-WALLS', 5],
      ['A-DOORS', 4],
      ['A-GRANO', 3],
      ['DIM', 2],
      ['A-TEXT', 7],
    ],
    ents
  );
}

const SAMPLE_DXF_MAP: Record<string, () => string> = {
  sample_dwg_a11_s1: createA11StructuralDxf,
  sample_dwg_a02_s2: createA02StructuralDxf,
  sample_dwg_c02_a1: createC02ArchitecturalDxf,
  sample_dwg_a04_a2: createA04ArchitecturalDxf,
};

export function getSampleDxfText(id: string): string | null {
  const fn = SAMPLE_DXF_MAP[id];
  return fn ? fn() : null;
}

export const SEED_DRAWINGS: DrawingEntry[] = [
  {
    id: 'sample_dwg_a11_s1',
    ownerId: 'demo',
    drawingNumber: 'S-A11-101',
    title: 'Level 4 Column, Beam & Slab Framing Plan',
    discipline: 'Structural',
    building: 'A11',
    revision: 'R2',
    sheetScale: '1:100',
    format: 'dxf',
    fileName: 'S-A11-101_L4_Framing_Plan.dxf',
    mimeType: 'application/dxf',
    sizeBytes: createA11StructuralDxf().length,
    extractedNotes:
      'M35 slab 200mm thk; B401-B403 beams 300x600; 12 columns 600x600 on grids A-D / 1-3. Pour ref: 120 m3.',
    isSample: true,
    uploadedAt: '2026-12-18T07:30:00Z',
  },
  {
    id: 'sample_dwg_a02_s2',
    ownerId: 'demo',
    drawingNumber: 'S-A02-204',
    title: 'Core Shear Wall & Column Rebar Layout',
    discipline: 'Structural',
    building: 'A02',
    revision: 'R1',
    sheetScale: '1:50',
    format: 'dxf',
    fileName: 'S-A02-204_ShearWall_Rebar.dxf',
    mimeType: 'application/dxf',
    sizeBytes: createA02StructuralDxf().length,
    extractedNotes:
      'Lift & stair core Fe550D rebar layout. Vert T25 @ 125 c/c both faces, cover 40mm. Steel ref: 12.0 tons.',
    isSample: true,
    uploadedAt: '2026-12-18T07:45:00Z',
  },
  {
    id: 'sample_dwg_c02_a1',
    ownerId: 'demo',
    drawingNumber: 'A-C02-102',
    title: 'Corridor C02 Grano Flooring & Partition Plan',
    discipline: 'Architectural',
    building: 'C02',
    revision: 'R3',
    sheetScale: '1:100',
    format: 'dxf',
    fileName: 'A-C02-102_Grano_Flooring.dxf',
    mimeType: 'application/dxf',
    sizeBytes: createC02ArchitecturalDxf().length,
    extractedNotes:
      '50mm granolithic hardener flooring across bays 1-6 (200 sq m). Sawcut joints @ 4000mm. 100mm coved skirting.',
    isSample: true,
    uploadedAt: '2026-12-18T08:00:00Z',
  },
  {
    id: 'sample_dwg_a04_a2',
    ownerId: 'demo',
    drawingNumber: 'A-A04-105',
    title: 'Level 3 Lobby, Grano Finishes & Door Schedule',
    discipline: 'Architectural',
    building: 'A04',
    revision: 'R1',
    sheetScale: '1:100',
    format: 'dxf',
    fileName: 'A-A04-105_Lobby_Finishes.dxf',
    mimeType: 'application/dxf',
    sizeBytes: createA04ArchitecturalDxf().length,
    extractedNotes:
      'A04 Level 3 finishes: service corridor 50mm grano, lobby ceiling +3200 AFFL, fire doors D-01 & D-02 schedule.',
    isSample: true,
    uploadedAt: '2026-12-18T08:15:00Z',
  },
];
