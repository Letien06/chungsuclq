const { setTimeout: delay } = require('node:timers/promises');

const MODK8_URL = 'https://modk8.top/chung-suc';
const moneySource = String.raw`([0-9]+(?:[., ][0-9]{3})*)\s*(?:đ|₫|VND)`;

// This function runs inside the supplier's page. It reads the visible checkout
// controls and order history so the runner can use the same flow as the operator.
function findInPage(action, { code, label, tickets, custom, cost, moneyPattern } = {}) {
  if (location.origin !== 'https://modk8.top' || !/^\/chung-suc\/?$/.test(location.pathname)) return null;
  const text = value => (value || '').normalize('NFC').replace(/\s+/g, ' ').trim();
  const visible = element => element.getClientRects().length > 0 && getComputedStyle(element).visibility === 'visible';
  const find = (selector, root = document) => [...root.querySelectorAll(selector)].filter(visible);
  const only = items => items.length === 1 ? items[0] : null;
  const amount = value => Number(value.replace(/[., ]/g, ''));
  const labels = ['Rương SS', 'Full 3 Rương', 'Vé Nhảy'];
  const input = only(find('textarea'));
  const button = only(find('button, input[type=submit], [role=button]').filter(element =>
    /gửi mã/iu.test(text(element.innerText || element.value))));
  if (!input || !button) return null;

  const titleElements = find('h1, h2, h3, h4, h5, strong, b, label, span, div')
    .filter(node => (node.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING)
      && labels.includes(text(node.innerText)));
  function title(name) {
    const exact = titleElements.filter(node => text(node.innerText) === name);
    return only(exact.filter(node => !exact.some(other => node !== other && node.contains(other))));
  }
  const option = title(label);
  function selected(heading) {
    if (!heading) return false;
    for (let node = heading; node && !node.contains(input); node = node.parentElement) {
      if (titleElements.some(other => !heading.contains(other) && !other.contains(heading) && text(other.innerText) !== label && node.contains(other))) break;
      if (node.matches('[aria-checked=true], [aria-pressed=true], [aria-selected=true], .selected, .active, .is-selected, .is-active')
        || node.querySelector('input[type=radio]:checked')) return true;
      const style = getComputedStyle(node);
      const [r, g, b] = (style.borderTopColor.match(/\d+(?:\.\d+)?/g) || []).map(Number);
      if (parseFloat(style.borderTopWidth) > 0 && r >= 200 && g >= 145 && b < 125) return true;
    }
    return false;
  }
  const ticketInputs = custom ? find('input[type=number]') : [];
  const quantity = only(ticketInputs.filter(node => Number(node.min) >= 1000)) || only(ticketInputs);

  if (action === 'ready') return labels.every(name => title(name));
  if (action === 'package') return option;
  if (action === 'code') return input;
  if (action === 'tickets') return quantity;

  const historyCodes = code ? find('div, span, strong, b, code, td, p, h3, h4').filter(node =>
    !node.childElementCount && text(node.innerText) === code && (button.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING)) : [];
  if (action === 'existing') return historyCodes.length > 0;
  if (action === 'accepted') {
    const received = new RegExp(String.raw`[0-9][0-9., ]*\s*/\s*([0-9]+(?:[., ][0-9]{3})*)\s*(?:vé|bi)`, 'iu');
    for (const entry of historyCodes) {
      for (let node = entry.parentElement; node && !node.contains(button); node = node.parentElement) {
        const details = text(node.innerText);
        if (details.length > 550) break;
        const target = details.match(received);
        if (!target || amount(target[1]) !== tickets || !details.toLowerCase().includes(label.toLowerCase()) || !/gửi lúc/iu.test(details)) continue;
        const displayed = [...details.matchAll(new RegExp(moneyPattern, 'giu'))].map(match => amount(match[1]));
        if (displayed.length === 1) return displayed[0] === cost ? 'accepted' : 'price_changed';
      }
    }
    return null;
  }

  if (!selected(option) || input.value.trim() !== code || (custom && Number(quantity?.value) !== tickets)
    || button.disabled || button.getAttribute('aria-disabled') === 'true') return null;

  let form = input.parentElement;
  while (form && !form.contains(button)) form = form.parentElement;
  const quotePattern = new RegExp(String.raw`(?:^|\s)1\s+mã\s*[x×]\s*${moneyPattern}\s*=\s*${moneyPattern}`, 'giu');
  const quotes = [...text(form?.innerText).matchAll(quotePattern)];
  const quote = quotes.length === 1 && amount(quotes[0][1]) === amount(quotes[0][2]) ? amount(quotes[0][2]) : null;
  if (!Number.isSafeInteger(quote) || quote <= 0) return null;
  if (action === 'quote') return quote;
  if (action === 'submit') return cost === quote ? button : null;
  return null;
}

function confirmationMatches(message, code, expectedCost) {
  const value = message.normalize('NFC').replace(/\s+/g, ' ');
  const prices = [...value.matchAll(new RegExp(moneySource, 'giu'))].map(match => Number(match[1].replace(/[., ]/g, '')));
  return /(?:xác nhận|gửi mã|đặt đơn)/iu.test(value) && (value.includes(code) || /\b1 mã/iu.test(value))
    && prices.length === 1 && prices[0] === expectedCost;
}

function rejected(code) {
  return Object.assign(new Error(code), { code });
}

async function control(page, action, job) {
  const handle = await page.evaluateHandle(findInPage, action, job);
  const element = handle.asElement();
  if (element) return element;
  await handle.dispose();
  throw rejected(action === 'submit' ? 'quote_changed' : 'form_unavailable');
}

async function fill(page, field, job, value) {
  const element = await control(page, field, job);
  try {
    await element.focus();
    await page.keyboard.down(process.platform === 'darwin' ? 'Meta' : 'Control');
    try { await page.keyboard.press('a'); }
    finally { await page.keyboard.up(process.platform === 'darwin' ? 'Meta' : 'Control'); }
    await element.type(String(value));
  } finally {
    await element.dispose();
  }
}

function ready(page) {
  return page.evaluate(findInPage, 'ready');
}

async function prepare(page, order) {
  const job = { code: order.code, ...order.offer, moneyPattern: moneySource };
  await page.goto(MODK8_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
  const form = await page.waitForFunction(findInPage, { timeout: 8000 }, 'ready')
    .catch(() => { throw rejected('form_unavailable'); });
  await form.dispose();
  if (await page.evaluate(findInPage, 'existing', job)) throw rejected('existing_code');
  const packageTitle = await control(page, 'package', job);
  try { await packageTitle.click(); }
  finally { await packageTitle.dispose(); }
  if (job.custom) await fill(page, 'tickets', job, job.tickets);
  await fill(page, 'code', job, job.code);
  const quote = await page.waitForFunction(findInPage, { timeout: 5000 }, 'quote', job)
    .catch(() => { throw rejected('form_unavailable'); });
  try { return { ...job, cost: await quote.jsonValue() }; }
  finally { await quote.dispose(); }
}

async function submit(page, job, deadline = Infinity) {
  let action = Promise.resolve();
  let rejectedDialog = false;
  const onDialog = dialog => {
    action = (async () => {
      if (performance.now() >= deadline || page.url() !== MODK8_URL || dialog.type() !== 'confirm'
        || !confirmationMatches(dialog.message(), job.code, job.cost)) {
        rejectedDialog = true;
        await dialog.dismiss();
      } else {
        await dialog.accept();
      }
    })().catch(() => { rejectedDialog = true; });
  };
  page.on('dialog', onDialog);
  try {
    const button = await control(page, 'submit', job);
    try {
      if (performance.now() >= deadline) throw rejected('unverified_submission');
      await button.click();
    }
    finally { await button.dispose(); }
    for (let attempt = 0; attempt < 20; attempt++) {
      await action;
      if (rejectedDialog) throw rejected('confirmation_required');
      const status = await page.evaluate(findInPage, 'accepted', job).catch(() => null);
      if (status === 'accepted') return;
      if (status === 'price_changed') throw rejected('quote_changed');
      await delay(1000);
    }
    throw rejected('unverified_submission');
  } finally {
    page.off('dialog', onDialog);
  }
}

module.exports = { MODK8_URL, moneySource, confirmationMatches, findInPage, ready, prepare, submit };
