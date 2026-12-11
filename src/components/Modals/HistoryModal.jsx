import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { X, History, CheckCircle2, CircleStop, Loader2, AlertCircle, Copy, Check, Clock, Flame, QrCode } from 'lucide-react';
import styles from './HistoryModal.module.css';

const processingStatuses = ['queued', 'processing', 'partial', 'awaiting_stock', 'awaiting_provider', 'provider_processing', 'stopping', 'provider_stopping'];

export const HistoryModal = () => {
  const { activeModal, closeModal, openModal, user, orderHistory, openCheckout, addToast } = useApp();
  const [filter, setFilter] = useState('all'); // 'all' | 'processing' | 'completed'
  const [copiedId, setCopiedId] = useState(null);

  if (activeModal !== 'history') return null;

  const filteredOrders = orderHistory.filter((ord) => {
    if (filter === 'all') return true;
    if (filter === 'processing') return processingStatuses.includes(ord.status);
    return ord.status === filter;
  });

  const handleCopyCode = (code, id) => {
    navigator.clipboard.writeText(code);
    setCopiedId(id);
    addToast('Đã sao chép mã', code, 'info');
    setTimeout(() => setCopiedId(null), 2000);
  };

  return (
    <div className={styles.overlay} onClick={closeModal}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Close */}
        <button className={styles.closeBtn} onClick={closeModal} aria-label="Close modal">
          <X size={20} />
        </button>

        {/* Header */}
        <div className={styles.header}>
          <div className={styles.titleBox}>
            <History size={20} className={styles.titleIcon} />
            <h3 className={styles.title}>Đơn hàng của tôi</h3>
          </div>
          <span className={styles.totalOrdersCount}>{orderHistory.length} đơn hàng</span>
        </div>

        {/* Filters */}
        <div className={styles.filterTabs}>
          <button
            className={`${styles.filterBtn} ${filter === 'all' ? styles.filterActive : ''}`}
            onClick={() => setFilter('all')}
          >
            Tất Cả ({orderHistory.length})
          </button>
          <button
            className={`${styles.filterBtn} ${filter === 'processing' ? styles.filterActive : ''}`}
            onClick={() => setFilter('processing')}
          >
            Đang xử lý ({orderHistory.filter((o) => processingStatuses.includes(o.status)).length})
          </button>
          <button
            className={`${styles.filterBtn} ${filter === 'completed' ? styles.filterActive : ''}`}
            onClick={() => setFilter('completed')}
          >
            Hoàn Thành ({orderHistory.filter((o) => o.status === 'completed').length})
          </button>
          {(filter === 'awaiting_payment' || orderHistory.some(order => order.status === 'awaiting_payment')) && (
            <button
              className={`${styles.filterBtn} ${filter === 'awaiting_payment' ? styles.filterActive : ''}`}
              onClick={() => setFilter('awaiting_payment')}
            >
              Chờ thanh toán ({orderHistory.filter(order => order.status === 'awaiting_payment').length})
            </button>
          )}
        </div>

        {/* Orders List */}
        <div className={styles.ordersList}>
          {!user?.uid ? (
            <div className={styles.emptyState}>
              <AlertCircle size={36} className={styles.emptyIcon} />
              <p>Vui lòng đăng nhập Google để xem lịch sử đơn hàng của bạn.</p>
              <button
                type="button"
                className={styles.loginPromptBtn}
                onClick={() => openModal('login')}
              >
                Đăng nhập Google
              </button>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className={styles.emptyState}>
              <AlertCircle size={36} className={styles.emptyIcon} />
              <p>Chưa có đơn hàng nào trong mục này</p>
            </div>
          ) : (
            filteredOrders.map((ord) => (
              <div key={ord.id} className={styles.orderCard}>
                <div className={styles.cardTop}>
                  <div className={styles.orderIdGroup}>
                    <span className={styles.orderId}>#{ord.id}</span>
                    <span className={styles.packageName}>
                      <Flame size={13} className={styles.flameIcon} />
                      {ord.packageName}
                    </span>
                  </div>

                  <span
                    className={`${styles.statusBadge} ${
                      ['completed', 'submitted'].includes(ord.status)
                        ? styles.statusSuccess
                        : processingStatuses.includes(ord.status) || ord.status === 'awaiting_payment'
                        ? styles.statusProcess
                        : ord.status === 'stopped' ? styles.statusStopped
                        : styles.statusFail
                    }`}
                  >
                    {['completed', 'submitted'].includes(ord.status) ? (
                      <CheckCircle2 size={12} />
                    ) : ord.status === 'awaiting_payment' ? (
                      <Clock size={12} />
                    ) : ord.status === 'stopped' ? (
                      <CircleStop size={12} />
                    ) : (
                      <Loader2 size={12} className={styles.spinIcon} />
                    )}
                    {ord.statusText || (ord.status === 'completed' ? 'Hoàn thành' : 'Đang xử lý')}
                  </span>
                </div>

                {/* Progress Bar */}
                {!['awaiting_payment', 'submitted'].includes(ord.status) && <div className={styles.progressSection}>
                  <div className={styles.progressBarWrapper}>
                    <div
                      className={styles.progressBarFill}
                      style={{ width: `${ord.progress ?? 0}%` }}
                    />
                  </div>
                  <div className={styles.progressInfo}>
                    <span>Tiến độ hoàn thành</span>
                    <strong>{ord.progress ?? 0}%</strong>
                  </div>
                </div>}

                {/* Friend Code & Details */}
                <div className={styles.cardBottom}>
                  <div className={styles.codeBox}>
                    <span className={styles.codeLabel}>Mã Mời:</span>
                    <span className={styles.codeText}>{ord.friendCode || `${ord.chungSucCodes?.length || 0} mã`}</span>
                    {ord.friendCode && <button
                      className={styles.copyBtn}
                      onClick={() => handleCopyCode(ord.friendCode, ord.id)}
                      title="Sao chép"
                    >
                      {copiedId === ord.id ? <Check size={13} color="#22c55e" /> : <Copy size={13} />}
                    </button>}
                  </div>

                  <div className={styles.priceDateBox}>
                    <span className={styles.biTag}>{ord.status === 'stopped' ? `${ord.biDone.toLocaleString('vi-VN')} vé đã giao` : `+${ord.bi} Vé nhảy`}</span>
                    <span className={styles.amountTag}>
                      {ord.amount?.toLocaleString('vi-VN')}đ
                    </span>
                    <span className={styles.dateTag}>
                      <Clock size={11} /> {ord.createdAtText}
                    </span>
                  </div>
                </div>
                {ord.payment && (
                  <button type="button" className={styles.paymentLink} onClick={() => openCheckout(ord)}>
                    <QrCode size={16} />
                    {ord.paymentStatus === 'paid' ? 'Đã thanh toán · Xem chi tiết' : 'Xem thanh toán'}
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
