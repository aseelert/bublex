// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { escapeStackSize, useDialogClose, useEscapeClose } from './useDialogClose';

const esc = () => act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); });

describe('useEscapeClose', () => {
  it('only the top-most dialog reacts, then the next one', () => {
    const a = vi.fn();
    const b = vi.fn();
    const ha = renderHook(() => useEscapeClose(a));
    const hb = renderHook(() => useEscapeClose(b));
    esc();
    expect(b).toHaveBeenCalledTimes(1);
    expect(a).not.toHaveBeenCalled();
    hb.unmount();
    esc();
    expect(a).toHaveBeenCalledTimes(1);
    ha.unmount();
    expect(escapeStackSize()).toBe(0);
  });
});

describe('useDialogClose', () => {
  it('closes at once when clean', () => {
    const onClose = vi.fn();
    const h = renderHook(() => useDialogClose({ dirty: false, onClose }));
    esc();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(h.result.current.confirming).toBe(false);
    h.unmount();
  });
  it('asks when dirty, and discard closes', () => {
    const onClose = vi.fn();
    const h = renderHook(() => useDialogClose({ dirty: true, onClose }));
    esc();
    expect(onClose).not.toHaveBeenCalled();
    expect(h.result.current.confirming).toBe(true);
    act(() => h.result.current.keepEditing());
    expect(h.result.current.confirming).toBe(false);
    act(() => h.result.current.requestClose());
    act(() => h.result.current.discard());
    expect(onClose).toHaveBeenCalledTimes(1);
    h.unmount();
  });
});
