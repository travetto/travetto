import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

interface ModuleLink {
  label: string;
  path: string;
}

type ModuleTone = 'web' | 'model' | 'query' | 'auth' | 'core' | 'foundation' | 'email' | 'app' | 'tools';

interface ModuleGroupCard {
  title: string;
  tone: ModuleTone;
  titlePath?: string;
  description: string;
  links: ModuleLink[];
}

@Component({
  selector: 'app-module-chart',
  imports: [RouterLink],
  templateUrl: './module-chart.component.html',
  styleUrls: ['./module-chart.component.css']
})
export class ModuleChartComponent {
  readonly groups: ModuleGroupCard[] = [
    {
      title: 'Web & APIs',
      tone: 'web',
      titlePath: 'web',
      description: 'Declarative controllers, typed request binding, middleware, file uploads, RPC clients, Lambda adapters, and OpenAPI generation.',
      links: [
        { label: 'HTTP Server', path: 'web-http' },
        { label: 'RPC', path: 'web-rpc' },
        { label: 'Upload', path: 'web-upload' },
        { label: 'AWS Lambda', path: 'web-aws-lambda' },
        { label: 'OpenAPI', path: 'openapi' }
      ]
    },
    {
      title: 'Models & Storage',
      tone: 'model',
      titlePath: 'model',
      description: 'Unified CRUD, blob, and indexing contracts backed by swappable adapters for local development and cloud production.',
      links: [
        { label: 'Memory', path: 'model-memory' },
        { label: 'File', path: 'model-file' },
        { label: 'Redis', path: 'model-redis' },
        { label: 'DynamoDB', path: 'model-dynamodb' },
        { label: 'Firestore', path: 'model-firestore' },
        { label: 'S3', path: 'model-s3' },
        { label: 'Indexed', path: 'model-indexed' }
      ]
    },
    {
      title: 'Query & Databases',
      tone: 'query',
      titlePath: 'model-query',
      description: 'Type-safe query filters, sorting, facets, and full-text search across relational and document databases.',
      links: [
        { label: 'SQL', path: 'model-sql' },
        { label: 'SQLite', path: 'model-sqlite' },
        { label: 'Postgres', path: 'model-postgres' },
        { label: 'MySQL', path: 'model-mysql' },
        { label: 'Mongo', path: 'model-mongo' },
        { label: 'Elasticsearch', path: 'model-elasticsearch' },
        { label: 'Query Language', path: 'model-query-language' }
      ]
    },
    {
      title: 'Auth & Security',
      tone: 'auth',
      titlePath: 'auth',
      description: 'Composable identity verification, OIDC integration, and session-backed auth wired cleanly into your web layer.',
      links: [
        { label: 'Web Auth', path: 'auth-web' },
        { label: 'OIDC', path: 'auth-web-oidc' },
        { label: 'Web Session', path: 'auth-web-session' },
        { label: 'Session', path: 'auth-session' },
        { label: 'Auth Model', path: 'auth-model' }
      ]
    },
    {
      title: 'Core Runtime',
      tone: 'core',
      description: 'Dependency injection, schema-validated config, async context, typed CLI apps, testing, terminal UI, and background workers.',
      links: [
        { label: 'DI', path: 'di' },
        { label: 'Config', path: 'config' },
        { label: 'Context', path: 'context' },
        { label: 'CLI', path: 'cli' },
        { label: 'Test', path: 'test' },
        { label: 'Terminal', path: 'terminal' },
        { label: 'Worker', path: 'worker' }
      ]
    },
    {
      title: 'Foundation',
      tone: 'foundation',
      description: 'The shared building blocks underneath every module: runtime utilities, type-driven schema registry, compiler, and manifest.',
      links: [
        { label: 'Runtime', path: 'runtime' },
        { label: 'Schema', path: 'schema' },
        { label: 'Compiler', path: 'compiler' },
        { label: 'Manifest', path: 'manifest' }
      ]
    },
    {
      title: 'Email',
      tone: 'email',
      titlePath: 'email',
      description: 'Compile responsive HTML email templates with Inky markup and deliver them through pluggable transports like Nodemailer.',
      links: [
        { label: 'Compiler', path: 'email-compiler' },
        { label: 'Inky', path: 'email-inky' },
        { label: 'Nodemailer', path: 'email-nodemailer' }
      ]
    },
    {
      title: 'Application Utilities',
      tone: 'app',
      description: 'Drop-in building blocks for caching, image processing, structured logging, and generating realistic test fixtures.',
      links: [
        { label: 'Cache', path: 'cache' },
        { label: 'Image', path: 'image' },
        { label: 'Log', path: 'log' },
        { label: 'Schema Faker', path: 'schema-faker' }
      ]
    },
    {
      title: 'Tools & Editor',
      tone: 'tools',
      description: 'Build deployable artifacts, enforce code quality, scaffold apps with @travetto/llm-support and MCP, and develop in VS Code.',
      links: [
        { label: 'Pack', path: 'pack' },
        { label: 'Lint Support', path: 'lint' },
        { label: 'LLM Support', path: 'llm-support' },
        { label: 'VS Code Plugin', path: 'vscode-plugin' }
      ]
    }
  ];
}
