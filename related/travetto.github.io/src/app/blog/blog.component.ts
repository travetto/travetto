import { Component, computed, resource, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';

interface Post {
  author: {
    id: string;
    displayName: string;
  };
  blog: {
    id: string;
  };
  content: string;
  etag: string;
  id: string;
  published: Date;
  title: string;
  updated: Date;
  url: string;
}

interface TocEntry {
  id: string;
  text: string;
  level: number;
}

interface ParsedPost {
  post: Post;
  html: SafeHtml;
  headings: TocEntry[];
}

@Component({
  selector: 'app-blog',
  imports: [DatePipe],
  template: `
<div class="side-layout">
  <aside class="side-nav" aria-label="Blog posts">
    <div class="side-nav-inner">
      <div class="side-nav-label first">Recent Posts</div>
      @if (posts.isLoading()) {
        <p class="status-text">Loading posts&hellip;</p>
      } @else if (posts.error()) {
        <p class="status-text">Unable to load posts.</p>
      } @else {
        @for (post of posts.value() ?? []; track post.id; let index = $index) {
          <button
            type="button"
            class="side-nav-item post-nav-item"
            [class.active]="index === selectedIndex()"
            (click)="selectPost(index)"
          >
            <span class="post-nav-title">{{ post.title }}</span>
            <span class="post-nav-date">{{ post.published | date }}</span>
          </button>
        }
      }
    </div>
  </aside>

  <main class="side-content">
    <div class="documentation blog-article">
      @if (activePost(); as parsed) {
        <article>
          <h1>{{ parsed.post.title }}</h1>
          <div class="meta">
            <span>{{ parsed.post.published | date }}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{{ parsed.post.author.displayName }}</span>
          </div>

          @if (parsed.headings.length >= 2) {
            <nav class="post-toc" aria-label="On this page">
              <div class="toc-label">On this page</div>
              <ul>
                @for (entry of parsed.headings; track entry.id) {
                  <li [class.nested]="entry.level === 3">
                    <a [href]="'#' + entry.id" (click)="scrollToHeading($event, entry.id)">{{ entry.text }}</a>
                  </li>
                }
              </ul>
            </nav>
          }

          <div class="content" [innerHTML]="parsed.html"></div>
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
        <p class="status-text">Could not load blog posts right now. Please try again later.</p>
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
    params: () => ({
      key: 'AIzaSyBfg2W_JaAJU4qQWSKs-Vx_zVbFh4joYos',
      blogId: '8362979454426216505'
    }),
    loader: ({ params }) =>
      fetch(`https://www.googleapis.com/blogger/v3/blogs/${params.blogId}/posts/?key=${params.key}&maxResults=10`)
        .then(response => response.json())
        .then<Post[]>(data => data.items ?? [])
  }).asReadonly();

  readonly activePost = computed<ParsedPost | undefined>(() => {
    const items = this.posts.value();
    if (!items || items.length === 0) {
      return undefined;
    }
    const post = items[this.selectedIndex()] ?? items[0];
    return this.parsePostContent(post);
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

  private parsePostContent(post: Post): ParsedPost {
    const parser = new DOMParser();
    const doc = parser.parseFromString(post.content, 'text/html');
    const headings: TocEntry[] = [];
    const usedIds = new Set<string>();

    doc.querySelectorAll('h2, h3').forEach((heading, index) => {
      const text = heading.textContent?.trim() ?? '';
      if (!text) {
        return;
      }
      const baseSlug = text
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || `section-${index + 1}`;
      let id = heading.id || baseSlug;
      let suffix = 2;
      while (usedIds.has(id)) {
        id = `${baseSlug}-${suffix++}`;
      }
      usedIds.add(id);
      heading.id = id;
      headings.push({
        id,
        text,
        level: heading.tagName === 'H3' ? 3 : 2
      });
    });

    return {
      post,
      html: this.sanitizer.bypassSecurityTrustHtml(doc.body.innerHTML),
      headings
    };
  }
}
