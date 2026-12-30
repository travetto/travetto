export const MODULES = {
  '@travetto/auth': {
    name: '@travetto/auth',
    folder: '@travetto/auth',
    displayName: 'Authentication',
    description: 'Authentication support for the Travetto framework'
  },
  '@travetto/auth-model': {
    name: '@travetto/auth-model',
    folder: '@travetto/auth-model',
    displayName: 'Authentication Model',
    description: 'Authentication model support for the Travetto framework'
  },
  '@travetto/auth-session': {
    name: '@travetto/auth-session',
    folder: '@travetto/auth-session',
    displayName: 'Auth Session',
    description: 'Session provider for the travetto auth module.'
  },
  '@travetto/auth-web': {
    name: '@travetto/auth-web',
    folder: '@travetto/auth-web',
    displayName: 'Web Auth',
    description: 'Web authentication integration support for the Travetto framework'
  },
  '@travetto/auth-web-oidc': {
    name: '@travetto/auth-web-oidc',
    folder: '@travetto/auth-web-oidc',
    displayName: 'Web Auth OIDC',
    description: 'OpenID Connect web authentication integration for the Travetto framework using openid-client v6'
  },
  '@travetto/auth-web-session': {
    name: '@travetto/auth-web-session',
    folder: '@travetto/auth-web-session',
    displayName: 'Web Auth Session',
    description: 'Web authentication session integration support for the Travetto framework'
  },
  '@travetto/cache': {
    name: '@travetto/cache',
    folder: '@travetto/cache',
    displayName: 'Caching',
    description: 'Caching functionality with decorators for declarative use.'
  },
  '@travetto/cli': {
    name: '@travetto/cli',
    folder: '@travetto/cli',
    displayName: 'Command Line Interface',
    description: 'CLI infrastructure for Travetto framework'
  },
  '@travetto/compiler': {
    name: '@travetto/compiler',
    folder: '@travetto/compiler',
    displayName: 'Compiler',
    description: 'The compiler infrastructure for the Travetto framework'
  },
  '@travetto/config': {
    name: '@travetto/config',
    folder: '@travetto/config',
    displayName: 'Configuration',
    description: 'Configuration support'
  },
  '@travetto/context': {
    name: '@travetto/context',
    folder: '@travetto/context',
    displayName: 'Async Context',
    description: 'Async-aware state management, maintaining context across asynchronous calls.'
  },
  '@travetto/di': {
    name: '@travetto/di',
    folder: '@travetto/di',
    displayName: 'Dependency Injection',
    description: 'Dependency registration/management and injection support.'
  },
  '@travetto/doc': {
    name: '@travetto/doc',
    folder: '@travetto/doc',
    displayName: 'Documentation',
    description: 'Documentation support for the Travetto framework'
  },
  '@travetto/email': {
    name: '@travetto/email',
    folder: '@travetto/email',
    displayName: 'Email',
    description: 'Email transmission module.'
  },
  '@travetto/email-compiler': {
    name: '@travetto/email-compiler',
    folder: '@travetto/email-compiler',
    displayName: 'Email Compilation Support',
    description: 'Email compiling module'
  },
  '@travetto/email-inky': {
    name: '@travetto/email-inky',
    folder: '@travetto/email-inky',
    displayName: 'Email Inky Templates',
    description: 'Email Inky templating module'
  },
  '@travetto/email-nodemailer': {
    name: '@travetto/email-nodemailer',
    folder: '@travetto/email-nodemailer',
    displayName: 'Email Nodemailer Support',
    description: 'Email transmission module.'
  },
  '@travetto/image': {
    name: '@travetto/image',
    folder: '@travetto/image',
    displayName: 'Image',
    description: 'Image support, resizing, and optimization'
  },
  '@travetto/lint': {
    name: '@travetto/lint',
    folder: '@travetto/lint',
    displayName: 'Lint Support',
    description: 'Linting and Formatting integration for Travetto'
  },
  '@travetto/llm-support': {
    name: '@travetto/llm-support',
    folder: '@travetto/llm-support',
    displayName: 'LLM Support',
    description: 'Task-oriented synthesized LLM guidance for Travetto modules.'
  },
  '@travetto/log': {
    name: '@travetto/log',
    folder: '@travetto/log',
    displayName: 'Logging',
    description: 'Logging framework that integrates at the console.log level.'
  },
  '@travetto/manifest': {
    name: '@travetto/manifest',
    folder: '@travetto/manifest',
    displayName: 'Manifest',
    description: 'Support for project indexing, manifesting, along with file watching'
  },
  '@travetto/model': {
    name: '@travetto/model',
    folder: '@travetto/model',
    displayName: 'Data Modeling Support',
    description: 'Datastore abstraction for core operations.'
  },
  '@travetto/model-dynamodb': {
    name: '@travetto/model-dynamodb',
    folder: '@travetto/model-dynamodb',
    displayName: 'DynamoDB Model Support',
    description: 'DynamoDB backing for the travetto model module.'
  },
  '@travetto/model-elasticsearch': {
    name: '@travetto/model-elasticsearch',
    folder: '@travetto/model-elasticsearch',
    displayName: 'Elasticsearch Model Source',
    description: 'Elasticsearch backing for the travetto model module, with real-time modeling support for Elasticsearch mappings.'
  },
  '@travetto/model-file': {
    name: '@travetto/model-file',
    folder: '@travetto/model-file',
    displayName: 'File Model Support',
    description: 'File system backing for the travetto model module.'
  },
  '@travetto/model-firestore': {
    name: '@travetto/model-firestore',
    folder: '@travetto/model-firestore',
    displayName: 'Firestore Model Support',
    description: 'Firestore backing for the travetto model module.'
  },
  '@travetto/model-indexed': {
    name: '@travetto/model-indexed',
    folder: '@travetto/model-indexed',
    displayName: 'Data Model Indexing Support',
    description: 'Basic indexing support for model sources that support it.'
  },
  '@travetto/model-memory': {
    name: '@travetto/model-memory',
    folder: '@travetto/model-memory',
    displayName: 'Memory Model Support',
    description: 'Memory backing for the travetto model module.'
  },
  '@travetto/model-mongo': {
    name: '@travetto/model-mongo',
    folder: '@travetto/model-mongo',
    displayName: 'MongoDB Model Support',
    description: 'Mongo backing for the travetto model module.'
  },
  '@travetto/model-mysql': {
    name: '@travetto/model-mysql',
    folder: '@travetto/model-mysql',
    displayName: 'MySQL Model Service',
    description: 'MySQL backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/model-postgres': {
    name: '@travetto/model-postgres',
    folder: '@travetto/model-postgres',
    displayName: 'PostgreSQL Model Service',
    description: 'PostgreSQL backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/model-query': {
    name: '@travetto/model-query',
    folder: '@travetto/model-query',
    displayName: 'Data Model Querying',
    description: 'Datastore abstraction for advanced query support.'
  },
  '@travetto/model-query-language': {
    name: '@travetto/model-query-language',
    folder: '@travetto/model-query-language',
    displayName: 'Data Model Query Language',
    description: 'Datastore query language.'
  },
  '@travetto/model-redis': {
    name: '@travetto/model-redis',
    folder: '@travetto/model-redis',
    displayName: 'Redis Model Support',
    description: 'Redis backing for the travetto model module.'
  },
  '@travetto/model-s3': {
    name: '@travetto/model-s3',
    folder: '@travetto/model-s3',
    displayName: 'S3 Model Support',
    description: 'S3 backing for the travetto model module.'
  },
  '@travetto/model-sql': {
    name: '@travetto/model-sql',
    folder: '@travetto/model-sql',
    displayName: 'SQL Model Service',
    description: 'SQL backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/model-sqlite': {
    name: '@travetto/model-sqlite',
    folder: '@travetto/model-sqlite',
    displayName: 'SQLite Model Service',
    description: 'SQLite backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/openapi': {
    name: '@travetto/openapi',
    folder: '@travetto/openapi',
    displayName: 'OpenAPI Specification',
    description: 'OpenAPI integration support for the Travetto framework'
  },
  '@travetto/pack': {
    name: '@travetto/pack',
    folder: '@travetto/pack',
    displayName: 'Pack',
    description: 'Code packing utilities'
  },
  '@travetto/repo': {
    name: '@travetto/repo',
    folder: '@travetto/repo',
    displayName: 'Repo',
    description: 'Monorepo utilities'
  },
  '@travetto/runtime': {
    name: '@travetto/runtime',
    folder: '@travetto/runtime',
    displayName: 'Runtime',
    description: 'Runtime for travetto applications.'
  },
  '@travetto/schema': {
    name: '@travetto/schema',
    folder: '@travetto/schema',
    displayName: 'Schema',
    description: 'Data type registry for runtime validation, reflection and binding.'
  },
  '@travetto/schema-faker': {
    name: '@travetto/schema-faker',
    folder: '@travetto/schema-faker',
    displayName: 'Schema Faker',
    description: 'Data generation for schema-registered objects.'
  },
  '@travetto/terminal': {
    name: '@travetto/terminal',
    folder: '@travetto/terminal',
    displayName: 'Terminal',
    description: 'General terminal support'
  },
  '@travetto/test': {
    name: '@travetto/test',
    folder: '@travetto/test',
    displayName: 'Testing',
    description: 'Declarative test framework'
  },
  '@travetto/todo-app': {
    name: '@travetto/todo-app',
    folder: '@travetto/todo-app',
    displayName: 'Todo Application',
    description: ''
  },
  '@travetto/transformer': {
    name: '@travetto/transformer',
    folder: '@travetto/transformer',
    displayName: 'Transformation',
    description: 'Functionality for AST transformations, with transformer registration, and general utils'
  },
  '@travetto/watch': {
    name: '@travetto/watch',
    folder: '@travetto/watch',
    displayName: 'Watch',
    description: 'File system watching for Travetto workspaces and compiled outputs'
  },
  '@travetto/web': {
    name: '@travetto/web',
    folder: '@travetto/web',
    displayName: 'Web API',
    description: 'Declarative support for creating Web Applications'
  },
  '@travetto/web-aws-lambda': {
    name: '@travetto/web-aws-lambda',
    folder: '@travetto/web-aws-lambda',
    displayName: 'Web AWS Lambda',
    description: 'Web APIs entry point support for AWS Lambdas.'
  },
  '@travetto/web-http': {
    name: '@travetto/web-http',
    folder: '@travetto/web-http',
    displayName: 'Web HTTP Server Support',
    description: 'Web HTTP Server Support'
  },
  '@travetto/web-rpc': {
    name: '@travetto/web-rpc',
    folder: '@travetto/web-rpc',
    displayName: 'Web RPC Support',
    description: 'RPC support for a Web Application'
  },
  '@travetto/web-upload': {
    name: '@travetto/web-upload',
    folder: '@travetto/web-upload',
    displayName: 'Web Upload Support',
    description: 'Provides integration between the travetto asset and web module.'
  },
  '@travetto/worker': {
    name: '@travetto/worker',
    folder: '@travetto/worker',
    displayName: 'Worker',
    description: 'Process management utilities, with a focus on inter-process communication'
  }
};
