// Site-standard copy feedback: a small "Copied" pill, bottom-right.
// Every button-click copy across the site goes through this.

let el: HTMLDivElement | null = null;
let timer: ReturnType<typeof setTimeout>;

export function toast(msg = 'Copied'): void {
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(timer);
  timer = setTimeout(() => el!.classList.remove('show'), 1400);
}
