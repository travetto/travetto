import { Component, computed, resource, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

interface TocEntry {
  id: string;
  text: string;
  level: number;
}

interface BlogPost {
  slug: string;
  title: string;
  published: string;
  author: string;
  headings: TocEntry[];
  html: string;
}

interface RenderedPost extends Omit<BlogPost, 'html'> {
  html: SafeHtml;
}

@Component({
  selector: 'app-blog',
  imports: [DatePipe],
  template: `
<div class="side-layout">
  <aside class="side-nav" aria-label="Blog posts">
    <div class="side-nav-inner">
      <div class="side-nav-label first">Posts</div>
      @if (posts.isLoading()) {
        <p class="status-text">Loading posts&hellip;</p>
      } @else if (posts.error()) {
        <p class="status-text">Unable to load posts.</p>
      } @else {
        @for (post of posts.value() ?? []; track post.slug; let index = $index) {
          <button
            type="button"
            class="side-nav-item post-nav-item"
            [class.active]="index === selectedIndex()"
            (click)="selectPost(index)"
          >
            <span class="post-nav-title">{{ post.title }}</span>
            @if (post.published) {
              <span class="post-nav-date">{{ post.published | date }}</span>
            }
          </button>
        }
      }
    </div>
  </aside>

  <main class="side-content">
    <div class="documentation blog-article">
      @if (activePost(); as post) {
        <article>
          <h1>{{ post.title }}</h1>
          <div class="meta">
            @if (post.published) {
              <span>{{ post.published | date }}</span>
              <span aria-hidden="true">&middot;</span>
            }
            <span>{{ post.author }}</span>
          </div>

          @if (post.headings.length >= 2) {
            <nav class="post-toc" aria-label="On this page">
              <div class="toc-label">On this page</div>
              <ul>
                @for (entry of post.headings; track entry.id) {
                  <li [class.nested]="entry.level === 3">
                    <a [href]="'#' + entry.id" (click)="scrollToHeading($event, entry.id)">{{ entry.text }}</a>
                  </li>
                }
              </ul>
            </nav>
          }

          <div class="content" [innerHTML]="post.html"></div>
        </article>
      } @else if (posts.isLoading()) {
        <div class="loading-skeleton">
          <div class="skeleton-line title"></div>
          <div class="skeleton-line meta"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line"></div>
          <div class="skeleton-line short"></div>
        </div>
      } @else if (posts.error()) {
        <p class="status-text">Could not load blog posts right now.</p>
      }
    </div>
  </main>
</div>
`,
  styleUrls: ['./blog.component.css']
})
export class BlogComponent {
  readonly selectedIndex = signal(0);

  readonly posts = resource({
    loader: (): Promise<BlogPost[]> =>
      fetch('/assets/blog/posts.json').then(response => {
        if (!response.ok) {
          throw new Error(`Failed to load blog posts (${response.status})`);
        }
        return response.json() as Promise<BlogPost[]>;
      })
  }).asReadonly();

  readonly activePost = computed<RenderedPost | undefined>(() => {
    const items = this.posts.value();
    if (!items || items.length === 0) {
      return undefined;
    }
    const post = items[this.selectedIndex()] ?? items[0];
    return {
      ...post,
      html: this.sanitizer.bypassSecurityTrustHtml(post.html)
    };
  });

  constructor(private readonly sanitizer: DomSanitizer) {}

  selectPost(index: number): void {
    this.selectedIndex.set(index);
    document.body.scrollTo({ top: 0, behavior: 'smooth' });
  }

  scrollToHeading(event: Event, id: string): void {
    event.preventDefault();
    const target = document.getElementById(id);
    if (target) {
      const top = target.getBoundingClientRect().top + document.body.scrollTop - 84;
      document.body.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }
}
