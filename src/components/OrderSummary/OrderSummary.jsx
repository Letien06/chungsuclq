import React from 'react';
import { useApp } from '../../context/AppContext';
import { QuantitySelector } from '../QuantitySelector/QuantitySelector';
import { CreditCard, ShoppingCart, Zap, AlertCircle, QrCode } from 'lucide-react';
import styles from './OrderSummary.module.css';

export const OrderSummary = () => {
  const {
    user,
    currentPackage,
    effectiveQty,
    totalPrice,
    totalBi,
    sepayAvailable,
    isSubmitting,
    handleOrderSubmit,
    openModal
  } = useApp();

  const signedIn = Boolean(user?.uid);
  const isBalanceEnough = signedIn && user.balance >= totalPrice;
  const showSepay = signedIn && sepayAvailable && totalPrice > 0;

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
          <span className={styles.value}>{effectiveQty} Gói</span>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.label}>Vé nhảy/Gói:</span>
          <span className={styles.biValue}>{currentPackage.bi} Vé nhảy</span>
        </div>

        <div className={styles.detailRow}>
          <span className={styles.label}>Giá/Gói:</span>
          <span className={styles.priceValue}>{currentPackage.price.toLocaleString('vi-VN')}đ</span>
        </div>


        <div className={styles.detailRow}>
          <span className={styles.label}>Tổng Vé nhảy nhận được:</span>
          <span className={styles.totalBiValue}>⚡ {totalBi.toLocaleString('vi-VN')} Vé nhảy</span>
        </div>
      </div>

      <div className={styles.divider} />

      {/* Total Section */}
      <div className={styles.totalRow}>
        <span className={styles.totalLabel}>Tổng Tiền:</span>
        <span className={styles.totalAmount}>{totalPrice.toLocaleString('vi-VN')}đ</span>
      </div>

      {signedIn && (
        <div className={styles.balanceStatus}>
          <span>Số dư hiện tại: <strong>{user.balance.toLocaleString('vi-VN')}đ</strong></span>
          {!isBalanceEnough && !showSepay && (
            <button className={styles.inlineTopup} onClick={() => openModal('topup')}>
              + Nạp thêm
            </button>
          )}
        </div>
      )}

      <div className={styles.checkoutActions}>
        {showSepay && (
          <button type="button" className={styles.ctaButton} disabled={isSubmitting} onClick={() => handleOrderSubmit('sepay')}>
            <QrCode size={18} />
            {isSubmitting ? 'Đang tạo đơn…' : 'Chuyển khoản qua SePay'}
          </button>
        )}
        {!signedIn ? (
          <button type="button" className={styles.ctaButton} onClick={() => openModal('login')}>
            <ShoppingCart size={18} />
            Đăng nhập để mua
          </button>
        ) : isBalanceEnough ? (
          <button
            type="button"
            className={`${styles.ctaButton} ${showSepay ? styles.walletButton : styles.payNowBtn}`}
            disabled={isSubmitting}
            onClick={() => handleOrderSubmit('balance')}
          >
            <Zap size={18} />
            {isSubmitting ? 'Đang gửi đơn…' : totalPrice === 0 ? 'Đặt gói miễn phí' : 'Thanh toán bằng số dư'}
          </button>
        ) : !showSepay && (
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
