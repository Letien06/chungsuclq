import { useEffect, useState } from 'react';
import { disableModk8Runner, getModk8Runner, pairModk8Runner } from '../../services/api';
import styles from './AdminPage.module.css';

export function Modk8RunnerSettings() {
  const [settings, setSettings] = useState(null);
  const [maxCost, setMaxCost] = useState('');
  const [key, setKey] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const request = new AbortController();
    getModk8Runner(request.signal).then(result => {
      if (request.signal.aborted) return;
      setSettings(result);
      setMaxCost(result.maxCost ? String(result.maxCost) : '');
    }).catch(failure => {
      if (!request.signal.aborted) setError(failure.status === 404 ? 'Cần cập nhật backend Render để bật trình chạy.' : failure.message);
    });
    return () => request.abort();
  }, []);

  async function changeSettings(pair) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const result = pair ? await pairModk8Runner(Number(maxCost)) : await disableModk8Runner();
      setSettings({ enabled: result.enabled, maxCost: result.maxCost });
      setKey(result.key || '');
      if (!pair) setNotice('Đã thu hồi mã kết nối.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  async function copyKey() {
    try {
      await navigator.clipboard.writeText(key);
      setNotice('Đã sao chép mã kết nối.');
    } catch {
      setError('Chưa sao chép được mã. Hãy thử lại.');
    }
  }

  return (
    <section className={`${styles.settingsCard} ${styles.eventModePanel}`} aria-labelledby="modk8-runner-title">
      <h3 id="modk8-runner-title" className={styles.subTitle}>Tự gửi đơn MODK8</h3>
      <p className={styles.settingsHint}>Trình chạy dùng số dư MODK8 của tài khoản bạn đăng nhập. Mỗi đơn có hạn mức bạn đặt và tối đa bằng số tiền khách đã trả.</p>
      {settings && (
        <form onSubmit={event => { event.preventDefault(); changeSettings(true); }}>
          <div className={styles.settingsRow}>
            <label htmlFor="modk8-cost">Hạn mức mỗi đơn (đ)</label>
            <input id="modk8-cost" value={maxCost} onChange={event => setMaxCost(event.target.value)} type="number" min="1" step="1" required disabled={busy} />
          </div>
          <div className={styles.modk8Actions}>
            <button type="submit" className={styles.actionBtn} disabled={busy}>{settings.enabled ? 'Cấp lại mã kết nối' : 'Tạo mã kết nối'}</button>
            {settings.enabled && <button type="button" className={styles.refreshBtn} disabled={busy} onClick={() => changeSettings(false)}>Tắt tự gửi</button>}
            {key && <button type="button" className={styles.refreshBtn} onClick={copyKey}>Sao chép mã kết nối</button>}
          </div>
        </form>
      )}
      {settings?.enabled && (
        <p className={styles.settingsHint}>
          Chạy <code>npm --prefix backend run modk8:runner -- --submit</code> trên máy của bạn bằng mã kết nối, rồi đăng nhập MODK8 trong cửa sổ mới.
        </p>
      )}
      {error && <p className={styles.eventModeNotice} role="alert">{error}</p>}
      {notice && <p className={styles.eventModeNotice} role="status">{notice}</p>}
    </section>
  );
}
