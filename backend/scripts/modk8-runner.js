const { stdin, stdout } = require('node:process');
const { createInterface } = require('node:readline/promises');
const { Writable } = require('node:stream');
const { homedir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const puppeteer = require('puppeteer');
const shop = require('./modk8-page');

const API = 'https://chungsuclq-backend.onrender.com/api/workers/modk8';
const profile = join(process.env.LOCALAPPDATA || homedir(), 'ChungSuc-MODK8', 'profile');
const reviewReasons = new Set(['existing_code', 'form_unavailable', 'price_limit', 'quote_changed', 'confirmation_required', 'unverified_submission']);

async function terminalQuestion(prompt, { hidden = false } = {}) {
  if (!stdin.isTTY) throw new Error('Hãy chạy trình MODK8 trong PowerShell hoặc Terminal.');
  const output = hidden ? new Writable({ write(_data, _encoding, done) { done(); } }) : stdout;
  const input = createInterface({ input: stdin, output, terminal: true });
  try {
    if (hidden) stdout.write(prompt);
    return (await input.question(hidden ? '' : prompt)).trim();
  } finally {
    input.close();
    if (hidden) stdout.write('\n');
  }
}

function api(key) {
  return async (path, body) => {
    const response = await fetch(API + path, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.code || 'runner_unavailable'), { code: data.code, status: response.status });
    return data;
  };
}

async function fulfill(page, request, order) {
  const path = '/orders/' + encodeURIComponent(order.id);
  const { attemptId } = order;
  let sent = false;
  let submitting = false;
  try {
    const job = await shop.prepare(page, order);
    if (job.cost > order.limit) throw Object.assign(new Error('price_limit'), { code: 'price_limit' });
    const before = performance.now();
    submitting = true;
    const { submitWindowMs } = await request(`${path}/authorize`, { attemptId, cost: job.cost });
    if (!Number.isSafeInteger(submitWindowMs) || performance.now() - before + 8000 >= submitWindowMs) {
      throw Object.assign(new Error('unverified_submission'), { code: 'unverified_submission' });
    }
    await shop.submit(page, job, before + submitWindowMs - 3000);
    sent = true;
    await request(`${path}/outcome`, { attemptId, result: 'sent' });
    console.log(`Đã xác nhận đơn #${order.id} trong lịch sử MODK8.`);
    return 'continue';
  } catch (error) {
    if (!sent && error.code === 'stale_attempt') return 'continue';
    const reason = reviewReasons.has(error.code) ? error.code : submitting ? 'unverified_submission' : 'form_unavailable';
    if (!sent) {
      await request(`${path}/outcome`, { attemptId, result: 'review', reason }).catch(() => {});
    }
    console.warn(`Đơn #${order.id} cần kiểm tra trong Admin và lịch sử MODK8.`);
    return (submitting && error.status !== 409) || reason === 'form_unavailable' ? 'stop' : 'continue';
  }
}

async function main() {
  const live = process.argv.includes('--submit');
  let request;
  if (live) {
    const key = process.env.MODK8_RUNNER_KEY || await terminalQuestion('Dán mã kết nối ở mục Đơn MODK8 và nhấn Enter (mã được ẩn): ', { hidden: true });
    if (!/^mk8_[A-Za-z0-9_-]{43}$/.test(key)) throw new Error('Mã kết nối MODK8 không hợp lệ.');
    request = api(key);
  }
  // Own browser profile. The operator signs in directly in this window.
  const browser = await puppeteer.launch({ channel: 'chrome', userDataDir: profile, headless: false });
  try {
    const page = (await browser.pages())[0] || await browser.newPage();
    await page.goto(shop.MODK8_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await terminalQuestion('Đăng nhập MODK8 và mở mục Thập Kỷ Chung Sức trong cửa sổ mới. Sau đó nhấn Enter. ');
    if (!await shop.ready(page)) throw new Error('Chưa nhận diện được form MODK8. Kiểm tra tab Chung Sức và đăng nhập lại.');
    if (!live) {
      console.log('Đã tìm thấy form và ba gói Chung Sức. Chế độ kiểm tra chỉ đọc giao diện.');
      await terminalQuestion('Nhấn Enter để đóng cửa sổ. ');
      return;
    }

    console.log('Trình chạy đang chờ đơn đã thanh toán. Giữ cửa sổ này mở hoặc nhấn Ctrl+C để dừng.');
    while (browser.connected && !page.isClosed()) {
      if (!await shop.ready(page)) throw new Error('Phiên MODK8 không còn sẵn sàng. Đăng nhập và chạy lại.');
      let order;
      try { ({ order } = await request('/claim')); }
      catch (error) {
        if (error.status === 401) throw new Error('Mã kết nối đã bị thu hồi hoặc không hợp lệ.');
        console.warn('Chưa kết nối được backend. Sẽ thử lại sau.');
        await delay(30000);
        continue;
      }
      if (order && await fulfill(page, request, order) === 'stop') return;
      await delay(order ? 5000 : 20000);
    }
  } finally {
    await browser.close().catch(() => {});
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
