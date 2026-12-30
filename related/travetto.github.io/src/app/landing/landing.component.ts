import { Component } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';

import { highlightCode } from '../highlight';

interface CodeExample {
  id: string;
  label: string;
  filename: string;
  code: string;
}

interface FeaturePillar {
  eyebrow: string;
  title: string;
  description: string;
  image: string;
  alt: string;
}

interface EcosystemCard {
  title: string;
  description: string;
  link: string;
  tag: string;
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
      eyebrow: 'Live Reloading',
      title: 'Zero-latency development feedback',
      description:
        'Travetto integrates directly with the runtime so routes, controllers, services, and config reload on save without tearing down your whole server.',
      image: '/assets/landing/realtime-routes.gif',
      alt: 'Live reloading routes in Travetto'
    },
    {
      eyebrow: 'Inline Testing',
      title: 'Unit tests that run as you type',
      description:
        'Run targeted suites via CLI or inline inside the VS Code plugin on every save, keeping the feedback loop measured in milliseconds.',
      image: '/assets/landing/testing.png',
      alt: 'Inline test runner in VS Code'
    },
    {
      eyebrow: 'Interactive Modeling',
      title: 'Swappable storage backends with real types',
      description:
        'Declare models once with @Model() and @Schema(). Changes propagate immediately across SQL, Redis, DynamoDB, Firestore, Elasticsearch, or in-memory stores.',
      image: '/assets/landing/modeling.png',
      alt: 'Interactive model definition in Travetto'
    },
    {
      eyebrow: 'AST Transformations',
      title: 'More capability, less boilerplate',
      description:
        'Rich TypeScript type information is captured at compile time so validation, OpenAPI specs, DI wiring, and CLI parsing work without duplicate annotations.',
      image: '/assets/landing/ast.png',
      alt: 'TypeScript AST transformation pipeline'
    }
  ];

  readonly ecosystem: EcosystemCard[] = [
    {
      tag: 'HTTP / RPC / OpenAPI',
      title: 'Web & APIs',
      description: 'Declarative controllers, typed request binding, middleware, RPC clients, and automatic OpenAPI generation.',
      link: '/docs/web'
    },
    {
      tag: 'SQL · Redis · DynamoDB · Firestore',
      title: 'Models & Storage',
      description: 'Unified CRUD, query, and indexing contracts backed by pluggable adapters for local dev and production.',
      link: '/docs/model'
    },
    {
      tag: 'OIDC · Sessions · Passport',
      title: 'Auth & Security',
      description: 'Composable identity verification and session-backed auth wired cleanly into your web layer.',
      link: '/docs/auth'
    },
    {
      tag: 'Core Architecture',
      title: 'DI & Configuration',
      description: 'Lightweight dependency injection and schema-validated configuration classes resolved from env or YAML.',
      link: '/docs/di'
    },
    {
      tag: 'Typed CLI Apps · Test · Pack',
      title: 'CLI & Tooling',
      description: 'Build schema-validated CLI applications with @CliCommand(), plus dev servers, watch tests, linting, Docker, and Lambda packaging.',
      link: '/docs/cli'
    },
    {
      tag: 'MCP · Guided Workflows',
      title: 'LLM & VS Code Support',
      description: 'Plan-first scaffolding via @travetto/llm-support and an MCP server, paired with first-class VS Code integration.',
      link: '/docs/tools/llm-support'
    }
  ];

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
