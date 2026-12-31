import { Component, computed, resource, signal } from '@angular/core';
import { DatePipe } from '@angular/common';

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

@Component({
  selector: 'app-blog',
  imports: [DatePipe],
  template: `
<div class="blog-layout">
  <aside class="post-list" aria-label="Blog posts">
    <div class="list-label">Recent Posts</div>
    @if (posts.isLoading()) {
      <p class="status-text">Loading posts&hellip;</p>
    } @else if (posts.error()) {
      <p class="status-text">Unable to load posts.</p>
    } @else {
      @for (post of posts.value() ?? []; track post.id; let index = $index) {
        <button
          type="button"
          class="post-nav-item"
          [class.active]="index === selectedIndex()"
          (click)="selectPost(index)"
        >
          <span class="post-nav-title">{{ post.title }}</span>
          <span class="post-nav-date">{{ post.published | date }}</span>
        </button>
      }
    }
  </aside>

  <main class="reader">
    @if (activePost(); as post) {
      <article class="documentation">
        <h1>{{ post.title }}</h1>
        <div class="meta">
          <span>{{ post.published | date }}</span>
          <span aria-hidden="true">&middot;</span>
          <span>{{ post.author.displayName }}</span>
        </div>
        <div class="content" [innerHTML]="post.content"></div>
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

  readonly activePost = computed(() => {
    const items = this.posts.value();
    if (!items || items.length === 0) {
      return undefined;
    }
    return items[this.selectedIndex()] ?? items[0];
  });

  selectPost(index: number): void {
    this.selectedIndex.set(index);
    document.body.scrollTo({ top: 0, behavior: 'smooth' });
  }
}
