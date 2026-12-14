'use client';

import { useEffect } from 'react';

const isTypingTarget = (target) => target instanceof HTMLElement && (
  target.isContentEditable
  || target instanceof HTMLInputElement
  || target instanceof HTMLTextAreaElement
  || target instanceof HTMLSelectElement
);

export default function useStudioShortcuts(onShortcut) {
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape' && isTypingTarget(event.target)) return;
      const blockingLayers = Array.from(document.querySelectorAll('[role="dialog"]:not([data-studio-palette]), [role="menu"], .studio-lineage-actions'));
      const blockingLayerOpen = blockingLayers.some((layer) => !layer.closest('[hidden]'));
      if (blockingLayerOpen && event.key !== 'Escape') return;
      onShortcut(event);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onShortcut]);
}
