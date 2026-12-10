import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocalize } from '~/hooks';
import './highlander-builder.css';

const layouts = {
  mobile: { label: 'com_ui_highlander_autonomy_mobile', width: 390 },
  tablet: { label: 'com_ui_highlander_autonomy_tablet', width: 768 },
  desktop: { label: 'com_ui_highlander_autonomy_desktop', width: 1440 },
} as const;

type Layout = keyof typeof layouts;

type Props = {
  html?: string;
  error: boolean;
  onClose: () => void;
};

export function HighlanderBuilderPreview({ html, error, onClose }: Props) {
  const localize = useLocalize();
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout>('mobile');
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }, []);

  function closePreview() {
    dialog.current?.close();
    onClose();
  }

  const zoom = zoomed ? 1.25 : 1;
  const previewLabel = localize('com_ui_highlander_autonomy_preview');

  return createPortal(
    <dialog
      ref={dialog}
      className="highlander-builder-preview"
      aria-labelledby="highlander-builder-preview-title"
      onCancel={(event) => {
        event.preventDefault();
        closePreview();
      }}
    >
      <div className="highlander-builder-preview__header">
        <div className="highlander-builder-preview__heading">
          <h2 id="highlander-builder-preview-title">{previewLabel}</h2>
          <button type="button" onClick={closePreview}>
            {localize('com_ui_close')}
          </button>
        </div>
        <div
          className="highlander-builder-preview__toolbar"
          role="group"
          aria-label={localize('com_ui_highlander_autonomy_viewport')}
        >
          {(Object.keys(layouts) as Layout[]).map((mode) => (
            <button
              key={mode}
              type="button"
              aria-pressed={layout === mode}
              onClick={() => {
                setLayout(mode);
                if (canvas.current) canvas.current.scrollLeft = 0;
              }}
            >
              {localize(layouts[mode].label)}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={zoomed}
            onClick={() => {
              setZoomed(!zoomed);
              if (canvas.current) canvas.current.scrollLeft = 0;
            }}
          >
            {localize(zoomed ? 'com_ui_highlander_autonomy_reset_zoom' : 'com_ui_highlander_autonomy_zoom')}
          </button>
        </div>
      </div>
      <div className="highlander-builder-preview__canvas" ref={canvas}>
        {error ? (
          <p role="alert">{localize('com_ui_highlander_autonomy_error')}</p>
        ) : html === undefined ? (
          <p role="status">{localize('com_ui_loading')}</p>
        ) : (
          <iframe
            key={layout}
            className="highlander-builder-preview__frame"
            title={previewLabel}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            srcDoc={html}
            style={{
              width: layout === 'mobile'
                ? `min(${zoomed ? '100dvw' : '100%'}, ${layouts.mobile.width}px)`
                : layouts[layout].width,
              zoom,
            }}
          />
        )}
      </div>
    </dialog>,
    document.body,
  );
}
