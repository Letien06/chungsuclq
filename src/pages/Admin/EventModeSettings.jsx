import { useCallback, useEffect, useState } from 'react';
import { Pause, Boxes, ArrowUpRight } from 'lucide-react';
import { getEventMode, updateEventMode } from '../../services/api';
import styles from './AdminPage.module.css';

const modes = [
  { id: 'paused', label: 'Dừng nhận đơn', detail: 'Khóa đặt đơn mới cho sự kiện.', icon: Pause },
  { id: 'qvtool', label: 'Chạy qua kho acc', detail: 'Dùng acc trong kho qua AOV/QVTool. Hết acc thì đơn chờ bổ sung.', icon: Boxes },
  { id: 'modk8', label: 'Chạy qua MODK8', detail: 'Chuyển đơn đã thanh toán vào mục Đơn MODK8 để gửi mã.', icon: ArrowUpRight },
];

export function EventModeSettings() {
  const [mode, setMode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const result = await getEventMode(signal);
      if (!signal?.aborted) setMode(result.mode);
    } catch (failure) {
      if (!signal?.aborted) {
        setError(failure.status === 404 ? 'Render cần chạy bản backend mới để lưu cấu hình.' : failure.message);
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const request = new AbortController();
    load(request.signal);
    return () => request.abort();
  }, [load]);

  async function chooseMode(nextMode) {
    if (saving || nextMode === mode) return;
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const result = await updateEventMode(nextMode);
      setMode(result.mode);
      setNotice('Đã lưu chế độ cho đơn mới.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setSaving(false);
    }
  }

  const selected = modes.find(option => option.id === mode);

  return (
    <section className={`${styles.settingsCard} ${styles.eventModePanel}`} aria-labelledby="event-mode-title" aria-busy={loading || saving}>
      <h2 id="event-mode-title" className={styles.subTitle}>Cấu hình chạy sự kiện</h2>
      <p className={styles.settingsHint} role="status">
        {loading ? 'Đang tải chế độ…' : selected ? `Đang áp dụng “${selected.label}”.` :
          mode === 'auto' ? 'Đang ưu tiên kho acc và chuyển MODK8 khi hết kho.' : 'Chưa đọc được chế độ hiện tại.'}
      </p>
      <div className={styles.eventModeOptions}>
        {modes.map(({ id, label, detail, icon: Icon }) => (
          <button key={id} type="button" className={styles.eventModeButton} aria-pressed={mode === id}
            disabled={loading || saving || !mode} onClick={() => chooseMode(id)}>
            <Icon size={17} aria-hidden="true" />
            <strong>{label}</strong>
            <span>{detail}</span>
          </button>
        ))}
      </div>
      {error && <p className={styles.eventModeNotice} role="alert">{error}</p>}
      {error && !mode && <button className={styles.refreshBtn} type="button" disabled={loading} onClick={() => load()}>Thử lại</button>}
      {notice && <p className={styles.eventModeNotice} role="status">{notice}</p>}
    </section>
  );
}
