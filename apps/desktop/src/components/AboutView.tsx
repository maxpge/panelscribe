// The About screen: application name, version, platform and the status of the sidecars.

import type { AppInfo, PlatformKind, SidecarStatus } from '@panelscribe/core';
import { useEffect, useId, useRef, useState } from 'react';
import { useAdapter } from '../platform/adapter-context';
import { isApplePlatform } from '../platform/shortcut';
import { t, type TextKey } from '../text';

const PLATFORM_KEYS: Record<PlatformKind, TextKey> = {
  macos: 'about.platform_macos',
  windows: 'about.platform_windows',
  linux: 'about.platform_linux',
  browser: 'about.platform_browser',
};

/** The licence of Panelscribe (SPDX identifier). */
const LICENCE = 'AGPL-3.0-or-later';

/**
 * The copyright notices of the spelling dictionaries (docs/M3-DESIGN.md Section 10.6), with no change.
 * The UKACD licence asks for a prominent notice. THIRD_PARTY_NOTICES.md has the full licence texts.
 */
export const DICTIONARY_NOTICES: readonly string[] = [
  'SCOWL: Copyright 2000-2018 by Kevin Atkinson',
  'UKACD: Copyright (c) J Ross Beresford 1993-1999. All Rights Reserved.',
];

/**
 * The shortcuts with no entry in the command palette (docs/M3-DESIGN.md Section 12.2). Each row has the
 * action and the keys for macOS and for the other systems.
 */
export const SHORTCUT_ROWS: readonly { action: TextKey; mac: TextKey; other: TextKey }[] = [
  {
    action: 'about.shortcut_palette',
    mac: 'shortcut.palette_mac',
    other: 'shortcut.palette_other',
  },
  {
    action: 'about.shortcut_line_break',
    mac: 'shortcut.line_break',
    other: 'shortcut.line_break',
  },
  {
    action: 'about.shortcut_next_region',
    mac: 'shortcut.next_region',
    other: 'shortcut.next_region',
  },
  {
    action: 'about.shortcut_previous_region',
    mac: 'shortcut.previous_region',
    other: 'shortcut.previous_region',
  },
  {
    action: 'about.shortcut_leave_focus_mode',
    mac: 'shortcut.leave_focus_mode',
    other: 'shortcut.leave_focus_mode',
  },
];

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
  const shortcutsId = useId();
  const dictionariesId = useId();
  const mac = isApplePlatform();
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
      <h2 id={shortcutsId}>{t('about.shortcuts')}</h2>
      <table className="table" aria-labelledby={shortcutsId} data-testid="about-shortcuts">
        <thead>
          <tr>
            <th scope="col">{t('about.shortcut_action')}</th>
            <th scope="col">{t('about.shortcut_keys')}</th>
          </tr>
        </thead>
        <tbody>
          {SHORTCUT_ROWS.map((row) => (
            <tr key={row.action}>
              <th scope="row">{t(row.action)}</th>
              <td>
                <kbd>{t(mac ? row.mac : row.other)}</kbd>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="note">{t('about.shortcuts_note')}</p>
      <h2 id={dictionariesId}>{t('about.dictionaries')}</h2>
      <p>{t('about.dictionaries_text')}</p>
      <ul className="notices" aria-labelledby={dictionariesId} data-testid="about-dictionaries">
        {DICTIONARY_NOTICES.map((notice) => (
          <li key={notice}>{notice}</li>
        ))}
      </ul>
      <div className="actions">
        <button type="button" className="button" onClick={onClose}>
          {t('about.close')}
        </button>
      </div>
    </section>
  );
}
