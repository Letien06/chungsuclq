import React from 'react';
import { useApp } from '../../context/AppContext';
import { Ticket, HelpCircle, Clipboard, Layers } from 'lucide-react';
import styles from './FriendCodeInput.module.css';

export const FriendCodeInput = () => {
  const {
    friendCode,
    setFriendCode,
    isBulk,
    setIsBulk,
    bulkCodesText,
    setBulkCodesText,
    parsedBulkCodes,
    duplicateBulkCodes,
    invalidBulkCodes,
    openModal,
    addToast
  } = useApp();

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        if (isBulk) {
          setBulkCodesText((prev) => (prev ? `${prev}\n${text}` : text));
        } else {
          setFriendCode(text.trim());
        }
        addToast('Đã dán từ bộ nhớ tạm', text.substring(0, 30) + '...', 'info');
      }
    } catch (err) {
      addToast('Không thể dán', 'Trình duyệt không cho phép truy cập clipboard tự động. Bạn vui lòng bấm Ctrl+V!', 'warning');
    }
  };

  return (
    <section className={styles.section}>
      <div className={styles.headerRow}>
        <div className={styles.titleBox}>
          <span className={styles.stepNumber}>2.</span>
          <h2 className={styles.sectionTitle}>
            MÃ MỜI (FRIEND CODE)
          </h2>
          <span className={styles.requiredStar}>*</span>
        </div>

        {/* Bulk toggle switch */}
        <div className={styles.toggleWrapper} onClick={() => setIsBulk(!isBulk)}>
          <span className={`${styles.toggleLabel} ${isBulk ? styles.toggleLabelActive : ''}`}>
            MUA SỐ LƯỢNG LỚN
          </span>
          <div className={`${styles.switch} ${isBulk ? styles.switchActive : ''}`}>
            <div className={styles.switchHandle} />
          </div>
        </div>
      </div>

      {!isBulk ? (
        /* Single Mode Input */
        <div className={styles.inputContainer}>
          <div className={styles.inputIconBox}>
            <Ticket size={20} className={styles.inputIcon} />
          </div>

          <input
            type="text"
            className={styles.inputField}
            placeholder="Nhập mã 10 ký tự (ví dụ: [[AB12CD34EF]])..."
            value={friendCode}
            onChange={(e) => setFriendCode(e.target.value)}
          />

          <div className={styles.inputActions}>
            <button
              type="button"
              className={styles.pasteBtn}
              onClick={handlePaste}
              title="Dán từ Clipboard"
            >
              <Clipboard size={15} />
              <span>Dán</span>
            </button>

            <button
              type="button"
              className={styles.guideBtn}
              onClick={() => openModal('guide')}
              title="Hướng dẫn lấy mã mời trong game"
            >
              <HelpCircle size={15} />
              <span>Lấy ở đâu?</span>
            </button>
          </div>
        </div>
      ) : (
        /* Bulk Mode Textarea */
        <div className={styles.bulkContainer}>
          <div className={styles.bulkHeader}>
            <div className={styles.bulkInfo}>
              <Layers size={16} className={styles.bulkIcon} />
              <span>Nhập mỗi dòng 1 mã 10 ký tự (có thể dán dạng --CODE-- hoặc [[CODE]])</span>
            </div>
            <div className={styles.bulkStats}>
              Đã nhận diện: <strong className={styles.statsCount}>{parsedBulkCodes.length}</strong> mã
            </div>
          </div>

          <textarea
            className={styles.bulkTextarea}
            rows={5}
            placeholder={`AB12CD34EF\n--ZX98YU76TR--\n[[MN56PQ78RS]]`}
            value={bulkCodesText}
            onChange={(e) => setBulkCodesText(e.target.value)}
          />

          {(invalidBulkCodes.length > 0 || duplicateBulkCodes.length > 0) && (
            <div className={styles.bulkAlerts}>
              {invalidBulkCodes.length > 0 && (
                <p className={styles.bulkErrorText}>
                  Có {invalidBulkCodes.length} dòng chưa đúng định dạng 10 ký tự chữ/số ({invalidBulkCodes.slice(0, 3).join(', ')}{invalidBulkCodes.length > 3 ? '…' : ''}).
                </p>
              )}
              {duplicateBulkCodes.length > 0 && (
                <p className={styles.bulkWarnText}>
                  Đã tự động lọc {duplicateBulkCodes.length} mã bị trùng để tránh đặt đơn trùng.
                </p>
              )}
            </div>
          )}

          <div className={styles.bulkFooter}>
            <button
              type="button"
              className={styles.pasteBtn}
              onClick={handlePaste}
            >
              <Clipboard size={15} />
              <span>Dán danh sách mã</span>
            </button>

            <button
              type="button"
              className={styles.guideBtn}
              onClick={() => openModal('guide')}
            >
              <HelpCircle size={15} />
              <span>Xem hướng dẫn</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
