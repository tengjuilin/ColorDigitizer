// Apps pane of the Settings dialog: which apps the navigation bar and the landing page show. An app that is off
// still opens from a link, and its tab shows while it is in use (app-links.ts).

import { APPS, defaultSettings } from '@/shared/settings/settings.ts';
import { Actions, Btn, Check, Fields, useSettings } from '@/shared/ui/index.ts';
import { useSettingsCtl } from './settings-ctl.ts';

export function AppsPane() {
  const ctl = useSettingsCtl();
  const { apps } = useSettings().settings;
  const on = APPS.filter((a) => apps[a.id]);
  return (
    <>
      <Fields>
        {APPS.map(({ id, label, title }) => {
          const last = on.length === 1 && on[0].id === id;
          return (
            <Check
              key={id}
              id={`set-app-${id}`}
              label={label}
              title={last ? 'At least one app stays on' : title}
              checked={apps[id]}
              disabled={last}
              onChange={(v) => {
                ctl.settings.apps[id] = v;
                ctl.changed();
              }}
            />
          );
        })}
      </Fields>
      <Actions>
        <Btn
          variant="danger"
          icon="reset"
          id="apps-reset"
          title="Back to the default apps"
          onClick={() => {
            ctl.settings.apps = defaultSettings().apps;
            ctl.changed();
          }}
        >
          Reset all apps
        </Btn>
      </Actions>
    </>
  );
}
