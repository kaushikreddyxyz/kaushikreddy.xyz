import { appleKeyboard } from './keyboard';

const pdf = document.querySelector<HTMLAnchorElement>('.pdf-link a');
if (pdf) {
  pdf.setAttribute('aria-keyshortcuts', appleKeyboard ? 'Meta+P' : 'Control+P');
  pdf.title = `Open PDF in a new tab (${appleKeyboard ? '⌘P' : 'Ctrl+P'})`;
  document.addEventListener('keydown', event => {
    const print = appleKeyboard ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!print || event.defaultPrevented || event.isComposing || event.key.toLowerCase() !== 'p' ||
        event.shiftKey || event.altKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('input, textarea, select, [role="textbox"]'))) return;
    const dialogs = document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]');
    if ([...dialogs].some(dialog => dialog.getClientRects().length)) return;
    event.preventDefault();
    if (!event.repeat) pdf.click();
  });
}
