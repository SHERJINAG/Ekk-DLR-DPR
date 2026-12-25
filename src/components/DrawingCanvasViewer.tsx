import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  RotateCw,
  Scan,
  Sun,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { DrawingEntry } from '../types/reports';
import { parseDxfString, resolveAciColor, type DxfDocument, type DxfEntity } from '../utils/dxfParser';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface DrawingCanvasViewerProps {
  drawing: DrawingEntry;
  fileBlob: Blob | null;
  dxfTextOverride?: string | null;
}

interface StrokeBatch {
  layer: string;
  colorIndex: number;
  isGrid: boolean;
  path: Path2D;
}

interface FillBatch {
  layer: string;
  colorIndex: number;
  path: Path2D;
}

interface CompiledDxfScene {
  doc: DxfDocument;
  layerColorMap: Map<string, number>;
  strokeBatches: StrokeBatch[];
  fillBatches: FillBatch[];
  textEntities: Extract<DxfEntity, { type: 'TEXT' }>[];
  midX: number;
  midY: number;
  worldW: number;
  worldH: number;
}

// Small bounded in-memory caches so reopening large drawings feels instant
const MAX_CACHED_DXF = 6;
const MAX_CACHED_PDF_PAGES = 10;
const compiledDxfCache = new Map<string, CompiledDxfScene>();
const pdfBitmapCache = new Map<string, { canvas: HTMLCanvasElement; widthPx: number }>();

function cacheSet<K, V>(map: Map<K, V>, key: K, val: V, maxSize: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  if (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}

/**
 * Compile DXF entities into grouped world-space Path2D batches so pan/zoom
 * issues ~10-20 draw calls per frame instead of tens of thousands.
 */
function compileDxfScene(doc: DxfDocument): CompiledDxfScene {
  const { minX, minY, maxX, maxY } = doc.bounds;
  const worldW = Math.max(1, maxX - minX);
  const worldH = Math.max(1, maxY - minY);
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const layerColorMap = new Map(doc.layers.map((l) => [l.name, l.colorIndex]));
  const strokeMap = new Map<string, StrokeBatch>();
  const fillMap = new Map<string, FillBatch>();
  const textEntities: Extract<DxfEntity, { type: 'TEXT' }>[] = [];

  const getStrokeBatch = (layer: string, colorIndex: number): StrokeBatch => {
    const key = `${layer}\0${colorIndex}`;
    let batch = strokeMap.get(key);
    if (!batch) {
      batch = {
        layer,
        colorIndex,
        isGrid: layer.toUpperCase().includes('GRID'),
        path: new Path2D(),
      };
      strokeMap.set(key, batch);
    }
    return batch;
  };

  const getFillBatch = (layer: string, colorIndex: number): FillBatch => {
    const key = `${layer}\0${colorIndex}`;
    let batch = fillMap.get(key);
    if (!batch) {
      batch = { layer, colorIndex, path: new Path2D() };
      fillMap.set(key, batch);
    }
    return batch;
  };

  for (const e of doc.entities) {
    const colorIdx = e.colorIndex ?? layerColorMap.get(e.layer) ?? 7;

    if (e.type === 'LINE') {
      const p = getStrokeBatch(e.layer, colorIdx).path;
      p.moveTo(e.x1 - midX, -(e.y1 - midY));
      p.lineTo(e.x2 - midX, -(e.y2 - midY));
    } else if (e.type === 'POLYLINE') {
      if (e.points.length < 2) continue;
      const p = getStrokeBatch(e.layer, colorIdx).path;
      p.moveTo(e.points[0].x - midX, -(e.points[0].y - midY));
      for (let k = 1; k < e.points.length; k++) {
        p.lineTo(e.points[k].x - midX, -(e.points[k].y - midY));
      }
      if (e.closed) p.closePath();
    } else if (e.type === 'CIRCLE') {
      const p = getStrokeBatch(e.layer, colorIdx).path;
      const cx = e.cx - midX;
      const cy = -(e.cy - midY);
      p.moveTo(cx + e.r, cy);
      p.arc(cx, cy, e.r, 0, Math.PI * 2);
    } else if (e.type === 'ARC') {
      const p = getStrokeBatch(e.layer, colorIdx).path;
      const cx = e.cx - midX;
      const cy = -(e.cy - midY);
      const start = (-e.endAngle * Math.PI) / 180;
      const end = (-e.startAngle * Math.PI) / 180;
      p.moveTo(cx + e.r * Math.cos(start), cy + e.r * Math.sin(start));
      p.arc(cx, cy, e.r, start, end);
    } else if (e.type === 'SOLID') {
      if (e.points.length < 3) continue;
      const p = getFillBatch(e.layer, colorIdx).path;
      p.moveTo(e.points[0].x - midX, -(e.points[0].y - midY));
      for (let k = 1; k < e.points.length; k++) {
        p.lineTo(e.points[k].x - midX, -(e.points[k].y - midY));
      }
      p.closePath();
    } else if (e.type === 'TEXT') {
      textEntities.push(e);
    }
  }

  return {
    doc,
    layerColorMap,
    strokeBatches: Array.from(strokeMap.values()),
    fillBatches: Array.from(fillMap.values()),
    textEntities,
    midX,
    midY,
    worldW,
    worldH,
  };
}

function parseDxfInWorker(text: string): Promise<DxfDocument> {
  if (typeof Worker === 'undefined' || text.length < 150_000) {
    return Promise.resolve(parseDxfString(text));
  }
  return new Promise((resolve) => {
    let worker: Worker | null = null;
    try {
      worker = new Worker(new URL('../workers/dxfWorker.ts', import.meta.url), { type: 'module' });
      const id = Date.now();
      worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; doc?: DxfDocument; error?: string }>) => {
        if (e.data.id !== id) return;
        worker?.terminate();
        if (e.data.ok && e.data.doc) {
          resolve(e.data.doc);
        } else {
          resolve(parseDxfString(text));
        }
      };
      worker.onerror = () => {
        worker?.terminate();
        resolve(parseDxfString(text));
      };
      worker.postMessage({ id, text });
    } catch {
      worker?.terminate();
      resolve(parseDxfString(text));
    }
  });
}

function getSafePdfScale(baseWidth: number, baseHeight: number, targetWidth: number): number {
  const maxPixels = 16_000_000; // cap canvas allocation (~64 MB RGBA) so huge A0 sheets never crash GPU
  const rawScale = targetWidth / Math.max(1, baseWidth);
  const clamped = Math.min(3.5, Math.max(0.5, rawScale));
  const area = baseWidth * clamped * (baseHeight * clamped);
  if (area > maxPixels) {
    return Math.max(0.5, Math.sqrt(maxPixels / Math.max(1, baseWidth * baseHeight)));
  }
  return clamped;
}

export function DrawingCanvasViewer({
  drawing,
  fileBlob,
  dxfTextOverride,
}: DrawingCanvasViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);
  const pdfRenderTaskRef = useRef<{ cancel: () => void } | null>(null);
  const sceneRef = useRef<CompiledDxfScene | null>(null);
  const renderedBitmapRef = useRef<HTMLCanvasElement | HTMLImageElement | ImageBitmap | null>(null);
  const rafRef = useRef<number | null>(null);

  // Ref-backed camera transform so dragging updates at 60 FPS without React re-renders
  const cameraRef = useRef<{ zoom: number; panX: number; panY: number; rotation: number }>({
    zoom: 1,
    panX: 0,
    panY: 0,
    rotation: 0,
  });

  const [dxfDoc, setDxfDoc] = useState<DxfDocument | null>(null);
  const [hiddenLayers, setHiddenLayers] = useState<Set<string>>(new Set());
  const [showLayersPanel, setShowLayersPanel] = useState<boolean>(false);

  const [pageNumber, setPageNumber] = useState<number>(1);
  const [numPages, setNumPages] = useState<number>(1);
  const [loadingLabel, setLoadingLabel] = useState<string>('');
  const [isRefiningPdf, setIsRefiningPdf] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string>('');

  const [darkBlueprint, setDarkBlueprint] = useState<boolean>(drawing.format === 'dxf');
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [zoomPctDisplay, setZoomPctDisplay] = useState<number>(100);

  const hiddenLayersRef = useRef<Set<string>>(hiddenLayers);
  hiddenLayersRef.current = hiddenLayers;
  const darkBlueprintRef = useRef<boolean>(darkBlueprint);
  darkBlueprintRef.current = darkBlueprint;
  const formatRef = useRef(drawing.format);
  formatRef.current = drawing.format;

  const draggingRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    panX: number;
    panY: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    panX: 0,
    panY: 0,
  });

  const paintNow = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width === 0 || height === 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const isDark = darkBlueprintRef.current && formatRef.current === 'dxf';
    const { zoom, panX, panY, rotation } = cameraRef.current;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Solid background fill
    ctx.fillStyle = isDark ? '#0b1220' : formatRef.current === 'dxf' ? '#ffffff' : '#f1f5f9';
    ctx.fillRect(0, 0, width, height);

    // Subtle engineering grid in CAD mode
    if (formatRef.current === 'dxf') {
      const gridStep = 40;
      ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.08)' : 'rgba(15, 23, 42, 0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = ((panX % gridStep) + gridStep) % gridStep; gx < width; gx += gridStep) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, height);
      }
      for (let gy = ((panY % gridStep) + gridStep) % gridStep; gy < height; gy += gridStep) {
        ctx.moveTo(0, gy);
        ctx.lineTo(width, gy);
      }
      ctx.stroke();
    }

    ctx.translate(width / 2 + panX, height / 2 + panY);
    if (rotation) ctx.rotate((rotation * Math.PI) / 180);

    const scene = sceneRef.current;
    if (formatRef.current === 'dxf' && scene) {
      const fitScale = Math.min((width * 0.92) / scene.worldW, (height * 0.92) / scene.worldH);
      const effectiveScale = fitScale * zoom;
      const hidden = hiddenLayersRef.current;
      const layerColorMap = scene.layerColorMap;

      // Batched world-space vector draw (~10-20 draw calls total even for 100k vectors)
      ctx.save();
      ctx.scale(effectiveScale, effectiveScale);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const baseLineW = Math.max(0.7, Math.min(1.6, dpr > 1 ? 1.15 : 1.25)) / effectiveScale;
      const gridLineW = 0.85 / effectiveScale;
      const dashLen = 6 / effectiveScale;
      const gapLen = 4 / effectiveScale;

      for (const batch of scene.fillBatches) {
        if (hidden.has(batch.layer)) continue;
        ctx.fillStyle = resolveAciColor(batch.colorIndex, isDark);
        ctx.fill(batch.path);
      }

      for (const batch of scene.strokeBatches) {
        if (hidden.has(batch.layer)) continue;
        ctx.strokeStyle = resolveAciColor(batch.colorIndex, isDark);
        ctx.lineWidth = batch.isGrid ? gridLineW : baseLineW;
        if (batch.isGrid) {
          ctx.setLineDash([dashLen, gapLen]);
        } else {
          ctx.setLineDash([]);
        }
        ctx.stroke(batch.path);
      }
      ctx.setLineDash([]);
      ctx.restore();

      // Screen-space text labels with Level-of-Detail culling
      const isDragging = draggingRef.current.active;
      const textCap = isDragging ? 450 : 2500;
      const halfW = width * 0.65;
      const halfH = height * 0.65;
      let drawnTexts = 0;

      const isDenseText = scene.textEntities.length > 300;
      const minTextPx = isDenseText ? 5 : 2.5;
      ctx.textBaseline = 'bottom';
      for (const t of scene.textEntities) {
        if (drawnTexts >= textCap) break;
        if (hidden.has(t.layer)) continue;
        const pxSize = t.height * effectiveScale;
        if (pxSize < minTextPx) continue;

        const sx = (t.x - scene.midX) * effectiveScale;
        const sy = -(t.y - scene.midY) * effectiveScale;
        if (!rotation && (sx + panX < -halfW || sx + panX > halfW || sy + panY < -halfH || sy + panY > halfH)) {
          continue;
        }

        const clampedPx = Math.min(40, pxSize);
        const colorIdx = t.colorIndex ?? layerColorMap.get(t.layer) ?? 7;
        ctx.fillStyle = resolveAciColor(colorIdx, isDark);
        ctx.font = `500 ${clampedPx}px "JetBrains Mono", monospace`;

        if (t.rotation) {
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate((-t.rotation * Math.PI) / 180);
          const lines = t.text.split('\n');
          for (let li = 0; li < lines.length; li++) {
            ctx.fillText(lines[li], 0, li * (clampedPx * 1.15));
          }
          ctx.restore();
        } else {
          const lines = t.text.split('\n');
          for (let li = 0; li < lines.length; li++) {
            ctx.fillText(lines[li], sx, sy + li * (clampedPx * 1.15));
          }
        }
        drawnTexts++;
      }
    } else if ((formatRef.current === 'pdf' || formatRef.current === 'image') && renderedBitmapRef.current) {
      const bmp = renderedBitmapRef.current;
      const bw = bmp instanceof HTMLImageElement ? bmp.naturalWidth : bmp.width;
      const bh = bmp instanceof HTMLImageElement ? bmp.naturalHeight : bmp.height;
      if (bw > 0 && bh > 0) {
        const fitScale = Math.min((width * 0.94) / bw, (height * 0.94) / bh);
        const drawW = bw * fitScale * zoom;
        const drawH = bh * fitScale * zoom;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = draggingRef.current.active ? 'medium' : 'high';
        ctx.drawImage(bmp, -drawW / 2, -drawH / 2, drawW, drawH);
      }
    }

    ctx.restore();
  }, []);

  const scheduleRender = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      paintNow();
    });
  }, [paintNow]);

  // Cleanup pending RAF on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
      pdfRenderTaskRef.current?.cancel();
    };
  }, []);

  // Reset camera & theme when switching drawing
  useEffect(() => {
    cameraRef.current = { zoom: 1, panX: 0, panY: 0, rotation: 0 };
    setZoomPctDisplay(100);
    setPageNumber(1);
    setNumPages(1);
    setHiddenLayers(new Set());
    setLoadError('');
    setIsRefiningPdf(false);
    setDarkBlueprint(drawing.format === 'dxf');
  }, [drawing.id, drawing.format]);

  // Load DXF (via Web Worker + Path2D cache), PDF, or Image (via createImageBitmap)
  useEffect(() => {
    let cancelled = false;
    sceneRef.current = null;
    renderedBitmapRef.current = null;
    setDxfDoc(null);
    pdfRenderTaskRef.current?.cancel();
    pdfRenderTaskRef.current = null;

    if (pdfDocRef.current) {
      const oldDoc = pdfDocRef.current as unknown as {
        destroy?: () => Promise<void>;
        cleanup?: () => Promise<void>;
      };
      void (oldDoc.destroy ? oldDoc.destroy() : oldDoc.cleanup?.());
      pdfDocRef.current = null;
    }

    const load = async () => {
      if (drawing.format === 'dwg') {
        setLoadingLabel('');
        return;
      }

      setLoadError('');
      const cacheKey = `${drawing.id}:${drawing.sizeBytes}`;

      try {
        if (drawing.format === 'dxf') {
          const cached = compiledDxfCache.get(cacheKey);
          if (cached) {
            sceneRef.current = cached;
            setDxfDoc(cached.doc);
            setLoadingLabel('');
            scheduleRender();
            return;
          }

          setLoadingLabel('Parsing CAD geometry...');
          const text = dxfTextOverride ?? (fileBlob ? await fileBlob.text() : null);
          if (!text) {
            if (!cancelled) {
              setLoadError(
                'CAD file is not cached in this browser. Re-upload the .dxf file to view vector layers.'
              );
            }
            return;
          }

          const parsed = await parseDxfInWorker(text);
          if (cancelled) return;

          setLoadingLabel('Optimizing vector layers...');
          const compiled = compileDxfScene(parsed);
          cacheSet(compiledDxfCache, cacheKey, compiled, MAX_CACHED_DXF);
          sceneRef.current = compiled;
          setDxfDoc(parsed);
          scheduleRender();
        } else if (drawing.format === 'pdf') {
          if (!fileBlob) {
            if (!cancelled) {
              setLoadError(
                'PDF file is stored locally per browser. Re-upload the .pdf file to preview it here.'
              );
            }
            return;
          }
          setLoadingLabel('Opening PDF drawing...');
          const bytes = new Uint8Array(await fileBlob.arrayBuffer());
          const loadingTask = pdfjsLib.getDocument({
            data: bytes,
            disableAutoFetch: true,
            disableStream: true,
          });
          const doc = await loadingTask.promise;
          if (cancelled) {
            void loadingTask.destroy();
            return;
          }
          pdfDocRef.current = doc;
          setNumPages(doc.numPages);
          setPageNumber(1);
        } else if (drawing.format === 'image') {
          if (!fileBlob) {
            if (!cancelled) {
              setLoadError(
                'Image file is stored locally per browser. Re-upload the image to preview it here.'
              );
            }
            return;
          }
          setLoadingLabel('Decoding image drawing...');
          if (typeof createImageBitmap === 'function') {
            const bitmap = await createImageBitmap(fileBlob);
            if (cancelled) {
              bitmap.close();
              return;
            }
            renderedBitmapRef.current = bitmap;
          } else {
            const url = URL.createObjectURL(fileBlob);
            const img = new Image();
            await new Promise<void>((resolve, reject) => {
              img.onload = () => resolve();
              img.onerror = () => reject(new Error('Failed to decode drawing image.'));
              img.src = url;
            });
            URL.revokeObjectURL(url);
            if (cancelled) return;
            renderedBitmapRef.current = img;
          }
          scheduleRender();
        }
      } catch (err) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to render drawing.');
        }
      } finally {
        if (!cancelled) {
          setLoadingLabel('');
        }
      }
    };

    void load();

    return () => {
      cancelled = true;
    };
  }, [drawing.id, drawing.format, drawing.sizeBytes, fileBlob, dxfTextOverride, scheduleRender]);

  // Progressive 2-stage PDF rendering (instant preview + crisp high-DPI upgrade)
  useEffect(() => {
    if (drawing.format !== 'pdf' || !pdfDocRef.current) return;
    let cancelled = false;
    const pageCacheKey = `${drawing.id}:${drawing.sizeBytes}:p${pageNumber}`;

    const cached = pdfBitmapCache.get(pageCacheKey);
    if (cached) {
      renderedBitmapRef.current = cached.canvas;
      setLoadingLabel('');
      setIsRefiningPdf(false);
      scheduleRender();
      return;
    }

    const renderTwoStage = async () => {
      pdfRenderTaskRef.current?.cancel();
      setLoadingLabel('Rendering sheet preview...');
      setIsRefiningPdf(false);

      try {
        const page = await pdfDocRef.current!.getPage(pageNumber);
        const baseViewport = page.getViewport({ scale: 1 });

        // Stage 1: Lightweight immediate preview (~960px wide)
        const previewScale = getSafePdfScale(baseViewport.width, baseViewport.height, 960);
        const previewViewport = page.getViewport({ scale: previewScale });
        const previewCanvas = document.createElement('canvas');
        previewCanvas.width = Math.max(1, Math.round(previewViewport.width));
        previewCanvas.height = Math.max(1, Math.round(previewViewport.height));
        const previewCtx = previewCanvas.getContext('2d', { alpha: false });
        if (!previewCtx || cancelled) return;

        previewCtx.fillStyle = '#ffffff';
        previewCtx.fillRect(0, 0, previewCanvas.width, previewCanvas.height);

        const task1 = page.render({ canvasContext: previewCtx, viewport: previewViewport, canvas: previewCanvas });
        pdfRenderTaskRef.current = task1;
        await task1.promise;
        if (cancelled) return;

        renderedBitmapRef.current = previewCanvas;
        setLoadingLabel('');
        scheduleRender();

        // Stage 2: High-DPI crisp architectural/structural sheet (~2400px wide, capped at 16 MP)
        setIsRefiningPdf(true);
        const hiTargetWidth = 2400;
        const hiScale = getSafePdfScale(baseViewport.width, baseViewport.height, hiTargetWidth);
        if (hiScale <= previewScale * 1.15) {
          cacheSet(pdfBitmapCache, pageCacheKey, { canvas: previewCanvas, widthPx: previewCanvas.width }, MAX_CACHED_PDF_PAGES);
          setIsRefiningPdf(false);
          return;
        }

        const hiViewport = page.getViewport({ scale: hiScale });
        const hiCanvas = document.createElement('canvas');
        hiCanvas.width = Math.max(1, Math.round(hiViewport.width));
        hiCanvas.height = Math.max(1, Math.round(hiViewport.height));
        const hiCtx = hiCanvas.getContext('2d', { alpha: false });
        if (!hiCtx || cancelled) return;

        hiCtx.fillStyle = '#ffffff';
        hiCtx.fillRect(0, 0, hiCanvas.width, hiCanvas.height);

        const task2 = page.render({ canvasContext: hiCtx, viewport: hiViewport, canvas: hiCanvas });
        pdfRenderTaskRef.current = task2;
        await task2.promise;
        if (cancelled) return;

        cacheSet(pdfBitmapCache, pageCacheKey, { canvas: hiCanvas, widthPx: hiCanvas.width }, MAX_CACHED_PDF_PAGES);
        renderedBitmapRef.current = hiCanvas;
        scheduleRender();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!cancelled && !/cancel/i.test(msg)) {
          setLoadError(msg || 'Unable to render PDF page.');
        }
      } finally {
        if (!cancelled) {
          setLoadingLabel('');
          setIsRefiningPdf(false);
        }
      }
    };

    void renderTwoStage();
    return () => {
      cancelled = true;
      pdfRenderTaskRef.current?.cancel();
    };
  }, [drawing.id, drawing.format, drawing.sizeBytes, pageNumber, numPages, scheduleRender]);

  // Repaint on theme, layer visibility, or fullscreen changes
  useEffect(() => {
    scheduleRender();
  }, [darkBlueprint, hiddenLayers, isFullscreen, showLayersPanel, scheduleRender]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => scheduleRender());
    observer.observe(el);
    return () => observer.disconnect();
  }, [scheduleRender]);

  const applyZoom = (factor: number) => {
    const next = Math.max(0.2, Math.min(20, Number((cameraRef.current.zoom * factor).toFixed(3))));
    cameraRef.current.zoom = next;
    setZoomPctDisplay(Math.round(next * 100));
    scheduleRender();
  };

  const resetView = () => {
    cameraRef.current = { zoom: 1, panX: 0, panY: 0, rotation: cameraRef.current.rotation };
    setZoomPctDisplay(100);
    scheduleRender();
  };

  const rotateView = () => {
    cameraRef.current.rotation = (cameraRef.current.rotation + 90) % 360;
    scheduleRender();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    draggingRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      panX: cameraRef.current.panX,
      panY: cameraRef.current.panY,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current.active) return;
    cameraRef.current.panX = draggingRef.current.panX + (e.clientX - draggingRef.current.startX);
    cameraRef.current.panY = draggingRef.current.panY + (e.clientY - draggingRef.current.startY);
    scheduleRender();
  };

  const handlePointerUp = () => {
    if (!draggingRef.current.active) return;
    draggingRef.current.active = false;
    // Repaint once at full label & smoothing quality after drag settles
    scheduleRender();
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    applyZoom(e.deltaY < 0 ? 1.15 : 0.87);
  };

  const toggleLayer = (name: string) => {
    setHiddenLayers((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const handleDownload = () => {
    const blobToSave =
      fileBlob ??
      (dxfTextOverride ? new Blob([dxfTextOverride], { type: 'application/dxf' }) : null);
    if (!blobToSave) return;
    const url = URL.createObjectURL(blobToSave);
    const a = document.createElement('a');
    a.href = url;
    a.download = drawing.fileName || `${drawing.drawingNumber}.${drawing.format}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const wrapperClass = isFullscreen
    ? 'fixed inset-0 z-50 bg-slate-900/80 p-4 flex flex-col'
    : 'bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col';

  return (
    <div className={wrapperClass} data-testid="drawing-viewer">
      {/* Toolbar */}
      <div className="px-3.5 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-[180px] flex-1">
          <div className="text-xs font-semibold text-slate-900 truncate">
            <span className="font-mono-tabular text-blue-700 mr-2">{drawing.drawingNumber}</span>
            {drawing.title}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
            <span>{drawing.discipline}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular font-medium text-slate-700">{drawing.building}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">Rev {drawing.revision}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{drawing.sheetScale}</span>
            <span aria-hidden="true">·</span>
            <span className="uppercase">{drawing.format}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {drawing.format === 'pdf' && numPages > 1 && (
            <div className="inline-flex items-center gap-1 mr-1 bg-slate-100 rounded-lg p-0.5 text-xs font-mono-tabular">
              <button
                type="button"
                aria-label="Previous page"
                disabled={pageNumber <= 1}
                onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
                className="p-1 text-slate-700 disabled:text-slate-300 hover:bg-white rounded"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 text-slate-700">
                {pageNumber}/{numPages}
              </span>
              <button
                type="button"
                aria-label="Next page"
                disabled={pageNumber >= numPages}
                onClick={() => setPageNumber((p) => Math.min(numPages, p + 1))}
                className="p-1 text-slate-700 disabled:text-slate-300 hover:bg-white rounded"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {drawing.format !== 'dwg' && (
            <>
              <button
                type="button"
                aria-label="Zoom out"
                onClick={() => applyZoom(0.8)}
                className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="text-[11px] font-mono-tabular text-slate-600 min-w-[40px] text-center">
                {zoomPctDisplay}%
              </span>
              <button
                type="button"
                aria-label="Zoom in"
                onClick={() => applyZoom(1.25)}
                className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                title="Fit to screen"
                onClick={resetView}
                className="inline-flex items-center gap-1 px-2 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-medium rounded-lg whitespace-nowrap"
              >
                <Scan className="w-3.5 h-3.5" />
                Fit
              </button>
              <button
                type="button"
                title="Rotate 90 degrees"
                aria-label="Rotate drawing"
                onClick={rotateView}
                className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {drawing.format === 'dxf' && (
            <>
              <button
                type="button"
                title={darkBlueprint ? 'Switch to light paper background' : 'Switch to dark blueprint CAD mode'}
                aria-label="Toggle blueprint theme"
                onClick={() => setDarkBlueprint((d) => !d)}
                className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
              >
                {darkBlueprint ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              </button>
              <button
                type="button"
                onClick={() => setShowLayersPanel((s) => !s)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  showLayersPanel
                    ? 'bg-blue-700 text-white'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Layers ({dxfDoc?.layers.length ?? 0})
              </button>
            </>
          )}

          <button
            type="button"
            title="Download drawing file"
            aria-label="Download drawing"
            onClick={handleDownload}
            disabled={!fileBlob && !dxfTextOverride}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 disabled:text-slate-300 text-slate-700 rounded-lg transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen viewer'}
            aria-label="Toggle fullscreen"
            onClick={() => setIsFullscreen((f) => !f)}
            className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg transition-colors"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Interactive Viewport + Optional DXF Layers Drawer */}
      <div
        className={`relative flex items-stretch ${
          isFullscreen ? 'flex-1 min-h-0' : 'h-[480px]'
        } ${
          drawing.format === 'dxf' && darkBlueprint
            ? 'bg-[#0b1220]'
            : drawing.format === 'dxf'
            ? 'bg-white'
            : 'bg-slate-100'
        }`}
      >
        {drawing.format === 'dwg' ? (
          <div className="w-full h-full bg-slate-50 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <div className="w-12 h-12 rounded-xl bg-slate-200 text-slate-700 flex items-center justify-center">
              <FileCode2 className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-semibold text-slate-900">
              AutoCAD Binary Drawing (.DWG) Saved in Register
            </h4>
            <p className="text-xs text-slate-600 max-w-md leading-relaxed">
              Native browsers cannot decode proprietary binary <span className="font-mono-tabular">.dwg</span> files directly. You can download the original file below or export it as <span className="font-mono-tabular">.DXF</span> or <span className="font-mono-tabular">.PDF</span> from AutoCAD / DWG TrueView to pan, zoom, and toggle CAD layers right here.
            </p>
            <button
              type="button"
              onClick={handleDownload}
              disabled={!fileBlob}
              className="inline-flex items-center gap-2 px-4 py-2 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-xs font-medium rounded-lg transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Download {drawing.fileName}
            </button>
          </div>
        ) : (
          <div ref={containerRef} className="relative flex-1 min-w-0 h-full overflow-hidden">
            {loadingLabel && (
              <div className="absolute inset-0 z-10 bg-slate-900/45 backdrop-blur-[1px] flex items-center justify-center text-white text-xs gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                {loadingLabel}
              </div>
            )}

            {loadError ? (
              <div className="w-full h-full bg-slate-50 flex items-center justify-center p-6 text-center text-xs text-slate-600">
                {loadError}
              </div>
            ) : (
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                onWheel={handleWheel}
                className="w-full h-full block cursor-grab active:cursor-grabbing touch-none"
              />
            )}

            {!loadError && !loadingLabel && (
              <div
                className={`pointer-events-none absolute bottom-2.5 left-3 text-[11px] font-mono-tabular px-2 py-1 rounded flex items-center gap-2 ${
                  darkBlueprint && drawing.format === 'dxf'
                    ? 'bg-slate-900/80 text-slate-300'
                    : 'bg-white/90 text-slate-600 border border-slate-200'
                }`}
              >
                <span>
                  Drag to pan · Scroll to zoom ·{' '}
                  {drawing.format === 'dxf'
                    ? `${dxfDoc?.entities.length.toLocaleString() ?? 0} vectors`
                    : `Page ${pageNumber}/${numPages}`}
                  {dxfDoc?.truncatedEntities
                    ? ` (capped for speed)`
                    : ''}
                </span>
                {isRefiningPdf && (
                  <span className="inline-flex items-center gap-1 text-blue-700">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Sharpening...
                  </span>
                )}
              </div>
            )}
          </div>
        )}

        {/* DXF Layers Panel */}
        {drawing.format === 'dxf' && showLayersPanel && dxfDoc && (
          <aside className="w-56 bg-white border-l border-slate-200 overflow-y-auto p-3 space-y-1.5 shrink-0">
            <div className="text-xs font-semibold text-slate-900 pb-2 border-b border-slate-200 flex items-center justify-between">
              <span>CAD Layers</span>
              <button
                type="button"
                onClick={() =>
                  setHiddenLayers(
                    hiddenLayers.size > 0
                      ? new Set()
                      : new Set(dxfDoc.layers.map((l) => l.name))
                  )
                }
                className="text-[11px] text-blue-700 hover:underline font-medium"
              >
                {hiddenLayers.size > 0 ? 'Show all' : 'Hide all'}
              </button>
            </div>
            {dxfDoc.layers.map((layer) => {
              const hidden = hiddenLayers.has(layer.name);
              const color = resolveAciColor(layer.colorIndex, false);
              const count = dxfDoc.entityCountsByLayer[layer.name] ?? 0;
              return (
                <button
                  key={layer.name}
                  type="button"
                  onClick={() => toggleLayer(layer.name)}
                  className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs transition-colors ${
                    hidden
                      ? 'text-slate-400 hover:bg-slate-50'
                      : 'text-slate-800 bg-slate-50 hover:bg-slate-100'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-xs shrink-0"
                      style={{ backgroundColor: hidden ? '#cbd5e1' : color }}
                    />
                    <span className="truncate font-mono-tabular">{layer.name}</span>
                  </span>
                  <span className="flex items-center gap-1.5 shrink-0 text-[11px] text-slate-400 font-mono-tabular">
                    <span>{count}</span>
                    {hidden ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5 text-slate-600" />}
                  </span>
                </button>
              );
            })}
          </aside>
        )}
      </div>
    </div>
  );
}
