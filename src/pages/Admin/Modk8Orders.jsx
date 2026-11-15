import { useCallback, useEffect, useState } from 'react';
import { listModk8Orders, updateModk8Order } from '../../services/api';
import styles from './AdminPage.module.css';

const MODK8_URL = 'https://modk8.top/chung-suc';
const formatTickets = (tickets) => tickets.toLocaleString('vi-VN');

function Modk8OrderCard({ order, busy, onUpdate, onNotice }) {
  const [tickets, setTickets] = useState('');
  const stopping = order.status === 'provider_stopping';
  const started = order.status === 'provider_processing' || stopping;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(order.code);
      onNotice('Đã sao chép mã mời.');
    } catch {
      onNotice('Hãy chọn và sao chép mã mời hiển thị trên thẻ đơn.');
    }
  }

  return (
    <article className={styles.settingsCard}>
      <div className={styles.settingsCardHeader}>
        <h3 className={styles.pkgName}>{order.packageName}</h3>
        <span className={styles.statusBadge}>{stopping ? 'Chờ chốt dừng' : started ? 'Đang xử lý' : 'Chờ gửi'}</span>
      </div>
      <div className={styles.modk8Details}>
        <div className={styles.timeCell}>Đơn #{order.id}</div>
        <div>Mã mời <code className={styles.code}>{order.code}</code></div>
        <div>Đã có <strong>{formatTickets(order.done)}/{formatTickets(order.target)}</strong> vé · Còn thiếu <strong>{formatTickets(order.remaining)}</strong> vé</div>
        {!stopping && <div>Gói gợi ý <strong>{order.suggestion}</strong></div>}
      </div>
      {started ? (
        <>
          <div className={styles.modk8Actions}>
            {!stopping && <button className={styles.refreshBtn} type="button" onClick={copyCode} disabled={!order.code}>Sao chép mã mời</button>}
            <a className={`${styles.refreshBtn} ${styles.modk8Link}`} href={MODK8_URL} target="_blank" rel="noopener noreferrer">Mở MODK8</a>
          </div>
          {stopping && <p className={styles.settingsHint}>Đối chiếu lượt đã gửi bên MODK8 rồi nhập tổng số vé thực nhận để chốt dừng. Nhập 0 nếu chưa gửi mã.</p>}
          <form onSubmit={event => {
            event.preventDefault();
            if (!busy && tickets !== '') onUpdate(order.id, { action: stopping ? 'finish_stop' : 'progress', tickets: Number(tickets) });
          }}>
            <div className={styles.settingsRow}>
              <label htmlFor={`modk8-tickets-${order.id}`}>Tổng vé MODK8 đã trả</label>
              <input id={`modk8-tickets-${order.id}`} type="number" inputMode="numeric" min={order.deliveredTickets}
                step="1" required value={tickets} placeholder={String(order.deliveredTickets)}
                onChange={event => setTickets(event.target.value)} disabled={busy} />
            </div>
            <button type="submit" className={styles.actionBtn} disabled={busy || tickets === ''}>{stopping ? 'Chốt dừng' : 'Ghi nhận tiến độ'}</button>
          </form>
        </>
      ) : (
        <button type="button" className={styles.actionBtn} disabled={busy} onClick={() => onUpdate(order.id, { action: 'start' })}>
          Bắt đầu xử lý
        </button>
      )}
    </article>
  );
}

export function Modk8Orders() {
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (signal) => {
    setLoading(true);
    setError('');
    try {
      const data = await listModk8Orders(signal);
      if (!signal?.aborted) setOrders(data.orders);
    } catch (failure) {
      if (!signal?.aborted) setError(failure.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function update(id, changes) {
    if (updating) return;
    setUpdating(true);
    setError('');
    setNotice('');
    try {
      const { order } = await updateModk8Order(id, changes);
      const completed = order.status === 'completed';
      const stopped = order.status === 'stopped';
      setOrders(previous => completed || stopped ? previous.filter(item => item.id !== id) : previous.map(item => item.id === id ? order : item));
      if (stopped) setNotice('Đã ghi nhận số vé và dừng đơn.');
      if (changes.action === 'progress') setNotice(completed ? 'Đã giao đủ vé và hoàn thành đơn.' : 'Đã cập nhật số vé cho khách.');
    } catch (failure) {
      setError(failure.message);
    } finally {
      setUpdating(false);
    }
  }

  return (
    <section aria-busy={loading || updating}>
      <h2 className={styles.sectionTitle}>Đơn MODK8</h2>
      <p className={styles.settingsHint}>Khi kho hết acc sẵn sàng, đơn còn thiếu vé sẽ vào đây. Đối chiếu mã trong lịch sử MODK8 trước khi gửi và nhập tổng vé MODK8 báo đã trả để cập nhật cho khách.</p>
      <button type="button" className={styles.refreshBtn} disabled={loading || updating} onClick={() => load()}>
        {loading ? 'Đang tải…' : 'Tải lại'}
      </button>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!loading && !error && orders.length === 0 && <p>Hiện không có đơn chờ MODK8.</p>}
      <div className={styles.settingsCards}>
        {orders.map(order => <Modk8OrderCard key={order.id} order={order} busy={loading || updating} onUpdate={update} onNotice={setNotice} />)}
      </div>
    </section>
  );
}
