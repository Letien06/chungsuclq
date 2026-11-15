import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, CreditCard, QrCode, Smartphone, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import * as api from '../../services/api';
import styles from './TopUpModal.module.css';

const money = amount => `${amount.toLocaleString('vi-VN')}đ`;
const statusLabels = {
  awaiting_transfer: 'Chờ chuyển khoản',
  pending_review: 'Chờ đối soát',
  credited: 'Đã cộng số dư',
};

function TopUpFrame({ children, closeModal }) {
  const closeButton = useRef(null);
  useEffect(() => { closeButton.current?.focus(); }, []);
  return (
    <div className={styles.overlay} onClick={closeModal}>
      <section
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="top-up-title"
        onClick={event => event.stopPropagation()}
        onKeyDown={event => { if (event.key === 'Escape') closeModal(); }}
      >
        <button ref={closeButton} type="button" className={styles.closeBtn} onClick={closeModal} aria-label="Đóng nạp số dư">
          <X size={20} />
        </button>
        <div className={styles.header}>
          <CreditCard size={21} className={styles.titleIcon} aria-hidden="true" />
          <h2 id="top-up-title" className={styles.title}>Nạp số dư</h2>
        </div>
        {children}
      </section>
    </div>
  );
}

function TransferField({ label, value, copyText, accentClass }) {
  const [copied, setCopied] = useState(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(copyText);
    } catch {
      setCopied('unavailable');
    }
  };
  return (
    <div className={styles.bankInfoItem}>
      <span className={styles.infoKey}>{label}</span>
      <span className={styles.copyRow}>
        <strong className={accentClass || styles.infoVal}>{value}</strong>
        {copyText && (
          <button type="button" className={styles.copyBtn} aria-label={`Sao chép ${label.toLowerCase()}`} onClick={copy}>
            {copied === copyText ? <Check size={15} /> : <Copy size={15} />}
          </button>
        )}
        {copied === 'unavailable' && <span className={styles.muted} role="status">Hãy sao chép thủ công</span>}
      </span>
    </div>
  );
}

function BankQr({ amount, payment }) {
  const [qrError, setQrError] = useState(false);
  return (
    <div className={styles.contentBox}>
      {qrError ? (
        <p className={styles.muted}>QR chưa tải được. Bạn có thể dùng thông tin chuyển khoản bên dưới.</p>
      ) : (
        <div className={styles.qrSide}>
          <div className={styles.qrWrapper}>
            <img className={styles.qrImage} src={payment.qrUrl} alt="VietQR nạp số dư" width={160} height={160} onError={() => setQrError(true)} />
            <span className={styles.qrScanText}>Quét bằng ứng dụng ngân hàng</span>
          </div>
        </div>
      )}
      <div className={styles.infoSide}>
        <TransferField label={payment.bankName} value={payment.accountName} />
        <TransferField label="Số tài khoản" value={payment.accountNumber} copyText={payment.accountNumber} accentClass={styles.infoValHighlight} />
        <TransferField label="Số tiền" value={money(amount)} copyText={String(amount)} accentClass={styles.priceVal} />
        <TransferField label="Nội dung chuyển khoản" value={payment.content} copyText={payment.content} accentClass={styles.contentVal} />
      </div>
    </div>
  );
}

function AmountSelector({ amounts, selectedAmount, onSelect, disabled }) {
  return (
    <div className={styles.amountSection}>
      <span className={styles.amountLabel}>Chọn số tiền nạp</span>
      <div className={styles.amountGrid}>
        {amounts.map(amount => (
          <button
            key={amount}
            type="button"
            className={`${styles.amountChip} ${selectedAmount === amount ? styles.amountActive : ''}`}
            aria-pressed={selectedAmount === amount}
            disabled={disabled}
            onClick={() => onSelect(amount)}
          >
            {money(amount)}
          </button>
        ))}
      </div>
    </div>
  );
}

function WalletTopUp({ user, visible, closeModal, paymentInfo, refreshBalance }) {
  const [method, setMethod] = useState('bank');
  const [selectedAmount, setSelectedAmount] = useState(20000);
  const [topUpOptions, setTopUpOptions] = useState(null);
  const [history, setHistory] = useState([]);
  const [topUp, setTopUp] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loadIssue, setLoadIssue] = useState('');
  const [createIssue, setCreateIssue] = useState('');
  const [pollIssue, setPollIssue] = useState('');
  const [balanceIssue, setBalanceIssue] = useState(false);
  const [reload, setReload] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const attempt = useRef(null);
  const creating = useRef(false);
  const pendingId = topUp && topUp.status !== 'credited' ? topUp.id : null;
  const canUseMomo = Boolean(paymentInfo?.momoPhone && paymentInfo?.momoName);

  useEffect(() => {
    if (!visible) return undefined;
    const controller = new AbortController();
    setLoadIssue('');
    api.getTopUpConfig(controller.signal).then(data => {
      if (!controller.signal.aborted) setTopUpOptions(data.topUp ?? { enabled: false, amounts: [] });
    }).catch(() => {
      if (!controller.signal.aborted) setLoadIssue('Chưa tải được thông tin nạp tiền.');
    });
    api.listTopUps(controller.signal).then(data => {
      if (!controller.signal.aborted) setHistory(data.topUps || []);
    }).catch(() => { /* Existing QR remains available during temporary API errors. */ });
    return () => controller.abort();
  }, [visible, reload]);

  useEffect(() => {
    if (!pendingId) return undefined;
    const controller = new AbortController();
    const deadline = Date.now() + 5 * 60 * 1000;
    let timer;
    let checking = false;
    const schedule = () => {
      if (!controller.signal.aborted && Date.now() < deadline) {
        timer = setTimeout(check, visible ? 6000 : 15000);
      }
    };
    async function check() {
      if (checking || controller.signal.aborted) return;
      if (document.hidden) { schedule(); return; }
      checking = true;
      try {
        const next = await api.getTopUp(pendingId, controller.signal);
        if (controller.signal.aborted) return;
        setTopUp(current => current?.id === next.id ? next : current);
        setHistory(items => items.map(item => item.id === next.id ? next : item));
        setPollIssue('');
        if (next.status === 'credited') {
          setBalanceIssue(false);
          refreshBalance().catch(() => setBalanceIssue(true));
          return;
        }
      } catch {
        if (!controller.signal.aborted) setPollIssue('Chưa cập nhật được trạng thái. Bạn có thể kiểm tra lại.');
      } finally {
        checking = false;
      }
      schedule();
    }
    const wake = () => {
      clearTimeout(timer);
      void check();
    };
    document.addEventListener('visibilitychange', wake);
    void check();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [pendingId, visible, refresh, refreshBalance]);

  const makeQr = async () => {
    if (creating.current || !topUpOptions?.enabled) return;
    creating.current = true;
    setBusy(true);
    setCreateIssue('');
    setPollIssue('');
    setBalanceIssue(false);
    if (attempt.current?.amount !== selectedAmount) {
      attempt.current = {
        amount: selectedAmount,
        id: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      };
    }
    try {
      const result = await api.createTopUp(selectedAmount, attempt.current.id);
      setTopUp(result);
      setHistory(items => [result, ...items.filter(item => item.id !== result.id)].slice(0, 10));
      attempt.current = null;
    } catch (error) {
      setCreateIssue(error.message || 'Chưa tạo được QR.');
    } finally {
      creating.current = false;
      setBusy(false);
    }
  };

  if (!visible) return null;

  const amounts = topUpOptions?.amounts?.length ? topUpOptions.amounts : [20000, 30000, 50000, 100000, 180000, 200000, 500000];
  const transfer = topUp?.payment;
  return (
    <TopUpFrame closeModal={closeModal}>
      {canUseMomo && (
        <div className={styles.methodTabs}>
          <button type="button" aria-pressed={method === 'bank'} className={`${styles.methodBtn} ${method === 'bank' ? styles.methodActive : ''}`} onClick={() => setMethod('bank')}>
            <QrCode size={16} /> Chuyển khoản SePay
          </button>
          <button type="button" aria-pressed={method === 'momo'} className={`${styles.methodBtn} ${method === 'momo' ? styles.methodActive : ''}`} onClick={() => setMethod('momo')}>
            <Smartphone size={16} /> Ví MoMo
          </button>
        </div>
      )}

      {method === 'momo' && canUseMomo ? (
        <>
          <p className={styles.muted}>Khoản nạp MoMo được quản trị viên xác nhận.</p>
          <AmountSelector amounts={amounts} selectedAmount={selectedAmount} onSelect={setSelectedAmount} />
          <div className={styles.contentBox}>
            <div className={styles.infoSide}>
              <TransferField label="Người nhận" value={paymentInfo.momoName} />
              <TransferField label="Số điện thoại" value={paymentInfo.momoPhone} copyText={paymentInfo.momoPhone} />
              <TransferField label="Số tiền" value={money(selectedAmount)} />
              <TransferField label="Nội dung chuyển khoản" value={`UNGHO ${user.username}`} copyText={`UNGHO ${user.username}`} />
            </div>
          </div>
        </>
      ) : topUp ? (
        <>
          <div className={`${styles.receiptStatus} ${topUp.status === 'credited' ? styles.receiptSuccess : ''}`} role="status">
            <strong>{statusLabels[topUp.status]}</strong>
            <strong>{money(topUp.amount)}</strong>
          </div>
          {topUp.status === 'awaiting_transfer' && transfer && (
            <>
              <BankQr key={topUp.id} amount={topUp.amount} payment={transfer} />
              <p className={styles.muted}>Giữ đúng số tiền và nội dung. Số dư tự cập nhật sau khi SePay xác nhận.</p>
            </>
          )}
          {topUp.status === 'pending_review' && (
            <p className={styles.muted}>
              {topUp.reviewReason === 'amount_mismatch' ? 'Số tiền nhận được chưa khớp. ' : ''}
              Hãy gửi biên lai và mã {transfer.code} cho hỗ trợ để đối soát.
            </p>
          )}
          {topUp.status === 'credited' && (
            <p className={styles.muted}>
              {balanceIssue ? 'Khoản nạp đã được cộng. Bạn có thể tải lại số dư.' : <>Số dư hiện tại <strong>{money(user.balance)}</strong></>}
            </p>
          )}
          {pollIssue && topUp.status !== 'credited' && <p className={styles.muted} role="status">{pollIssue}</p>}
          <div className={styles.receiptActions}>
            {topUp.status !== 'credited' && (
              <button type="button" className={styles.methodBtn} onClick={() => setRefresh(value => value + 1)}>Kiểm tra lại</button>
            )}
            {topUp.status === 'credited' && balanceIssue && (
              <button type="button" className={styles.methodBtn} onClick={() => refreshBalance().then(() => setBalanceIssue(false)).catch(() => setBalanceIssue(true))}>
                Tải lại số dư
              </button>
            )}
            <button type="button" className={styles.methodBtn} onClick={() => setTopUp(null)}>Nạp lần khác</button>
          </div>
        </>
      ) : topUpOptions?.enabled ? (
        <>
          <p className={styles.muted}>Chuyển khoản qua SePay để tự cộng số dư.</p>
          <AmountSelector amounts={amounts} selectedAmount={selectedAmount} onSelect={setSelectedAmount} disabled={busy} />
          <button type="button" className={styles.createQr} disabled={busy} onClick={makeQr}>
            <QrCode size={18} /> {busy ? 'Đang tạo mã…' : 'Tạo mã QR'}
          </button>
          {createIssue && <p className={styles.muted} role="alert">{createIssue}</p>}
        </>
      ) : (
        <div className={styles.unavailable} role="status">
          {loadIssue || (topUpOptions ? 'Nạp tự động đang được thử nghiệm.' : 'Đang tải thông tin nạp tiền…')}
          {loadIssue && <button type="button" className={styles.methodBtn} onClick={() => setReload(value => value + 1)}>Tải lại</button>}
        </div>
      )}

      {method === 'bank' && history.some(item => item.id !== topUp?.id) && (
        <div className={styles.recent}>
          <h3>Khoản nạp gần đây</h3>
          {history.filter(item => item.id !== topUp?.id).map(item => (
            <button
              type="button"
              className={styles.historyRow}
              key={item.id}
              onClick={() => {
                setPollIssue('');
                setBalanceIssue(false);
                setTopUp(item);
                if (item.status === 'credited') refreshBalance().catch(() => setBalanceIssue(true));
              }}
            >
              <span>
                <strong>{money(item.amount)}</strong>
                <small>{item.createdAt && new Date(item.createdAt).toLocaleString('vi-VN')}</small>
              </span>
              <span>{statusLabels[item.status]}</span>
            </button>
          ))}
        </div>
      )}
    </TopUpFrame>
  );
}

export function TopUpModal() {
  const { activeModal, closeModal, openModal, user, paymentInfo, refreshBalance } = useApp();
  const visible = activeModal === 'topup';
  if (user?.uid) {
    return <WalletTopUp key={user.uid} user={user} visible={visible} closeModal={closeModal} paymentInfo={paymentInfo} refreshBalance={refreshBalance} />;
  }
  if (!visible) return null;
  return (
    <TopUpFrame closeModal={closeModal}>
      <button type="button" className={styles.methodBtn} onClick={() => openModal('login')}>Đăng nhập để nạp số dư</button>
    </TopUpFrame>
  );
}
