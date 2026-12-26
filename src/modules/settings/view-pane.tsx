// View pane of the Settings dialog: the zoom that follows the pointer while placing or dragging points (its
// magnification, size and crosshair) and the width of the crosshair lines. The viewer reads them at draw time
// (ws.settings.view), so a change shows at the next pointer move.

import { VIEW_DEFAULTS, VIEW_LIMITS } from '@/shared/settings/settings.ts';
import type { ViewSettings } from '@/shared/types/index.ts';
import { Actions, BoundInput, Btn, Check, Field, Fields, parseNumber, useSettings } from '@/shared/ui/index.ts';
import { useSettingsCtl } from './settings-ctl.ts';

type NumberKey = keyof typeof VIEW_LIMITS;

export function ViewPane() {
  const ctl = useSettingsCtl();
  const { settings } = useSettings();

  function set<K extends keyof ViewSettings>(key: K, value: ViewSettings[K]) {
    ctl.settings.view[key] = value;
    ctl.changed();
    ctl.ws.viewer.requestDraw();
  }
  // A typed number, clamped to its limits; whole pixels for sizes. Anything else keeps the old value.
  const number = (key: NumberKey, whole: boolean) => (text: string) => {
    const v = parseNumber(text);
    if (v === null) return ctl.notifyOnly();
    const [lo, hi] = VIEW_LIMITS[key];
    const clamped = Math.min(hi, Math.max(lo, v));
    set(key, whole ? Math.round(clamped) : clamped);
  };
  const field = (key: NumberKey, label: string, title: string, step: number, whole: boolean) => (
    <Field label={label} title={title}>
      <BoundInput
        id={`set-view-${key}`}
        kind="number"
        min={VIEW_LIMITS[key][0]}
        max={VIEW_LIMITS[key][1]}
        step={step}
        className="num"
        value={settings.view[key]}
        onCommit={number(key, whole)}
      />
    </Field>
  );

  return (
    <>
      <fieldset>
        <legend>Zoom</legend>
        <Fields>
          {field(
            'zoom',
            'Magnification (×)',
            `How much the zoom beside the pointer magnifies while you place or drag points (${VIEW_LIMITS.zoom.join('–')}×); it hides when the view is zoomed in further`,
            1,
            false,
          )}
          {field(
            'zoomSize',
            'Size (px)',
            `Diameter of the zoom on screen (${VIEW_LIMITS.zoomSize.join('–')} px); a larger zoom shows more of the page around the pointer`,
            4,
            true,
          )}
          <Check
            id="set-view-zoomCrosshair"
            label="Crosshair in the zoom"
            title="Lines through the middle of the zoom, where a click lands"
            checked={settings.view.zoomCrosshair}
            onChange={(v) => set('zoomCrosshair', v)}
          />
        </Fields>
      </fieldset>
      <fieldset>
        <legend>Crosshair</legend>
        <Fields>
          {field(
            'crosshairWidth',
            'Line width (px)',
            `Width of the crosshair lines in the zoom and across the view (${VIEW_LIMITS.crosshairWidth.join('–')} px), each with a contrasting border`,
            1,
            true,
          )}
        </Fields>
      </fieldset>
      <Actions>
        <Btn
          variant="danger"
          icon="reset"
          id="view-reset"
          title="Back to the default zoom and crosshair"
          onClick={() => {
            ctl.settings.view = { ...VIEW_DEFAULTS };
            ctl.changed();
            ctl.ws.viewer.requestDraw();
          }}
        >
          Reset all view settings
        </Btn>
      </Actions>
    </>
  );
}
