import React from 'react';
import { Flame } from 'lucide-react';
import { TICKET_PACKAGE_ID, MIN_TICKETS } from '../../data/packages';
import styles from './PackageCard.module.css';

export const PackageCard = ({ pkg, isSelected, onSelect }) => {
  const customTickets = pkg.id === TICKET_PACKAGE_ID;
  const price = pkg.price.toLocaleString('vi-VN');
  const tickets = (customTickets ? MIN_TICKETS : pkg.bi).toLocaleString('vi-VN');
  const progress = Number.isFinite(Number(pkg.progress))
    ? Math.max(0, Math.min(100, Number(pkg.progress)))
    : 100;
  return (
    <button
      type="button"
      className={`${styles.card} ${isSelected ? styles.selected : ''} ${pkg.isPriority ? styles.priorityCard : ''}`}
      onClick={() => onSelect(pkg.id)}
      aria-pressed={isSelected}
      aria-label={`${pkg.name}, ${price} đồng ${customTickets ? 'mỗi 1.000 vé' : `cho ${tickets} vé`}`}
    >
      {/* Header Info */}
      <div className={styles.cardHeader}>
        <h3 className={styles.packageName}>{pkg.name}</h3>
        <div className={styles.priceContainer}>
          <span className={styles.priceValue}>{price}đ{customTickets && ' / 1.000 vé'}</span>
        </div>
      </div>

      {/* Sub Info */}
      <div className={styles.cardSub}>
        <span className={styles.speedText}>{pkg.speedText}</span>
        <span className={styles.biAmount}>
          <strong>{customTickets && 'Từ '}{tickets}</strong> Vé nhảy
        </span>
      </div>

      <p className={styles.description}>{pkg.description}</p>

      {/* Speed & Boost Progress Bar */}
      <div className={styles.progressRow}>
        <div className={styles.progressContainer}>
          <div
            className={styles.progressBar}
            style={{ width: `${progress}%` }}
          />
        </div>
        {pkg.isPriority && (
          <span className={`${styles.badge} ${styles.priorityBadge}`}>
            <Flame size={11} />
            <span>{pkg.badge || 'ƯU TIÊN'}</span>
          </span>
        )}
      </div>
    </button>
  );
};
