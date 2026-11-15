import React, { useCallback, useEffect, useRef, useState } from 'react';
import { listPaymentTransactions } from '../../services/api';
import styles from './AdminPage.module.css';

const reasons = {
  event_paused: 'Chuyển khoản khi sự kiện tạm dừng nhận đơn',
  amount_mismatch: 'Sai số tiền',
  missing_or_ambiguous_code: 'Thiếu mã hoặc có nhiều mã',
  order_not_found: 'Không tìm thấy đơn',
  wrong_recipient: 'Sai tài khoản nhận',
  wrong_order_recipient: 'Sai tài khoản trên đơn',
  order_already_paid: 'Đơn đã có giao dịch khớp',
  wrong_payment_method: 'Đơn dùng phương thức khác',
  order_not_payable: 'Đơn không còn chờ thanh toán',
  topup_not_found: 'Không tìm thấy khoản nạp',
  topup_already_credited: 'Khoản nạp đã được cộng trước đó',
  topup_not_payable: 'Khoản nạp không còn chờ chuyển khoản',
  invalid_wallet_balance: 'Số dư hiện tại cần kiểm tra',
  not_incoming: 'Giao dịch không phải tiền vào',
};

const formatMoney = amount => amount == null ? '—' : `${amount.toLocaleString('vi-VN')}đ`;

export function PaymentTransactions() {
  const [transactions, setTransactions] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const request = useRef({ id: 0 });

  const load = useCallback(async (cursor) => {
    const state = request.current;
    const id = ++state.id;
    setLoading(true);
    setError('');
    try {
      const result = await listPaymentTransactions(cursor);
      if (id !== state.id) return;
      setTransactions(previous => cursor ? [...previous, ...result.transactions] : result.transactions);
      setNextCursor(result.nextCursor);
    } catch {
      if (id === state.id) setError('Không tải được giao dịch SePay. Hãy thử tải lại.');
    } finally {
      if (id === state.id) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const state = request.current;
    load();
    return () => { state.id++; };
  }, [load]);

  return (
    <section>
      <h2 className={styles.sectionTitle}>Giao dịch SePay</h2>
      <p className={styles.settingsHint}>Đối chiếu số tiền, mã chuyển khoản và mã giao dịch với lịch sử gửi trên SePay.</p>
      <button type="button" className={styles.actionBtn} disabled={loading} onClick={() => load()}>Tải lại</button>
      {error && <p role="alert">{error}</p>}
      <div className={styles.tableWrapper} aria-busy={loading}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Giao dịch / thời gian</th>
              <th>Đơn hoặc khoản nạp</th>
              <th>Thực nhận</th>
              <th>Phải trả</th>
              <th>Đối soát</th>
            </tr>
          </thead>
          <tbody>
            {transactions.length === 0 ? (
              <tr>
                <td colSpan={5} className={styles.emptyRow}>{loading ? 'Đang tải giao dịch…' : 'Chưa có giao dịch SePay'}</td>
              </tr>
            ) : transactions.map(transfer => (
              <tr key={transfer.id}>
                <td>
                  <strong>#{transfer.transactionId}</strong> {transfer.gateway} · {transfer.accountNumber?.slice(-4)}
                  <div className={styles.timeCell}>{transfer.transactionDate || '—'}</div>
                  {transfer.referenceCode && <div className={styles.sepayContent}>{transfer.referenceCode}</div>}
                </td>
                <td>
                  {transfer.orderId && <div className={styles.orderId}>#{transfer.orderId}</div>}
                  {transfer.kind === 'wallet_topup' && (
                    <>
                      <div>Nạp số dư{transfer.topUpId ? ` #${transfer.topUpId}` : ''}</div>
                      {transfer.userEmail && <div className={styles.sepayContent}>{transfer.userEmail}</div>}
                    </>
                  )}
                  <div className={styles.sepayContent}>{transfer.content || transfer.code || '—'}</div>
                </td>
                <td>{formatMoney(transfer.amount)}</td>
                <td>{formatMoney(transfer.expectedAmount)}</td>
                <td>
                  <span className={styles.statusBadge} style={{ background: transfer.status === 'matched' ? '#057552' : '#8a4e18' }}>
                    {transfer.status !== 'matched' ? 'Chờ đối soát' : transfer.kind === 'wallet_topup' ? 'Đã cộng số dư' : 'Đã khớp'}
                  </span>
                  {transfer.reason && <div className={styles.timeCell}>{reasons[transfer.reason] || transfer.reason}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {nextCursor && (
        <button type="button" className={styles.actionBtn} disabled={loading} onClick={() => load(nextCursor)}>Xem giao dịch cũ hơn</button>
      )}
    </section>
  );
}
