import { registerPlugin } from '@capacitor/core';
import { useEffect, useRef, useState } from 'react';

type Status = {current: string; version?: string; ready?: boolean; permission?: boolean};
const updates = registerPlugin<{check(options: {download: boolean; install?: string}): Promise<Status>}>('Updates');

export function Updates({batch,notify}: {batch: boolean;notify:(available:boolean)=>void}) {
  const [status, setStatus] = useState<Status>();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  async function check(manual: boolean, install?: string) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      const result = await updates.check({download: manual, install});
      setStatus(result);
      notify(!!result.version);
      setNote(result.permission ? 'Allow installs from Lingua Scripter, then return and tap Install again.' :
        manual && !result.version ? 'Up to date.' : '');
    } catch (e) {
      if (manual) setNote(e instanceof Error ? e.message : 'Update unavailable. Try again.');
    } finally { pending.current = false; setBusy(false); }
  }
  useEffect(() => {
    const auto = () => {
      if (document.hidden || Date.now() - Number(sessionStorage.lastUpdateCheck || 0) < 6 * 3600000) return;
      sessionStorage.lastUpdateCheck = String(Date.now());
      void check(false);
    };
    auto();
    const timer = setInterval(auto, 3600000);
    document.addEventListener('visibilitychange', auto);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', auto); };
  }, []);
  return <div>
    <button className={status?.version ? 'primary' : ''} disabled={busy || !!(batch && status?.ready)}
      onClick={() => void check(true, status?.ready ? status.version : undefined)}>
      {busy ? 'Checking for updates…' : status?.version ? `${status.ready ? 'Install' : 'Download'} v${status.version}` : 'Check for updates'}
    </button>
    <small role="status"> {status && `v${status.current} `}{batch && status?.ready ? 'Finish the batch to install.' : note}</small>
  </div>;
}
