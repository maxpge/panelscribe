// The About screen: application name, version, platform and the status of the sidecars.

import type { AppInfo, PlatformKind, SidecarStatus } from '@panelscribe/core';
import { useEffect, useId, useRef, useState } from 'react';
import { useAdapter } from '../platform/adapter-context';
import { t, type TextKey } from '../text';

const PLATFORM_KEYS: Record<PlatformKind, TextKey> = {
  macos: 'about.platform_macos',
  windows: 'about.platform_windows',
  linux: 'about.platform_linux',
  browser: 'about.platform_browser',
};

/** The licence of Panelscribe (SPDX identifier). */
const LICENCE = 'AGPL-3.0-or-later';

type InfoState = { status: 'loading' } | { status: 'ready'; info: AppInfo } | { status: 'failed' };

function foundText(sidecar: SidecarStatus): string {
  if (sidecar.foundVersion === null) return t('about.sidecar_not_found');
  if (sidecar.foundVersion !== sidecar.pinnedVersion) {
    return t('about.sidecar_other_version', { version: sidecar.foundVersion });
  }
  return sidecar.foundVersion;
}

export function AboutView({ onClose }: { onClose: () => void }) {
  const adapter = useAdapter();
  const titleId = useId();
  const sidecarsId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [state, setState] = useState<InfoState>({ status: 'loading' });

  useEffect(() => {
    let active = true;
    adapter.getAppInfo().then(
      (info) => {
        if (active) setState({ status: 'ready', info });
      },
      () => {
        if (active) setState({ status: 'failed' });
      },
    );
    return () => {
      active = false;
    };
  }, [adapter]);

  // Move the keyboard focus to the heading, so that a screen reader reads the new screen.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const info = state.status === 'ready' ? state.info : null;
  return (
    <section className="about" aria-labelledby={titleId} data-testid="about">
      <h1 id={titleId} ref={headingRef} tabIndex={-1}>
        {t('about.title', { name: info?.name ?? t('app.name') })}
      </h1>
      {state.status === 'loading' && (
        <p role="status" className="note">
          {t('about.loading')}
        </p>
      )}
      {state.status === 'failed' && (
        <p role="alert" className="alert">
          {t('about.load_failed')}
        </p>
      )}
      {info !== null && (
        <>
          <dl className="details">
            <div>
              <dt>{t('about.name')}</dt>
              <dd data-testid="about-name">{info.name}</dd>
            </div>
            <div>
              <dt>{t('about.version')}</dt>
              <dd data-testid="about-version">{info.version}</dd>
            </div>
            <div>
              <dt>{t('about.platform')}</dt>
              <dd data-testid="about-platform" data-platform={info.platform}>
                {t(PLATFORM_KEYS[info.platform])}
              </dd>
            </div>
            <div>
              <dt>{t('about.licence')}</dt>
              <dd>{LICENCE}</dd>
            </div>
          </dl>
          <h2 id={sidecarsId}>{t('about.sidecars')}</h2>
          <table className="table" aria-labelledby={sidecarsId}>
            <thead>
              <tr>
                <th scope="col">{t('about.sidecar_program')}</th>
                <th scope="col">{t('about.sidecar_pinned')}</th>
                <th scope="col">{t('about.sidecar_found')}</th>
              </tr>
            </thead>
            <tbody>
              {info.sidecars.map((sidecar) => (
                <tr key={sidecar.name} data-testid={`sidecar-${sidecar.name}`}>
                  <th scope="row">{sidecar.name}</th>
                  <td>{sidecar.pinnedVersion}</td>
                  <td className={sidecar.foundVersion === sidecar.pinnedVersion ? '' : 'muted'}>
                    {foundText(sidecar)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          {t('about.close')}
        </button>
      </div>
    </section>
  );
}
