import { useEffect, useRef, useState } from 'react';
import packageInfo from '../../package.json';
import { CalendarSettings } from './CalendarSettings';
import { api, type Session } from './client';
import { withSession, type Revalidate } from './sync';
import type { CloudData } from './useSync';

export type Theme = 'system' | 'light' | 'dark';
const appearanceOptions = ['system', 'light', 'dark'] as const;
const stamp = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

interface Device {
  id: string;
  deviceName: string;
  current: boolean;
  lastUsedAt: string;
}

function Devices({ sessionId, resume }: { sessionId: string; resume: Revalidate }) {
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lifetime = useRef<AbortController>(null);

  async function load() {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setError('');
    try {
      const list = await withSession(sessionId, resume, () => api<Device[]>('/devices', { sessionId, signal }));
      if (!signal.aborted) setDevices(list);
    } catch {
      if (!signal.aborted) setError('Could not load connected devices.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    void load();
    return () => controller.abort();
  }, [sessionId, resume]);

  async function revoke(device: Device) {
    if (device.current || !window.confirm(`Revoke the session for ${device.deviceName}?`)) return;
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted) return;
    setBusy(true);
    setError('');
    try {
      await withSession(sessionId, resume, () => api(`/devices/${encodeURIComponent(device.id)}`, {
        method: 'DELETE', sessionId, signal,
      }));
      if (!signal.aborted) setDevices((items) => items?.filter(({ id }) => id !== device.id) ?? null);
    } catch {
      if (!signal.aborted) setError('Could not revoke this device. Refresh the list and try again.');
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }

  return (
    <section className="panel account-panel" aria-labelledby="devices-title">
      <h2 id="devices-title">Connected devices</h2>
      {error && (
        <div className="grid gap-2">
          <p role="alert">{error}</p>
          <button className="secondary-button justify-self-start" disabled={busy} onClick={() => void load()}>
            Refresh devices
          </button>
        </div>
      )}
      {!devices && busy && <p role="status">Loading connected devices…</p>}
      {devices?.length === 0 && <p>No active devices.</p>}
      {devices && (
        <ul className="device-list">
          {devices.map((device) => (
            <li key={device.id}>
              <div>
                <strong className="font-medium">{device.deviceName}</strong>
                <p>{device.current ? 'Current browser · ' : ''}Last used {stamp.format(new Date(device.lastUsedAt))}</p>
              </div>
              {!device.current && (
                <button className="secondary-button" disabled={busy} onClick={() => void revoke(device)}
                  aria-label={`Revoke ${device.deviceName}`}>Revoke</button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function SettingsPage({ session, resume, cloud, theme, setTheme, busy, error, signOut, markSrc }: {
  session: Session;
  resume: Revalidate;
  cloud: CloudData;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  busy: boolean;
  error: string;
  signOut: () => Promise<void>;
  markSrc: string;
}) {
  return (
    <div className="settings-stack">
      <section className="panel account-panel" aria-labelledby="cloud-settings-title">
        <h2 id="cloud-settings-title">Poros Cloud</h2>
        <dl className="settings-details">
          <div><dt>Account</dt><dd>{session.user.email}</dd></div>
          <div><dt>Sync status</dt><dd>{cloud.refreshing ? 'Syncing…' : cloud.status}</dd></div>
          <div>
            <dt>Last successful sync</dt>
            <dd>{cloud.lastSyncedAt === null ? 'Waiting for first sync' : stamp.format(cloud.lastSyncedAt)}</dd>
          </div>
        </dl>
        <button className="secondary-button justify-self-start" disabled={cloud.refreshing} onClick={() => void cloud.refresh()}>
          Sync now
        </button>
      </section>
      <Devices sessionId={session.deviceId} resume={resume} />
      <CalendarSettings sessionId={session.deviceId} resume={resume} />
      <section className="panel account-panel" aria-labelledby="appearance-title">
        <div>
          <h2 id="appearance-title">Appearance</h2>
          <p className="mt-1 text-muted">Saved in this browser.</p>
        </div>
        <div className="theme-options justify-self-start" role="group" aria-label="Theme">
          {appearanceOptions.map((option) => (
            <button key={option} aria-pressed={theme === option} onClick={() => setTheme(option)}>
              {option.charAt(0).toUpperCase() + option.slice(1)}
            </button>
          ))}
        </div>
      </section>
      <section className="panel account-panel" aria-labelledby="about-title">
        <h2 id="about-title">About</h2>
        <div className="about-brand">
          <img src={markSrc} width="36" height="36" alt="" />
          <div>
            <strong className="block text-sm font-semibold text-text">Poros Web</strong>
            <p className="mono-meta text-muted">v{packageInfo.version}</p>
          </div>
        </div>
      </section>
      <section className="panel account-panel" aria-labelledby="account-title">
        <h2 id="account-title">Account</h2>
        {error && <p role="alert">{error}</p>}
        <button className="secondary-button justify-self-start" onClick={() => void signOut()} disabled={busy}>
          Sign out
        </button>
      </section>
    </div>
  );
}
