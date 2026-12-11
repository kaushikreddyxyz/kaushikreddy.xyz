// Site-wide feedback for copy actions and palette commands.

let el: HTMLDivElement | null = null;
let timer: ReturnType<typeof setTimeout>;

export function toast(msg = 'Copied'): void {
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  const label = document.createElement('span');
  label.className = 'ui-text';
  label.textContent = msg;
  el.replaceChildren(label);
  el.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => el!.classList.remove('show'), 1400);
}
