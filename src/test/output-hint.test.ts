import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { CreatorAnalyticsSession } from '@/lib/creator-analytics';
import { useOutputHint } from '@/hooks/useOutputHint';

afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it('matches only the latest edit after a baseline without requiring GA or a new week', () => {
  const session = new CreatorAnalyticsSession(() => false);
  expect(session.renderComplete(null)).toBe(false);
  const stale = session.noteChange('viewport');
  const latest = session.noteChange('coloring');
  expect(session.renderComplete(stale)).toBe(false);
  expect(session.renderComplete(latest)).toBe(true);
  expect(session.renderComplete(latest)).toBe(false);
  const cleared = session.noteChange('viewport');
  session.clearPendingChange();
  expect(session.renderComplete(cleared)).toBe(false);
  expect(session.renderComplete(session.noteChange('coloring'))).toBe(true);
});

it('keeps a dismissed hint closed when storage rejects both operations', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw Error(); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw Error(); });
  const { result } = renderHook(() => useOutputHint());
  act(result.current.offer);
  expect(result.current.visible).toBe(true);
  act(result.current.dismiss);
  act(result.current.offer);
  expect(result.current.visible).toBe(false);
});

it('remembers visible and dismissed reminders across remounts', () => {
  const first = renderHook(useOutputHint);
  act(first.result.current.offer);
  act(first.result.current.remember);
  expect(first.result.current.visible).toBe(true);
  first.unmount();
  const second = renderHook(useOutputHint);
  act(second.result.current.offer);
  expect(second.result.current.visible).toBe(false);
});
