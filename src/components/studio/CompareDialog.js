'use client';

import Image from 'next/image';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useModalScrollLock from '@/hooks/useModalScrollLock.js';
import { formatValue, findImage, KNOB_META } from '@/lib/studio/knobs.js';
import { getLineageNodeLabel, getLineageNodeTitle } from '@/lib/studio/lineageLayout.js';
import { getLineageRelation, getWordDiff } from '@/lib/studio/compareDiff.js';

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);
const focusableSelector = 'button:not([disabled]), select:not([disabled]), summary, [role="slider"][tabindex="0"]';

function getKnobLabel(knob) {
  return KNOB_META[knob]?.label ?? formatValue(knob);
}

function getImageLabel(nodes, node, rootNodeId) {
  return getLineageNodeLabel(nodes, node, rootNodeId);
}

function CompareImage({ image, prompt, label }) {
  return (
    <>
      <Image src={image.url} alt={prompt || label} fill sizes="(max-width: 700px) 96vw, 72vw" draggable={false} />
      {label ? <span className="studio-compare-image__label">{label}</span> : null}
    </>
  );
}

export default function CompareDialog({
  compare,
  project,
  family,
  onClose,
  onChooseNode,
  onPromote,
  onFork,
  onModeChange,
  portalTarget,
}) {
  useModalScrollLock(true);
  const [mode, setMode] = useState(compare.mode ?? 'slider');
  const [pickerOpen, setPickerOpen] = useState(false);
  const [blinkShowsB, setBlinkShowsB] = useState(false);
  const [blinkPlaying, setBlinkPlaying] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [boxSize, setBoxSize] = useState({ width: 0, height: 0 });
  const [isNarrow, setIsNarrow] = useState(false);
  const dialogRef = useRef(null);
  const viewportRef = useRef(null);
  const imagesRef = useRef(null);
  const boxRef = useRef(null);
  const sliderRef = useRef(null);
  const pickerRef = useRef(null);
  const restoreFocusRef = useRef(null);
  const positionRef = useRef(50);
  const transformRef = useRef({ scale: 1, x: 0, y: 0 });
  const pointersRef = useRef(new Map());
  const dragRef = useRef(null);
  const pinchRef = useRef(null);
  const nodeA = project.nodes.find((node) => node.id === compare.aId);
  const nodeB = project.nodes.find((node) => node.id === compare.bId);
  const imageA = nodeA ? findImage(family, nodeA.imageId) ?? family.base : null;
  const imageB = nodeB ? findImage(family, nodeB.imageId) ?? family.base : null;
  const labelA = nodeA ? getImageLabel(project.nodes, nodeA, project.rootNodeId) : 'Version A';
  const labelB = nodeB ? getImageLabel(project.nodes, nodeB, project.rootNodeId) : 'Choose version B';
  const titleA = nodeA ? getLineageNodeTitle(nodeA, project.rootNodeId) : labelA;
  const titleB = nodeB ? getLineageNodeTitle(nodeB, project.rootNodeId) : labelB;
  const sameSize = imageA && imageB && imageA.width === imageB.width && imageA.height === imageB.height;
  const knobDifferences = useMemo(() => {
    if (!nodeA || !nodeB) return [];
    const keys = [...new Set([...Object.keys(nodeA.knobs ?? {}), ...Object.keys(nodeB.knobs ?? {})])].sort();
    return keys
      .filter((key) => (nodeA.knobs?.[key] ?? 'original') !== (nodeB.knobs?.[key] ?? 'original'))
      .map((key) => ({
        key,
        label: getKnobLabel(key),
        from: formatValue(nodeA.knobs?.[key] ?? 'original'),
        to: formatValue(nodeB.knobs?.[key] ?? 'original'),
      }));
  }, [nodeA, nodeB]);
  const promptDiff = useMemo(
    () => nodeA && nodeB ? getWordDiff(nodeA.prompt, nodeB.prompt) : [],
    [nodeA, nodeB],
  );
  const settingDifferences = useMemo(() => {
    if (!nodeA || !nodeB) return [];
    return ['model', 'ratio', 'seed']
      .filter((key) => (nodeA.settings?.[key] ?? '') !== (nodeB.settings?.[key] ?? ''))
      .map((key) => ({ key, from: nodeA.settings?.[key] ?? '—', to: nodeB.settings?.[key] ?? '—' }));
  }, [nodeA, nodeB]);
  const lineageRelation = useMemo(
    () => nodeA && nodeB ? getLineageRelation(project.nodes, nodeA.id, nodeB.id) : '',
    [nodeA, nodeB, project.nodes],
  );

  const updatePosition = useCallback((nextPosition) => {
    const next = clamp(Math.round(nextPosition), 0, 100);
    positionRef.current = next;
    boxRef.current?.style.setProperty('--compare-position', `${next}%`);
    sliderRef.current?.setAttribute('aria-valuenow', String(next));
    sliderRef.current?.setAttribute('aria-valuetext', `${next}%`);
  }, []);

  const applyTransform = useCallback((scale, x, y, smooth = false) => {
    const boundedScale = clamp(scale, 0.35, 4);
    transformRef.current = { scale: boundedScale, x, y };
    const images = imagesRef.current;
    if (!images) return;
    images.style.setProperty('--compare-scale', String(boundedScale));
    images.style.setProperty('--compare-x', `${x}px`);
    images.style.setProperty('--compare-y', `${y}px`);
    images.classList.toggle('is-smooth', smooth);
  }, []);

  const resetTransform = useCallback(() => applyTransform(1, 0, 0, true), [applyTransform]);

  const zoomAt = useCallback((factor, clientX, clientY) => {
    const viewport = viewportRef.current;
    if (!viewport) return;
    const bounds = viewport.getBoundingClientRect();
    const x = clientX == null ? bounds.width / 2 : clientX - bounds.left;
    const y = clientY == null ? bounds.height / 2 : clientY - bounds.top;
    const current = transformRef.current;
    const scale = clamp(current.scale * factor, 0.35, 4);
    const worldX = (x - current.x) / current.scale;
    const worldY = (y - current.y) / current.scale;
    applyTransform(scale, x - worldX * scale, y - worldY * scale);
  }, [applyTransform]);

  const closePicker = useCallback(() => {
    setPickerOpen(false);
    if (pickerRef.current) pickerRef.current.open = false;
  }, []);

  useEffect(() => {
    if (!portalTarget) return undefined;
    restoreFocusRef.current = document.activeElement;
    dialogRef.current?.querySelector('[data-initial-focus]')?.focus();
    const mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateReducedMotion = () => setReducedMotion(mediaQuery.matches);
    updateReducedMotion();
    mediaQuery.addEventListener?.('change', updateReducedMotion);
    const handleKeys = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const items = Array.from(dialogRef.current.querySelectorAll(focusableSelector));
        if (event.shiftKey && document.activeElement === items[0]) {
          event.preventDefault();
          items[items.length - 1]?.focus();
        } else if (!event.shiftKey && document.activeElement === items[items.length - 1]) {
          event.preventDefault();
          items[0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', handleKeys);
    return () => {
      mediaQuery.removeEventListener?.('change', updateReducedMotion);
      document.removeEventListener('keydown', handleKeys);
      if (restoreFocusRef.current?.isConnected) restoreFocusRef.current.focus();
    };
  }, [onClose, portalTarget]);

  useEffect(() => {
    if (mode !== 'blink' || reducedMotion || !blinkPlaying || !nodeB) return undefined;
    const timer = window.setInterval(() => setBlinkShowsB((current) => !current), 700);
    return () => window.clearInterval(timer);
  }, [blinkPlaying, mode, nodeB, reducedMotion]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const resize = () => {
      const bounds = viewport.getBoundingClientRect();
      const narrow = window.matchMedia('(max-width: 700px)').matches;
      setIsNarrow(narrow);
      const gap = 16;
      const imageWidthLimit = mode === 'side-by-side' && !narrow ? (bounds.width - gap) / 2 : bounds.width;
      const imageHeightLimit = mode === 'side-by-side' && narrow ? (bounds.height - gap) / 2 : bounds.height;
      const ratio = imageA?.width && imageA?.height ? imageA.width / imageA.height : 1;
      const width = Math.max(0, Math.min(imageWidthLimit, imageHeightLimit * ratio));
      setBoxSize({ width, height: width / ratio });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(viewport);
    window.addEventListener('resize', resize);
    resize();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [imageA, mode]);

  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport) return undefined;
    const wheel = (event) => {
      event.preventDefault();
      zoomAt(event.deltaY < 0 ? 1.1 : 1 / 1.1, event.clientX, event.clientY);
    };
    viewport.addEventListener('wheel', wheel, { passive: false });
    return () => viewport.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  const selectB = (nodeId) => {
    onChooseNode(nodeId);
    closePicker();
  };
  const handleSliderKeyDown = (event) => {
    let next = positionRef.current;
    const amount = event.shiftKey ? 10 : 1;
    if (event.key === 'ArrowLeft') next -= amount;
    else if (event.key === 'ArrowRight') next += amount;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 100;
    else return;
    event.preventDefault();
    updatePosition(next);
  };
  const handleSliderPointerDown = (event) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const bounds = boxRef.current?.getBoundingClientRect();
    if (bounds?.width) updatePosition(((event.clientX - bounds.left) / bounds.width) * 100);
  };
  const handleSliderPointerMove = (event) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const bounds = boxRef.current?.getBoundingClientRect();
    if (bounds?.width) updatePosition(((event.clientX - bounds.left) / bounds.width) * 100);
  };
  const handleCanvasPointerDown = (event) => {
    if (event.target.closest('button, summary, select')) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 1) {
      dragRef.current = { x: event.clientX, y: event.clientY, originX: transformRef.current.x, originY: transformRef.current.y };
    } else if (pointersRef.current.size === 2) {
      const [first, second] = Array.from(pointersRef.current.values());
      pinchRef.current = { distance: Math.hypot(first.x - second.x, first.y - second.y), scale: transformRef.current.scale };
      dragRef.current = null;
    }
  };
  const handleCanvasPointerMove = (event) => {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointersRef.current.size === 2 && pinchRef.current) {
      const [first, second] = Array.from(pointersRef.current.values());
      const bounds = viewportRef.current.getBoundingClientRect();
      const centerX = (first.x + second.x) / 2 - bounds.left;
      const centerY = (first.y + second.y) / 2 - bounds.top;
      const distance = Math.hypot(first.x - second.x, first.y - second.y);
      const current = transformRef.current;
      const scale = clamp(pinchRef.current.scale * distance / pinchRef.current.distance, 0.35, 4);
      const worldX = (centerX - current.x) / current.scale;
      const worldY = (centerY - current.y) / current.scale;
      applyTransform(scale, centerX - worldX * scale, centerY - worldY * scale);
    } else if (dragRef.current) {
      applyTransform(transformRef.current.scale, dragRef.current.originX + event.clientX - dragRef.current.x, dragRef.current.originY + event.clientY - dragRef.current.y);
    }
  };
  const handleCanvasPointerUp = (event) => {
    pointersRef.current.delete(event.pointerId);
    if (!pointersRef.current.size) {
      dragRef.current = null;
      pinchRef.current = null;
    } else if (pointersRef.current.size === 1) {
      pinchRef.current = null;
      const [point] = Array.from(pointersRef.current.values());
      dragRef.current = { x: point.x, y: point.y, originX: transformRef.current.x, originY: transformRef.current.y };
    }
  };
  const handleCanvasKeyDown = (event) => {
    if (event.target !== event.currentTarget) return;
    const movement = { ArrowLeft: [28, 0], ArrowRight: [-28, 0], ArrowUp: [0, 28], ArrowDown: [0, -28] }[event.key];
    if (!movement) return;
    event.preventDefault();
    applyTransform(transformRef.current.scale, transformRef.current.x + movement[0], transformRef.current.y + movement[1]);
  };
  const setComparisonMode = (nextMode) => {
    setMode(nextMode);
    onModeChange(nextMode);
    if (nextMode === 'blink') {
      setBlinkShowsB(false);
      setBlinkPlaying(true);
    }
  };
  const imageBoxStyle = { width: boxSize.width, height: boxSize.height };
  const hasImages = Boolean(nodeA && nodeB && imageA && imageB);

  if (!portalTarget || !nodeA || !imageA) return null;

  return createPortal(
    <div data-region="compare-dialog" className="studio-compare-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="studio-compare-title" className="studio-compare-dialog">
        <header className="studio-compare-header">
          <div className="studio-compare-heading">
            <h2 id="studio-compare-title">Compare versions</h2>
            <p><span>{titleA}</span><span aria-hidden="true">to</span><span>{titleB}</span></p>
          </div>
          <div className="studio-compare-picker">
            <span className="studio-compare-picker__label">Version B</span>
            <details ref={pickerRef} open={pickerOpen} onToggle={(event) => setPickerOpen(event.currentTarget.open)}>
              <summary aria-label={nodeB ? `Version B: ${titleB}. Choose another version` : 'Choose version B'}>
                {nodeB ? labelB : 'Choose version B'}
              </summary>
              <div className="studio-compare-picker__options" role="listbox" aria-label="Choose version B">
                {project.nodes.filter((node) => node.id !== nodeA.id).map((node) => {
                  const image = findImage(family, node.imageId) ?? family.base;
                  const label = getImageLabel(project.nodes, node, project.rootNodeId);
                  const title = getLineageNodeTitle(node, project.rootNodeId);
                  return (
                    <button key={node.id} type="button" role="option" aria-selected={node.id === nodeB?.id} onClick={() => selectB(node.id)} className="st-btn">
                      <Image src={image.url} alt="" width={36} height={36} sizes="36px" />
                      <span title={title}>{label}</span>
                    </button>
                  );
                })}
              </div>
            </details>
          </div>
          <button type="button" data-initial-focus aria-label="Close comparison" className="st-btn studio-compare-close" onClick={onClose}>Close</button>
        </header>

        <div className="studio-compare-modes" role="group" aria-label="Comparison mode">
          {['slider', 'side-by-side', 'blink'].map((option) => (
            <button key={option} type="button" aria-pressed={mode === option} onClick={() => setComparisonMode(option)} className="st-btn">
              {option === 'slider' ? 'Slider' : option === 'side-by-side' ? 'Side by side' : 'Blink'}
            </button>
          ))}
          <div className="studio-compare-zoom" role="group" aria-label="Image zoom controls">
            <button type="button" aria-label="Zoom in" onClick={() => zoomAt(1.2)} className="st-btn">+</button>
            <button type="button" aria-label="Zoom out" onClick={() => zoomAt(1 / 1.2)} className="st-btn">−</button>
            <button type="button" onClick={resetTransform} className="st-btn">Reset</button>
          </div>
          {mode === 'blink' && hasImages ? (
            <button type="button" className="st-btn studio-compare-blink-control" onClick={() => reducedMotion ? setBlinkShowsB((current) => !current) : setBlinkPlaying((current) => !current)}>
              {reducedMotion ? `Show ${blinkShowsB ? 'A' : 'B'}` : blinkPlaying ? 'Pause' : 'Play'}
            </button>
          ) : null}
        </div>

        <div ref={viewportRef} className={`studio-compare-viewport ${mode === 'side-by-side' ? 'is-side-by-side' : ''} ${isNarrow ? 'is-narrow' : ''}`}
          tabIndex={0} aria-label="Comparison image canvas" onPointerDown={handleCanvasPointerDown} onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp} onPointerCancel={handleCanvasPointerUp} onKeyDown={handleCanvasKeyDown}>
          <div ref={imagesRef} className={`studio-compare-images ${mode === 'side-by-side' ? 'is-side-by-side' : ''}`} role="presentation">
            {hasImages ? mode === 'slider' ? (
              <div ref={boxRef} className="studio-compare-box is-slider" style={{ ...imageBoxStyle, '--compare-position': '50%' }}>
                <div className="studio-compare-image studio-compare-image--a"><CompareImage image={imageA} prompt={nodeA.prompt} label="" /></div>
                <div className="studio-compare-image studio-compare-image--b"><CompareImage image={imageB} prompt={nodeB.prompt} label="" /></div>
                <span className="studio-compare-image__label studio-compare-image__label--a">A · {titleA}</span>
                <span className="studio-compare-image__label studio-compare-image__label--b">B · {titleB}</span>
                <button ref={sliderRef} type="button" role="slider" tabIndex={0} aria-label="Comparison position" aria-valuemin={0} aria-valuemax={100}
                  aria-valuenow="50" aria-valuetext="50%" className="st-btn studio-compare-slider"
                  onKeyDown={handleSliderKeyDown} onPointerDown={handleSliderPointerDown} onPointerMove={handleSliderPointerMove}>
                  <span aria-hidden="true" />
                </button>
              </div>
            ) : mode === 'side-by-side' ? (
              <div className="studio-compare-pair">
                <div className="studio-compare-box" style={imageBoxStyle}><CompareImage image={imageA} prompt={nodeA.prompt} label={`A · ${titleA}`} /></div>
                <div className="studio-compare-box" style={imageBoxStyle}><CompareImage image={imageB} prompt={nodeB.prompt} label={`B · ${titleB}`} /></div>
              </div>
            ) : (
              <div className="studio-compare-box" style={imageBoxStyle}>
                <CompareImage image={blinkShowsB ? imageB : imageA} prompt={blinkShowsB ? nodeB.prompt : nodeA.prompt} label={`${blinkShowsB ? 'B' : 'A'} · ${blinkShowsB ? titleB : titleA}`} />
              </div>
            ) : (
              <div className="studio-compare-empty">
                <p>Choose version B to compare it with {labelA}.</p>
                <button type="button" onClick={() => { setPickerOpen(true); if (pickerRef.current) pickerRef.current.open = true; }} className="st-btn">Choose version B</button>
              </div>
            )}
          </div>
        </div>

        <section className="studio-compare-diff" aria-label="Comparison details">
          {imageA && imageB && !sameSize ? <p className="studio-compare-size-note">Images have different sizes</p> : null}
          <div className="studio-compare-diff__grid">
            <div><h3>Knobs</h3>{knobDifferences.length ? knobDifferences.map((entry) => <p key={entry.key}><strong>{entry.label}</strong> {entry.from} <span aria-hidden="true">→</span> {entry.to}</p>) : <p>{nodeB ? 'No knob differences.' : 'Choose version B.'}</p>}</div>
            <div><h3>Prompt</h3><p className="studio-compare-prompt">{promptDiff.map((entry, index) => entry.type === 'added'
              ? <ins key={`add:${index}`}>{entry.text}</ins>
              : entry.type === 'removed' ? <del key={`remove:${index}`}>{entry.text}</del> : <span key={`same:${index}`}>{entry.text}</span>)}</p></div>
            <div><h3>Settings</h3>{settingDifferences.length ? settingDifferences.map((entry) => <p key={entry.key}><strong>{formatValue(entry.key)}</strong> {entry.from} <span aria-hidden="true">→</span> {entry.to}</p>) : <p>{nodeB ? 'No settings differences.' : 'Choose version B.'}</p>}</div>
            <div><h3>Lineage</h3><p>{lineageRelation || 'Choose version B.'}</p></div>
          </div>
        </section>

        <footer className="studio-compare-actions">
          <button type="button" onClick={() => { onPromote(nodeA.id); onClose(); }} className="st-btn">Promote A</button>
          <button type="button" disabled={!nodeB} onClick={() => { if (nodeB) { onPromote(nodeB.id); onClose(); } }} className="st-btn">Promote B</button>
          <button type="button" onClick={() => { onClose(); onFork(nodeA.id); }} className="st-btn">Fork from A</button>
          <button type="button" disabled={!nodeB} onClick={() => { if (nodeB) { onClose(); onFork(nodeB.id); } }} className="st-btn">Fork from B</button>
          <button type="button" className="st-btn studio-compare-actions__close" onClick={onClose}>Close</button>
        </footer>
      </section>
    </div>,
    portalTarget,
  );
}
