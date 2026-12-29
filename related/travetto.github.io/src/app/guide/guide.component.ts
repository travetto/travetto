import { Component } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { RouterLink } from '@angular/router';

import { highlightCode, type SupportedLanguage } from '../highlight';

type GuideMode = 'manual' | 'ai';

@Component({
  selector: 'app-guide',
  templateUrl: './guide.component.html',
  styleUrls: ['./guide.component.css'],
  imports: [RouterLink]
})
export class QuickstartGuideComponent {
  mode: GuideMode = 'manual';
  copiedKey = '';

  readonly installSnippet = 'npm install @travetto/cli @travetto/web-http @travetto/model-memory @travetto/schema';
  readonly modelSnippet = `import { Model } from '@travetto/model';
import { Schema } from '@travetto/schema';

@Schema()
@Model()
export class Todo {
  id: string;
  title: string;
  completed?: boolean;
}`;
  readonly controllerSnippet = `import { Controller, Get, Post } from '@travetto/web';
import { Inject } from '@travetto/di';
import type { ModelCrudSupport } from '@travetto/model';
import { Todo } from '../model/todo.ts';

@Controller('/todo')
export class TodoController {
  @Inject()
  store: ModelCrudSupport;

  @Get('/')
  list(): Promise<Todo[]> {
    return this.store.list(Todo);
  }

  @Post('/')
  create(body: Omit<Todo, 'id'>): Promise<Todo> {
    return this.store.create(Todo, Todo.from(body));
  }
}`;
  readonly runSnippet = 'npx trv web:http';

  readonly llmInstallSnippet = 'npm install @travetto/cli @travetto/llm-support';
  readonly llmFlowSnippet = `npx trv llm:support:recommend
npx trv llm:support:plan --operations project-bootstrap
npx trv llm:support:execute --operations project-bootstrap --apply
npx trv lint --fix`;
  readonly llmPromptSnippet = `Using @travetto/llm-support (or the MCP server via \`npx trv llm:support:mcp\`), bootstrap a new Travetto web API with a Todo model, CRUD controller backed by @travetto/model-memory, and a passing unit test suite.`;

  constructor(private readonly sanitizer: DomSanitizer) {}

  highlight(code: string, language: SupportedLanguage): SafeHtml {
    return this.sanitizer.bypassSecurityTrustHtml(highlightCode(code, language));
  }

  setMode(mode: GuideMode): void {
    this.mode = mode;
  }

  copy(key: string, value: string): void {
    navigator.clipboard?.writeText(value).then(() => {
      this.copiedKey = key;
      setTimeout(() => {
        if (this.copiedKey === key) {
          this.copiedKey = '';
        }
      }, 2000);
    });
  }
}
