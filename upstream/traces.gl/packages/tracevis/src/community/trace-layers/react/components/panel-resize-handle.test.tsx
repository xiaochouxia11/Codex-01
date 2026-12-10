import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PanelResizeHandle } from './panel-resize-handle';

describe('PanelResizeHandle', () => {
  it('supports a horizontal drawer edge while preserving disabled state', () => {
    const markup = renderToStaticMarkup(
      <PanelResizeHandle horizontal disabled aria-label="Resize SQL analysis" />,
    );
    expect(markup).toContain('data-resize-horizontal="true"');
    expect(markup).toContain('disabled=""');
  });

  it('shares its appearance with a panel-library separator without nesting a button', () => {
    const markup = renderToStaticMarkup(
      <PanelResizeHandle asChild>
        <div role="separator" aria-label="Resize catalog" data-separator="active" />
      </PanelResizeHandle>,
    );
    expect(markup).toContain('tracevis-panel-resize-handle');
    expect(markup).toContain('data-separator="active"');
    expect(markup).toContain('aria-label="Resize catalog"');
    expect(markup).not.toContain('<button');
  });

  it('exposes the same appearance and captured-drag state for the docked inspector', () => {
    const markup = renderToStaticMarkup(
      <PanelResizeHandle docked active aria-label="Resize inspector" />,
    );
    expect(markup).toContain('<button');
    expect(markup).toContain('type="button"');
    expect(markup).toContain('tracevis-panel-resize-handle');
    expect(markup).toContain('data-resize-active="true"');
    expect(markup).toContain('data-resize-docked="true"');
  });
});
