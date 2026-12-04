import { useEffect } from 'react';

function hasOpenOverlay(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.querySelector(
      '[role="dialog"], [role="alertdialog"], [data-slot="dialog-content"], [data-slot="dropdown-menu-content"], [data-slot="select-content"]'
    )
  );
}

export function useKeyboardShortcuts(handlers: {
  onNewChat?: () => void;
  onStop?: () => void;
  isStreaming: boolean;
  disabled?: boolean;
}) {
  const { onNewChat, onStop, isStreaming, disabled } = handlers;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (disabled || e.defaultPrevented || e.isComposing) return;
      const isMeta = e.metaKey || e.ctrlKey;

      if (isMeta && !e.shiftKey && (e.code === 'Backslash' || e.key === '\\')) {
        if (hasOpenOverlay()) return;
        e.preventDefault();
        e.stopPropagation();
        onNewChat?.();
        return;
      }

      if (e.code === 'Escape' || e.key === 'Escape') {
        if (hasOpenOverlay()) return;

        // Avoid hijacking Escape when user is editing inline inputs (e.g. sidebar rename / search).
        const target = e.target as HTMLElement | null;
        if (
          target
          && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')
          && !target.classList.contains('chat-input-textarea')
        ) {
          return;
        }

        if (isStreaming) {
          e.preventDefault();
          onStop?.();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isStreaming, disabled, onNewChat, onStop]);
}
