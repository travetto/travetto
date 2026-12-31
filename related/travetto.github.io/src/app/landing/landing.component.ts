import { Component, resource } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';

import { highlightCode } from '../highlight';

interface LatestBlogPost {
  slug: string;
  title: string;
  tagline: string;
  published: string;
}

interface CodeExample {
  id: string;
  label: string;
  filename: string;
  code: string;
}

interface FeaturePillar {
  id: 'watch' | 'test' | 'model' | 'ast';
  title: string;
  description: string;
}

interface EcosystemLink {
  label: string;
  link: string[];
}

interface EcosystemCard {
  title: string;
  description: string;
  titleLink?: string[];
  links: EcosystemLink[];
}

@Component({
  selector: 'app-landing',
  templateUrl: './landing.component.html',
  styleUrls: ['./landing.component.css'],
  imports: [RouterLink]
})
export class LandingComponent {
  activeTabId = 'controller';

  readonly codeExamples: CodeExample[] = [
    {
      id: 'controller',
      label: 'Controller',
      filename: 'src/controller/todo.ts',
      code: `import { Controller, Get, Post } from '@travetto/web';
import { Inject } from '@travetto/di';
import { TodoService } from '../service/todo.ts';
import type { Todo } from '../model/todo.ts';

@Controller('/todo')
export class TodoController {
  @Inject()
  service: TodoService;

  /** List all todos */
  @Get('/')
  list(): Promise<Todo[]> {
    return this.service.list();
  }

  /** Create a validated todo item */
  @Post('/')
  create(body: Omit<Todo, 'id'>): Promise<Todo> {
    return this.service.create(body);
  }
}`
    },
    {
      id: 'schema',
      label: 'Schema',
      filename: 'src/model/todo.ts',
      code: `import { Model } from '@travetto/model';

@Model()
export class Todo {
  id: string;
  title: string;
  completed?: boolean;
  priority?: 'low' | 'medium' | 'high';
}`
    },
    {
      id: 'service',
      label: 'Service (DI)',
      filename: 'src/service/todo.ts',
      code: `import { Injectable, Inject } from '@travetto/di';
import { SqliteModelService } from '@travetto/model-sqlite';
import { Todo } from '../model/todo.ts';

@Injectable()
export class TodoService {
  @Inject()
  store: SqliteModelService;

  list(): Promise<Todo[]> {
    return this.store.list(Todo);
  }

  create(input: Omit<Todo, 'id'>): Promise<Todo> {
    return this.store.create(Todo, Todo.from(input));
  }
}`
    },
    {
      id: 'cli',
      label: 'CLI',
      filename: 'support/cli.todo_seed.ts',
      code: `import { CliCommand } from '@travetto/cli';
import { DependencyRegistryIndex } from '@travetto/di';
import { TodoService } from '../src/service/todo.ts';

@CliCommand()
export class TodoSeedCommand {
  title: string;
  priority: 'low' | 'medium' | 'high' = 'medium';

  async main(): Promise<void> {
    const service = await DependencyRegistryIndex.getInstance(TodoService);
    await service.create({ title: this.title, priority: this.priority });
  }
}`
    },
    {
      id: 'test',
      label: 'Test',
      filename: 'test/todo.ts',
      code: `import assert from 'node:assert/strict';
import { Suite, Test } from '@travetto/test';
import { DependencyRegistryIndex } from '@travetto/di';
import { TodoService } from '../src/service/todo.ts';

@Suite()
class TodoSuite {
  @Test()
  async createsTodo() {
    const service = await DependencyRegistryIndex.getInstance(TodoService);
    const created = await service.create({ title: 'Ship v9', priority: 'high' });
    assert.strictEqual(created.title, 'Ship v9');
  }
}`
    }
  ];

  readonly pillars: FeaturePillar[] = [
    {
      id: 'ast',
      title: 'Type-driven contracts',
      description:
        'Your TypeScript types act as the single source of truth for runtime validation, OpenAPI specs, DI wiring, and CLI flag parsing with zero duplicate metadata.'
    },
    {
      id: 'watch',
      title: 'Fast watch & restart',
      description:
        'Incremental compilation watches your workspace and restarts your server automatically on save so changes stay quick to verify.'
    },
    {
      id: 'test',
      title: 'Tests that run as you type',
      description:
        'Run targeted suites via trv test:watch or inline inside the VS Code plugin with fast feedback on every save.'
    },
    {
      id: 'model',
      title: 'Swappable storage backends',
      description:
        'Declare models once with @Model() and move cleanly between SQLite, Postgres, MongoDB, Redis, DynamoDB, or Firestore.'
    }
  ];

  readonly ecosystem: EcosystemCard[] = [
    {
      title: 'Web & APIs',
      titleLink: ['/docs', 'web'],
      description: 'Declarative controllers, typed request binding, middleware, RPC clients, and automatic OpenAPI generation.',
      links: [
        { label: 'HTTP', link: ['/docs', 'web-http'] },
        { label: 'RPC', link: ['/docs', 'web-rpc'] },
        { label: 'OpenAPI', link: ['/docs', 'openapi'] }
      ]
    },
    {
      title: 'Models & Storage',
      titleLink: ['/docs', 'model'],
      description: 'Unified CRUD, query, and indexing contracts backed by pluggable adapters for local dev and production.',
      links: [
        { label: 'SQL', link: ['/docs', 'model-sql'] },
        { label: 'Mongo', link: ['/docs', 'model-mongo'] },
        { label: 'Redis', link: ['/docs', 'model-redis'] },
        { label: 'DynamoDB', link: ['/docs', 'model-dynamodb'] }
      ]
    },
    {
      title: 'Auth & Security',
      titleLink: ['/docs', 'auth'],
      description: 'Composable identity verification and session-backed auth wired cleanly into your web layer.',
      links: [
        { label: 'Web Auth', link: ['/docs', 'auth-web'] },
        { label: 'OIDC', link: ['/docs', 'auth-web-oidc'] },
        { label: 'Sessions', link: ['/docs', 'auth-web-session'] }
      ]
    },
    {
      title: 'DI & Configuration',
      titleLink: ['/docs', 'di'],
      description: 'Lightweight dependency injection and schema-validated configuration classes resolved from env or YAML.',
      links: [
        { label: 'DI', link: ['/docs', 'di'] },
        { label: 'Config', link: ['/docs', 'config'] },
        { label: 'Schema', link: ['/docs', 'schema'] }
      ]
    },
    {
      title: 'CLI & Tooling',
      titleLink: ['/docs', 'cli'],
      description: 'Build schema-validated CLI applications with @CliCommand(), plus dev servers, watch tests, linting, Docker, and Lambda packaging.',
      links: [
        { label: 'CLI', link: ['/docs', 'cli'] },
        { label: 'Test', link: ['/docs', 'test'] },
        { label: 'Pack', link: ['/docs', 'pack'] }
      ]
    },
    {
      title: 'LLM & VS Code Support',
      titleLink: ['/docs', 'llm-support'],
      description: 'Plan-first scaffolding via @travetto/llm-support and an MCP server, paired with first-class VS Code integration.',
      links: [
        { label: 'LLM Support', link: ['/docs', 'llm-support'] },
        { label: 'VS Code Plugin', link: ['/docs', 'vscode-plugin'] }
      ]
    }
  ];

  readonly latestPost = resource({
    loader: (): Promise<LatestBlogPost | undefined> =>
      fetch('/assets/blog/latest.json')
        .then(response => (response.ok ? (response.json() as Promise<LatestBlogPost>) : undefined))
        .catch(() => undefined)
  }).asReadonly();

  constructor(private readonly sanitizer: DomSanitizer) {}

  get activeExample(): CodeExample {
    return this.codeExamples.find(item => item.id === this.activeTabId) ?? this.codeExamples[0];
  }

  get activeHighlightedCode(): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(highlightCode(this.activeExample.code, 'typescript'));
  }

  selectTab(id: string): void {
    this.activeTabId = id;
  }
}
