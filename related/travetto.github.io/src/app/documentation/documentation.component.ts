import { Component, ViewEncapsulation } from '@angular/core';
import { RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';

import { PAGES } from './pages';

type PageEntry = (typeof PAGES)[number];

interface SidebarGroup {
  path: string;
  title: string;
  overviewPath?: string;
  items: { path: string; title: string }[];
}

@Component({
  selector: 'app-documentation',
  styleUrls: ['./documentation.component.css'],
  templateUrl: './documentation.component.html',
  encapsulation: ViewEncapsulation.Emulated,
  imports: [RouterLink, RouterLinkActive, RouterOutlet]
})
export class DocumentationComponent {
  readonly groups: SidebarGroup[] = this.buildGroups(PAGES);
  filterQuery = '';

  get filteredGroups(): SidebarGroup[] {
    const term = this.filterQuery.trim().toLowerCase();
    if (!term) {
      return this.groups;
    }
    return this.groups
      .map((group): SidebarGroup | undefined => {
        const groupMatches = group.title.toLowerCase().includes(term);
        const matchingItems = groupMatches
          ? group.items
          : group.items.filter(item => item.title.toLowerCase().includes(term) || item.path.toLowerCase().includes(term));
        if (!groupMatches && matchingItems.length === 0) {
          return undefined;
        }
        return {
          ...group,
          overviewPath: groupMatches || !group.overviewPath ? group.overviewPath : undefined,
          items: matchingItems
        };
      })
      .filter((group): group is SidebarGroup => !!group);
  }

  onFilterInput(event: Event): void {
    const target = event.target as HTMLInputElement;
    this.filterQuery = target.value;
  }

  private buildGroups(pages: typeof PAGES): SidebarGroup[] {
    return pages.map((page: PageEntry) => ({
      path: page.path,
      title: page.title,
      overviewPath: page.loadComponent ? page.path : undefined,
      items: (page.subs ?? []).map(sub => ({
        path: sub.path,
        title: sub.title
      }))
    }));
  }
}
