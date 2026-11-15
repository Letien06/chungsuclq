import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { buildVietQrUrl } from '../../utils/vietqr';
import { X, QrCode, Smartphone, CreditCard, Copy, Check } from 'lucide-react';
import styles from './TopUpModal.module.css';

export const TopUpModal = () => {
  const { activeModal, closeModal, openModal, user, addToast, paymentInfo } = useApp();
  const [method, setMethod] = useState('bank'); // 'bank' | 'momo'
  const [selectedAmount, setSelectedAmount] = useState(50000);
  const [copiedField, setCopiedField] = useState(null);

  if (activeModal !== 'topup') return null;

  if (!user?.uid || !paymentInfo?.accountNumber || !paymentInfo?.bankCode || !paymentInfo?.accountName) {
    return (
      <div className={styles.overlay} onClick={closeModal}>
        <div className={styles.modal} onClick={event => event.stopPropagation()}>
          <button className={styles.closeBtn} onClick={closeModal} aria-label="Đóng nạp số dư"><X size={20} /></button>
          <h3 className={styles.title}>Nạp số dư</h3>
          {user?.uid
            ? <p>Chưa tải được tài khoản nhận tiền. Hãy tải lại trang hoặc liên hệ hỗ trợ.</p>
            : <button type="button" className={styles.methodBtn} onClick={() => openModal('login')}>Đăng nhập để nạp số dư</button>}
        </div>
      </div>
    );
  }

  const username = user.username;
  const prefix = String(paymentInfo.transferPrefix || 'UNGHO').trim().toUpperCase();
  const transferPrefix = ['NAP', 'CSLQ'].includes(prefix) ? 'UNGHO' : prefix;
  const transferContent = `${transferPrefix} ${String(username).trim().replace(/\s+/g, '')}`;

  const handleCopy = (text, fieldName) => {
    navigator.clipboard.writeText(text);
    setCopiedField(fieldName);
    addToast('Đã sao chép', `Đã sao chép ${fieldName} vào clipboard!`, 'info');
    setTimeout(() => setCopiedField(null), 2500);
  };

  const qrUrl = buildVietQrUrl({
    bankCode: paymentInfo.bankCode,
    accountNumber: paymentInfo.accountNumber,
    amount: selectedAmount,
    description: transferContent,
    accountName: paymentInfo.accountName,
  });

  return (
    <div className={styles.overlay} onClick={closeModal}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        {/* Close */}
        <button className={styles.closeBtn} onClick={closeModal} aria-label="Close modal">
          <X size={20} />
        </button>

        {/* Modal Header */}
        <div className={styles.header}>
          <div className={styles.titleBox}>
            <CreditCard size={20} className={styles.titleIcon} />
            <h3 className={styles.title}>NẠP SỐ DƯ</h3>
          </div>
        </div>

        <p>Số dư được cộng sau khi quản trị viên xác nhận khoản nạp.</p>
        {/* Method Selectors */}
        <div className={styles.methodTabs}>
          <button
            className={`${styles.methodBtn} ${method === 'bank' ? styles.methodActive : ''}`}
            onClick={() => setMethod('bank')}
          >
            <QrCode size={16} />
            <span>Quét Mã QR Ngân Hàng</span>
          </button>

          <button
            className={`${styles.methodBtn} ${method === 'momo' ? styles.methodActive : ''}`}
            onClick={() => setMethod('momo')}
          >
            <Smartphone size={16} />
            <span>Ví MoMo</span>
          </button>

        </div>

        {/* Amount Selector Chips */}
        <div className={styles.amountSection}>
          <span className={styles.amountLabel}>Chọn số tiền nạp:</span>
          <div className={styles.amountGrid}>
            {[20000, 30000, 50000, 100000, 180000, 200000, 500000].map((amt) => (
              <button
                key={amt}
                type="button"
                className={`${styles.amountChip} ${selectedAmount === amt ? styles.amountActive : ''}`}
                onClick={() => setSelectedAmount(amt)}
              >
                {amt.toLocaleString('vi-VN')}đ
              </button>
            ))}
          </div>
        </div>

        {/* Tab 1: VietQR Bank Transfer */}
        {method === 'bank' && (
          <div className={styles.contentBox}>
            <div className={styles.qrSide}>
              <div className={styles.qrWrapper}>
                <img
                  src={qrUrl}
                  alt="VietQR Chuyển Khoản"
                  className={styles.qrImage}
                  onError={(e) => {
                    // fallback placeholder if VietQR img blocked
                    e.target.style.display = 'none';
                  }}
                />
                <span className={styles.qrScanText}>Quét mã bằng App Ngân Hàng bất kỳ</span>
              </div>
            </div>

            <div className={styles.infoSide}>
              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Ngân Hàng:</span>
                <span className={styles.infoVal}>{paymentInfo.bankName}</span>
              </div>

              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Số Tài Khoản:</span>
                <div className={styles.copyRow}>
                  <span className={styles.infoValHighlight}>{paymentInfo.accountNumber}</span>
                  <button
                    className={styles.copyBtn}
                    onClick={() => handleCopy(paymentInfo.accountNumber, 'Số tài khoản')}
                  >
                    {copiedField === 'Số tài khoản' ? <Check size={14} color="#22c55e" /> : <Copy size={14} />}
                  </button>
                </div>
              </div>

              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Chủ Tài Khoản:</span>
                <span className={styles.infoVal}>{paymentInfo.accountName}</span>
              </div>

              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Số Tiền:</span>
                <span className={styles.priceVal}>{selectedAmount.toLocaleString('vi-VN')}đ</span>
              </div>

              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Nội Dung CK:</span>
                <div className={styles.copyRow}>
                  <span className={styles.contentVal}>{transferContent}</span>
                  <button
                    className={styles.copyBtn}
                    onClick={() => handleCopy(transferContent, 'Nội dung chuyển khoản')}
                  >
                    {copiedField === 'Nội dung chuyển khoản' ? <Check size={14} color="#22c55e" /> : <Copy size={14} />}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: MoMo */}
        {method === 'momo' && (
          <div className={styles.contentBox}>
            <div className={styles.infoSide} style={{ width: '100%' }}>
              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Ví Điện Tử:</span>
                <span className={styles.infoVal}>Ví MoMo</span>
              </div>
              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Số Điện Thoại:</span>
                <div className={styles.copyRow}>
                  <span className={styles.infoValHighlight}>{paymentInfo.momoPhone}</span>
                  <button
                    className={styles.copyBtn}
                    onClick={() => handleCopy(paymentInfo.momoPhone, 'SĐT MoMo')}
                  >
                    <Copy size={14} />
                  </button>
                </div>
              </div>
              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Người Nhận:</span>
                <span className={styles.infoVal}>{paymentInfo.momoName}</span>
              </div>
              <div className={styles.bankInfoItem}>
                <span className={styles.infoKey}>Nội Dung:</span>
                <div className={styles.copyRow}>
                  <span className={styles.contentVal}>{transferContent}</span>
                  <button
                    className={styles.copyBtn}
                    onClick={() => handleCopy(transferContent, 'Nội dung MoMo')}
                  >
                    <Copy size={14} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
};
