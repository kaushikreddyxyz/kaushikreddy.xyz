const pdf = document.querySelector<HTMLAnchorElement>('.pdf-link a');
if (pdf) {
  const apple = /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
  pdf.title = `Open PDF in a new tab (${apple ? '⌘P' : 'Ctrl+P'})`;
  document.addEventListener('keydown', event => {
    if (event.defaultPrevented || event.isComposing || event.key.toLowerCase() !== 'p' ||
        event.shiftKey || event.altKey || event.metaKey !== apple || event.ctrlKey === apple) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable ||
        target.closest('input, textarea, select, [role="textbox"]'))) return;
    const dialogs = document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]');
    if ([...dialogs].some(dialog => dialog.getClientRects().length)) return;
    event.preventDefault();
    if (!event.repeat) pdf.click();
  });
}
