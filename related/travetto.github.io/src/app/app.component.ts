import { Component } from '@angular/core';
import { Router, NavigationEnd, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

type ThemeMode = 'light' | 'dark';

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
  theme: ThemeMode = 'light';

  constructor(router: Router) {
    this.theme = this.readInitialTheme();
    this.applyTheme(this.theme);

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

  toggleTheme(): void {
    this.theme = this.theme === 'dark' ? 'light' : 'dark';
    this.applyTheme(this.theme);
  }

  private readInitialTheme(): ThemeMode {
    try {
      const attribute = document.documentElement.getAttribute('data-theme');
      if (attribute === 'dark' || attribute === 'light') {
        return attribute;
      }
      const stored = localStorage.getItem('travetto-theme');
      if (stored === 'dark' || stored === 'light') {
        return stored;
      }
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  }

  private applyTheme(mode: ThemeMode): void {
    document.documentElement.setAttribute('data-theme', mode);
    try {
      localStorage.setItem('travetto-theme', mode);
    } catch {
      // Ignore storage errors in restricted contexts
    }
  }
}
