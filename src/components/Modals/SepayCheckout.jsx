import React, { useEffect, useRef, useState } from 'react';
import { Check, CheckCircle2, Clock, Copy, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getOrderStatus } from '../../services/api';
import styles from './SepayCheckout.module.css';

const money = (amount) => `${Number(amount).toLocaleString('vi-VN')}đ`;
const activeOrders = new Set(['awaiting_payment', 'queued', 'processing']);

function CheckoutDialog({ order, orderingPaused, updateOrder, closeModal, openHistory }) {
  const dialogRef = useRef(null);
  const [lastCopied, setLastCopied] = useState(null);
  const [qrFailed, setQrFailed] = useState(false);
  const [statusError, setStatusError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const { payment, paymentStatus, id } = order;
  const paid = paymentStatus === 'paid';
  const pendingReview = paymentStatus === 'pending_review';
  const paused = orderingPaused || order.orderingPaused;
  const showTransfer = !paid && !pendingReview && !paused;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog?.open) dialog?.showModal();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function poll() {
      try {
        const next = await getOrderStatus(id, controller.signal);
        if (controller.signal.aborted) return;
        updateOrder(next);
        setStatusError('');
        if (activeOrders.has(next.status)) timer = setTimeout(poll, 8000);
      } catch {
        if (controller.signal.aborted) return;
        setStatusError('Chưa cập nhật được trạng thái. Vui lòng thử lại.');
        timer = setTimeout(poll, 15000);
      }
    }
    poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, refresh, updateOrder]);

  const copy = async (field, text) => {
    try {
      await navigator.clipboard.writeText(text);
      setLastCopied(field);
    } catch {
      setLastCopied('error');
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="sepay-title"
      onCancel={(event) => { event.preventDefault(); closeModal(); }}
    >
      <div className={styles.header}>
        <div>
          <h2 id="sepay-title">Thanh toán chuyển khoản</h2>
          <p>Đơn #{id}</p>
        </div>
        <button type="button" className={styles.iconButton} aria-label="Đóng thanh toán" onClick={closeModal}>
          <X size={20} />
        </button>
      </div>

      <div className={styles.order}>
        <div>
          <strong>{order.packageName}</strong>
          <p>{order.quantity} gói · {order.bi.toLocaleString('vi-VN')} vé nhảy</p>
          <p>Mã mời {order.friendCode || `· ${order.chungSucCodes?.length || order.quantity} mã`}</p>
        </div>
        <strong className={styles.amount}>{money(order.amount)}</strong>
      </div>
      <div className={paid ? styles.paid : styles.waiting} role="status">
        {paid ? <CheckCircle2 size={18} /> : <Clock size={18} />}
        <span>
          <strong>{paid ? 'Đã thanh toán' : pendingReview ? 'Chờ đối soát' : paused ? 'Tạm dừng nhận thanh toán' : 'Chờ chuyển khoản'}</strong>
          {paid && <span className={styles.statusDetail}>{order.statusText}</span>}
        </span>
      </div>

      {showTransfer && (
        <>
          <div className={styles.transfer}>
            {qrFailed ? (
              <p className={styles.muted}>Không tải được QR. Bạn có thể chuyển bằng thông tin bên cạnh.</p>
            ) : (
              <img
                className={styles.qr}
                src={payment.qrUrl}
                width={176}
                height={176}
                alt="VietQR chuyển khoản cho đơn hàng"
                onError={() => setQrFailed(true)}
              />
            )}
            <dl className={styles.details}>
              <div>
                <dt>{payment.bankName}</dt>
                <dd>{payment.accountName}</dd>
              </div>
              {[
                ['account', 'Số tài khoản', payment.accountNumber, payment.accountNumber],
                ['amount', 'Số tiền', money(order.amount), String(order.amount)],
                ['code', 'Nội dung chuyển khoản', payment.code, payment.code],
              ].map(([field, label, display, text]) => (
                <div key={field}>
                  <dt>{label}</dt>
                  <dd className={styles.copyRow}>
                    <span>{display}</span>
                    <button
                      type="button"
                      className={styles.iconButton}
                      aria-label={`Sao chép ${label.toLowerCase()}`}
                      onClick={() => copy(field, text)}
                    >
                      {lastCopied === field ? <Check size={16} /> : <Copy size={16} />}
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <p className={styles.muted}>Kiểm tra đúng số tiền và giữ nguyên nội dung trước khi chuyển. Bạn có thể mở lại QR trong lịch sử đơn hàng.</p>
        </>
      )}
      {pendingReview && (
        <p className={styles.muted}>
          {order.paymentReviewReason === 'event_paused' ? 'Khoản chuyển được ghi nhận trong lúc tạm dừng.' : 'Số tiền nhận được chưa khớp.'}
          {' '}Hãy gửi mã đơn và biên lai cho hỗ trợ để đối soát.
        </p>
      )}
      {lastCopied === 'error' && <p className={styles.muted} role="status">Hãy chọn và sao chép thông tin thủ công.</p>}
      {statusError && <p className={styles.muted} role="status">{statusError}</p>}
      <div className={styles.actions}>
        <button type="button" onClick={() => setRefresh(count => count + 1)}>Cập nhật trạng thái</button>
        <button type="button" onClick={openHistory}>Lịch sử đơn hàng</button>
      </div>
    </dialog>
  );
}

export function SepayCheckout() {
  const { activeModal, checkoutOrder, orderingPaused, updateOrder, closeModal, openModal } = useApp();
  if (activeModal !== 'sepay' || !checkoutOrder?.payment) return null;
  return (
    <CheckoutDialog
      key={checkoutOrder.id}
      order={checkoutOrder}
      orderingPaused={orderingPaused}
      updateOrder={updateOrder}
      closeModal={closeModal}
      openHistory={() => openModal('history')}
    />
  );
}
