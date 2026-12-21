import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { QuickPng } from '@/components/fractal/QuickPng';
import { ArtworkActions } from '@/components/fractal/ArtworkActions';

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));
afterEach(cleanup);

it('blocks capture buttons and an already open save dialog until a matching frame is ready', () => {
  const props = {
    status: { phase: 'idle' as const }, defaultSaveName: 'Test',
    onClearStatus: vi.fn(), onSave: vi.fn(), onDownload: vi.fn(),
    onImport: vi.fn(), onExport: vi.fn(), onReset: vi.fn(),
  };
  const { rerender } = render(<ArtworkActions {...props} />);
  fireEvent.click(screen.getByRole('button', { name: 'save.label' }));
  rerender(<ArtworkActions {...props} frameReady={false} />);
  expect(screen.getByRole('button', { name: 'save.confirm' })).toBeDisabled();
  fireEvent.keyDown(screen.getByLabelText('save.name'), { key: 'Enter' });
  expect(props.onSave).not.toHaveBeenCalled();
  rerender(<ArtworkActions {...props} frameReady />);
  expect(screen.getByRole('button', { name: 'save.confirm' })).toBeEnabled();
});

it('keeps import, reset and document download available while capture is blocked', () => {
  render(<ArtworkActions
    status={{ phase: 'idle' }} defaultSaveName="Test" frameReady={false}
    onClearStatus={vi.fn()} onSave={vi.fn()} onDownload={vi.fn()}
    onImport={vi.fn()} onExport={vi.fn()} onReset={vi.fn()}
  />);
  expect(screen.getByRole('button', { name: 'save.label' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'export.label' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'import.label' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'download.label' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'reset.label' })).toBeEnabled();
});

it('portals only the toolbar and retains the save draft when frame qualification changes', () => {
  const target = document.createElement('div');
  document.body.append(target);
  const props = {
    toolbarTarget: target,
    status: { phase: 'idle' as const }, defaultSaveName: 'Initial',
    onClearStatus: vi.fn(), onSave: vi.fn(), onDownload: vi.fn(),
    onImport: vi.fn(), onExport: vi.fn(), onReset: vi.fn(),
  };
  const { container, rerender, unmount } = render(<ArtworkActions {...props} />);
  expect(target.contains(screen.getByRole('button', { name: 'save.label' }))).toBe(true);
  expect(container.querySelector('input[type="file"]')).not.toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'save.label' }));
  fireEvent.change(screen.getByLabelText('save.name'), { target: { value: 'Unsubmitted draft' } });
  rerender(<ArtworkActions {...props} frameReady={false} />);
  expect(screen.getByLabelText('save.name')).toHaveValue('Unsubmitted draft');
  expect(screen.getByRole('button', { name: 'save.confirm' })).toBeDisabled();
  expect(props.onSave).not.toHaveBeenCalled();
  unmount();
  target.remove();
});

it('requires a matching displayed size and refuses an oversized quick PNG', () => {
  const canvas = document.createElement('canvas');
  canvas.width = 1600;
  canvas.height = 900;
  const props = {
    getCanvas: () => canvas, status: { phase: 'idle' as const }, onCancel: vi.fn(), onExport: vi.fn(),
  };
  const { rerender } = render(<QuickPng {...props} ready={false} />);
  const button = screen.getByRole('button', { name: 'quick.action' });
  expect(button).toBeDisabled();
  rerender(<QuickPng {...props} ready />);
  expect(screen.getByText('1920 × 1080')).toBeVisible();
  canvas.width = 900;
  fireEvent.click(button);
  expect(props.onExport).not.toHaveBeenCalled();
  expect(screen.getByText('1080 × 1080')).toBeVisible();
  fireEvent.click(button);
  expect(props.onExport).toHaveBeenCalledWith(expect.objectContaining({ width: 1080 }), 'quick_png');
  canvas.width = 9000;
  fireEvent.click(button);
  expect(button).toBeDisabled();
  expect(screen.getByText('quick.limit')).toBeVisible();
  expect(screen.getByText('10800 × 1080')).toBeVisible();
  expect(props.onExport).toHaveBeenCalledOnce();
});
