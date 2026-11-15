import React from 'react';
import { useApp } from '../../context/AppContext';
import { QuantitySelector } from '../QuantitySelector/QuantitySelector';
import { CreditCard, ShoppingCart, Zap, AlertCircle } from 'lucide-react';
import styles from './OrderSummary.module.css';

export const OrderSummary = () => {
  const {
    user,
    currentPackage,
    packageLoadState,
    orderingPaused,
    effectiveQty,
    customTickets,
    validTicketCount,
    unitTickets,
    unitPrice,
    totalPrice,
    totalBi,
    isSubmitting,
    handleOrderSubmit,
    openModal
  } = useApp();
  const validOrder = !customTickets || validTicketCount;

  const signedIn = Boolean(user?.uid);
  const isBalanceEnough = signedIn && user.balance >= totalPrice;
  if (!currentPackage) {
    const loading = packageLoadState === 'loading' || packageLoadState === 'slow';
    return (
      <div className={styles.summaryCard}>
        <div className={styles.header}>
          <CreditCard size={18} className={styles.headerIcon} />
          <h3 className={styles.headerTitle}>THÔNG TIN THANH TOÁN</h3>
        </div>
        <button type="button" className={styles.ctaButton} disabled>
          {orderingPaused ? 'Tạm dừng đặt đơn' : loading ? 'Đang tải gói…' : 'Chưa thể đặt đơn'}
        </button>
      </div>
    );
  }

  return (
    <div className={styles.summaryCard}>
      {/* Header */}
      <div className={styles.header}>
        <CreditCard size={18} className={styles.headerIcon} />
        <h3 className={styles.headerTitle}>THÔNG TIN THANH TOÁN</h3>
      </div>

      <div className={styles.quantityInline}>
        <QuantitySelector compact />
      </div>

      {/* Details List */}
      <div className={styles.detailsList}>
        <div className={styles.detailRow}>
          <span className={styles.label}>Dịch Vụ:</span>
          <span className={styles.value}>Chung Sức Liên Quân</span>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.label}>Gói:</span>
          <span className={`${styles.value} ${styles.packageNameHighlight}`}>
            {currentPackage.name}
          </span>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.label}>Số Lượng:</span>
          <span className={styles.value}>{effectiveQty} {customTickets ? 'mã' : 'gói'}</span>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.label}>{customTickets ? 'Vé nhảy/mã:' : 'Vé nhảy/gói:'}</span>
          <span className={styles.biValue}>{validOrder ? `${unitTickets.toLocaleString('vi-VN')} vé` : '—'}</span>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.label}>{customTickets ? 'Giá/mã:' : 'Giá/gói:'}</span>
          <span className={styles.priceValue}>{validOrder ? `${unitPrice.toLocaleString('vi-VN')}đ` : '—'}</span>
        </div>


        <div className={styles.detailRow}>
          <span className={styles.label}>Tổng Vé nhảy nhận được:</span>
          <span className={styles.totalBiValue}>{validOrder ? `${totalBi.toLocaleString('vi-VN')} vé` : '—'}</span>
        </div>
      </div>

      <div className={styles.divider} />

      {/* Total Section */}
      <div className={styles.totalRow}>
        <span className={styles.totalLabel}>Tổng Tiền:</span>
        <span className={styles.totalAmount}>{validOrder ? `${totalPrice.toLocaleString('vi-VN')}đ` : '—'}</span>
      </div>

      {signedIn && (
        <div className={styles.balanceStatus}>
          <span>Số dư hiện tại: <strong>{user.balance.toLocaleString('vi-VN')}đ</strong></span>
        </div>
      )}

      <div className={styles.checkoutActions}>
        {orderingPaused ? (
          <button type="button" className={styles.ctaButton} disabled>Tạm dừng đặt đơn</button>
        ) : !validOrder ? (
          <button type="button" className={styles.ctaButton} disabled>Nhập số vé hợp lệ</button>
        ) : !signedIn ? (
          <button type="button" className={styles.ctaButton} onClick={() => openModal('login')}>
            <ShoppingCart size={18} />
            Đăng nhập để mua
          </button>
        ) : isBalanceEnough ? (
          <button
            type="button"
            className={`${styles.ctaButton} ${styles.payNowBtn}`}
            disabled={isSubmitting}
            onClick={handleOrderSubmit}
          >
            <Zap size={18} />
            {isSubmitting ? 'Đang gửi đơn…' : totalPrice === 0 ? 'Đặt gói miễn phí' : 'Thanh toán bằng số dư'}
          </button>
        ) : (
          <button
            type="button"
            className={`${styles.ctaButton} ${styles.needTopupBtn}`}
            disabled={isSubmitting}
            onClick={() => openModal('topup')}
          >
            <AlertCircle size={18} />
            Nạp thêm số dư
          </button>
        )}
      </div>
    </div>
  );
};
