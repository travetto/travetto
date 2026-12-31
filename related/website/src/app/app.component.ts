import { Component } from '@angular/core';
import { Router, NavigationEnd, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

type ThemePreference = 'system' | 'light' | 'dark';

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrls: ['./app.component.css'],
  imports: [RouterLink, RouterLinkActive, RouterOutlet]
})
export class AppComponent {
  title = 'travetto';
  section = '';
  year = new Date().getFullYear();
  preference: ThemePreference = 'system';

  #mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

  constructor(router: Router) {
    this.preference = this.#readInitialPreference();
    this.#applyTheme(this.preference);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        document.documentElement.classList.add('transitions-ready');
      });
    });

    this.#mediaQuery.addEventListener('change', () => {
      if (this.preference === 'system') {
        this.#applyTheme('system');
      }
    });

    router.events.subscribe(event => {
      if (event instanceof NavigationEnd) {
        this.section = router.url.split('/')[1]?.split('?')[0]?.split('#')[0] ?? '';
        const tree = router.parseUrl(router.url);
        if (tree.fragment) {
          const element = document.querySelector<HTMLElement>(`#${tree.fragment}`);
          if (element) {
            document.body.scrollTo({ top: element.offsetTop - 80, behavior: 'smooth' });
          }
        } else {
          document.body.scrollTo({ top: 0, behavior: 'auto' });
        }
      }
    });
  }

  get themeLabel(): string {
    if (this.preference === 'system') {
      return 'Theme: System (click for Light)';
    }
    if (this.preference === 'light') {
      return 'Theme: Light (click for Dark)';
    }
    return 'Theme: Dark (click for System)';
  }

  toggleTheme(): void {
    const order: ThemePreference[] = ['system', 'light', 'dark'];
    const nextIndex = (order.indexOf(this.preference) + 1) % order.length;
    this.preference = order[nextIndex];
    this.#applyTheme(this.preference);
  }

  #readInitialPreference(): ThemePreference {
    try {
      const stored = localStorage.getItem('travetto-theme');
      if (stored === 'dark' || stored === 'light') {
        return stored;
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
    return 'system';
  }

  #applyTheme(preference: ThemePreference): void {
    const resolved = preference === 'system'
      ? (this.#mediaQuery.matches ? 'dark' : 'light')
      : preference;
    document.documentElement.setAttribute('data-theme', resolved);
    try {
      if (preference === 'system') {
        localStorage.removeItem('travetto-theme');
      } else {
        localStorage.setItem('travetto-theme', preference);
      }
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
}
