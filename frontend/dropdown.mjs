// Custom dropdowns that replace native <select> menus.
// The native select stays in the page (hidden) and is the source of truth: forms, change
// listeners and tests keep working. Choosing an option updates the select and fires "change".

const escapeText = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
const dropdowns = new Map(); // native select -> { wrap, button, list }
let openDropdown = null;

function labelFor(select) {
  const label = select.labels?.[0];
  const text = label ? [...label.childNodes].find(node => node.nodeType === 3 && node.textContent.trim()) : null;
  return text?.textContent.trim() || select.name || select.id || 'Choose an option';
}

function selectedOption(select) {
  return select.options[select.selectedIndex] ?? select.options[0];
}

function refresh(select) {
  const state = dropdowns.get(select);
  if (!state) return;
  const current = selectedOption(select);
  state.button.querySelector('.dropdown-value').textContent = current?.textContent ?? '';
  state.button.disabled = select.disabled;
  state.list.replaceChildren(...[...select.options].map((option, index) => {
    const item = document.createElement('li');
    item.setAttribute('role', 'option');
    item.id = `${state.button.id}-option-${index}`;
    item.tabIndex = -1;
    item.dataset.index = String(index);
    item.setAttribute('aria-selected', String(option.selected));
    item.textContent = option.textContent;
    return item;
  }));
}

function close({ restoreFocus = false } = {}) {
  if (!openDropdown) return;
  const { button, list } = openDropdown;
  list.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  if (restoreFocus) button.focus();
  openDropdown = null;
}

function open(select) {
  const state = dropdowns.get(select);
  if (!state || select.disabled) return;
  if (openDropdown && openDropdown.select !== select) close();
  refresh(select);
  state.list.hidden = false;
  state.button.setAttribute('aria-expanded', 'true');
  openDropdown = { select, button: state.button, list: state.list };
  state.list.querySelector('[aria-selected="true"]')?.focus();
}

function choose(select, index) {
  const option = select.options[index];
  if (!option || option.disabled) return;
  if (select.selectedIndex !== index) {
    select.selectedIndex = index;
    select.dispatchEvent(new Event('input', { bubbles: true }));
    select.dispatchEvent(new Event('change', { bubbles: true }));
  }
  refresh(select);
}

function enhance(select) {
  if (select.dataset.dropdown || typeof select.after !== 'function') return;
  select.dataset.dropdown = 'enhanced';
  select.classList.add('dropdown-native');
  select.tabIndex = -1;
  select.setAttribute('aria-hidden', 'true');

  const id = `dropdown-${dropdowns.size + 1}`;
  const wrap = document.createElement('div');
  wrap.className = 'dropdown';
  wrap.innerHTML = `<button type="button" class="dropdown-button" id="${id}" aria-haspopup="listbox" aria-expanded="false" aria-label="${escapeText(labelFor(select))}"><span class="dropdown-value"></span></button><ul class="dropdown-list" role="listbox" aria-labelledby="${id}" hidden></ul>`;
  select.after(wrap);
  const button = wrap.querySelector('button');
  const list = wrap.querySelector('ul');
  dropdowns.set(select, { wrap, button, list });
  refresh(select);

  // The select sits inside a <label>. Clicking the label (or anything in the custom menu) would make the
  // browser open its own native list, so those clicks are taken over by the custom menu instead.
  wrap.addEventListener('click', event => event.preventDefault());
  const label = select.labels?.[0];
  label?.addEventListener('click', event => {
    // Clicks inside the custom menu were already handled (and marked by the wrapper). Option elements may
    // have been replaced by then, so check the flag rather than where the click landed.
    if (event.defaultPrevented) return;
    event.preventDefault();
    button.focus();
    open(select);
  });

  button.addEventListener('click', () => (openDropdown?.select === select ? close() : open(select)));
  button.addEventListener('keydown', event => {
    if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
      event.preventDefault();
      open(select);
    }
  });
  list.addEventListener('click', event => {
    const item = event.target.closest('li[role="option"]');
    if (!item) return;
    choose(select, Number(item.dataset.index));
    close({ restoreFocus: true });
  });
  list.addEventListener('keydown', event => {
    const items = [...list.querySelectorAll('li[role="option"]')];
    const at = items.indexOf(document.activeElement);
    const move = to => { event.preventDefault(); items[Math.max(0, Math.min(items.length - 1, to))]?.focus(); };
    if (event.key === 'ArrowDown') move(at + 1);
    else if (event.key === 'ArrowUp') move(at - 1);
    else if (event.key === 'Home') move(0);
    else if (event.key === 'End') move(items.length - 1);
    else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      if (at >= 0) { choose(select, at); close({ restoreFocus: true }); }
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      close({ restoreFocus: event.key === 'Escape' });
      if (event.key === 'Tab') return;
      event.preventDefault();
    }
  });
  select.addEventListener('change', () => refresh(select));
}

/** Upgrades every native select under `root` (default: the whole document). Safe to call repeatedly. */
export function enhanceSelects(root = globalThis.document) {
  if (!root?.querySelectorAll) return;
  for (const node of root.querySelectorAll('select')) {
    if (node.tagName === 'SELECT') enhance(node);
  }
}

/** Re-reads a select's value into its custom button, e.g. after the app sets select.value in code. */
export function refreshDropdowns() {
  for (const select of dropdowns.keys()) refresh(select);
}

// Clicking anywhere outside an open menu closes it.
if (typeof document !== 'undefined' && document.addEventListener) {
  document.addEventListener('pointerdown', event => {
    if (openDropdown && !openDropdown.button.parentElement.contains(event.target)) close();
  });
}

// New selects appear whenever a page renders, so keep upgrading them as they arrive.
if (typeof MutationObserver !== 'undefined' && globalThis.document?.body) {
  new MutationObserver(records => {
    if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1))) enhanceSelects(globalThis.document);
  }).observe(globalThis.document.body, { childList: true, subtree: true });
}
