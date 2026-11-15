import React from 'react';
import { useApp } from '../../context/AppContext';
import { PackageCard } from '../PackageCard/PackageCard';
import styles from './PackageSelector.module.css';

export const PackageSelector = () => {
  const { packages, packageLoadState, orderingPaused, retryPackages, selectedPackageId, setSelectedPackageId } = useApp();
  const loading = packageLoadState === 'loading' || packageLoadState === 'slow';

  const choosePackage = (id) => {
    setSelectedPackageId(id);
  };

  return (
    <section className={styles.section}>
      <div className={styles.sectionHeader}>
        <div className={styles.sectionTitleBox}>
          <span className={styles.stepNumber}>1.</span>
          <h2 className={styles.sectionTitle}>CHỌN GÓI DỊCH VỤ</h2>
          <span className={styles.requiredStar}>*</span>
        </div>
        <span className={styles.sectionSubtitle}>Chọn dịch vụ phù hợp với mục tiêu sự kiện của bạn</span>
      </div>

      {orderingPaused && <p className={styles.loadStatus} role="status">Sự kiện Chung Sức đang tạm dừng nhận đơn.</p>}

      {loading && (
        <p className={styles.loadStatus} role="status">
          {packageLoadState === 'slow' ? 'Kết nối đang chậm. Bạn có thể nhập mã mời trong lúc chờ.' : 'Đang tải danh sách gói…'}
        </p>
      )}
      {packageLoadState === 'error' && (
        <div className={styles.loadStatus} role="status">
          <p>Chưa tải được danh sách gói dịch vụ.</p>
          <button className={styles.changeButton} type="button" onClick={retryPackages}>Thử lại</button>
        </div>
      )}
      {packageLoadState === 'ready' && packages.length === 0 && <p>Chưa có gói dịch vụ để đặt lúc này.</p>}

      <div className={styles.grid} aria-busy={loading}>
        {loading && [1, 2, 3].map(slot => <div className={styles.packagePlaceholder} key={slot} aria-hidden="true" />)}
        {packages.map((pkg) => (
          <PackageCard
            key={pkg.id}
            pkg={pkg}
            isSelected={pkg.id === selectedPackageId}
            onSelect={choosePackage}
          />
        ))}
      </div>
    </section>
  );
};
