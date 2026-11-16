import { useCallback, useEffect, useRef, useState } from 'react';
import { exportAccountInventory, listAccountInventory } from '../../services/api';
import styles from './AdminPage.module.css';

export function AccountInventory() {
  const [accounts, setAccounts] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const listRequest = useRef(null);
  const exportRequest = useRef(null);

  const load = useCallback(async (cursor) => {
    listRequest.current?.abort();
    const request = new AbortController();
    listRequest.current = request;
    setLoading(true);
    setError('');
    try {
      const result = await listAccountInventory(cursor, request.signal);
      if (request.signal.aborted) return;
      setAccounts(previous => cursor ? [...previous, ...result.accounts] : result.accounts);
      setNextCursor(result.nextCursor);
      setLoaded(true);
    } catch (failure) {
      if (!request.signal.aborted) {
        setError(failure.status === 404 ? 'Cần cập nhật Render để tải danh sách kho ACC.' : failure.message);
      }
    } finally {
      if (!request.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    return () => {
      listRequest.current?.abort();
      exportRequest.current?.abort();
    };
  }, [load]);

  async function download() {
    if (exportRequest.current) return;
    const request = new AbortController();
    exportRequest.current = request;
    setExporting(true);
    setError('');
    try {
      const file = await exportAccountInventory(request.signal);
      if (request.signal.aborted) return;
      if (!file.type.startsWith('text/plain')) throw new Error('Định dạng file tải về chưa hợp lệ.');
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'danh-sach-kho-acc.txt';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (failure) {
      if (!request.signal.aborted) setError(failure.message || 'Chưa tải được file TXT.');
    } finally {
      exportRequest.current = null;
      if (!request.signal.aborted) setExporting(false);
    }
  }

  return (
    <section className={styles.accountInventory} aria-labelledby="account-inventory-title">
      <div className={styles.accountInventoryHeader}>
        <h2 id="account-inventory-title" className={styles.sectionTitle}>Danh sách kho ACC</h2>
        <div className={styles.modk8Actions}>
          <button className={styles.refreshBtn} type="button" disabled={loading} onClick={() => load()}>Tải lại</button>
          <button className={styles.refreshBtn} type="button" disabled={!loaded || exporting} onClick={download}>
            {exporting ? 'Đang tải file…' : 'Tải toàn bộ TXT'}
          </button>
        </div>
      </div>
      <p className={styles.settingsHint}>File TXT gồm tên đăng nhập và trạng thái của toàn bộ kho.</p>
      {error && <p className={styles.eventModeNotice} role="alert">{error}</p>}
      <div className={styles.tableWrapper} aria-busy={loading}>
        <table className={styles.table}>
          <thead><tr><th>Tên đăng nhập</th><th>Mật khẩu</th><th>Trạng thái</th></tr></thead>
          <tbody>
            {accounts.map(account => (
              <tr key={account.id}>
                <td className={`${styles.code} ${styles.accountUsername}`}>{account.username || '—'}</td>
                <td><span aria-label="Mật khẩu đã che">••••••••</span></td>
                <td>{account.status}</td>
              </tr>
            ))}
            {accounts.length === 0 && (
              <tr><td className={styles.emptyRow} colSpan={3}>
                {loading ? 'Đang tải danh sách…' : loaded ? 'Kho ACC trống.' : 'Danh sách chưa sẵn sàng.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      {nextCursor && <button className={styles.refreshBtn} type="button" disabled={loading} onClick={() => load(nextCursor)}>
        {loading ? 'Đang tải…' : 'Xem thêm'}
      </button>}
    </section>
  );
}
