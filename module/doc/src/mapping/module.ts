export const MODULES = {
  '@travetto/auth': {
    displayName: 'Authentication',
    description: 'Authentication support for the Travetto framework'
  },
  '@travetto/auth-model': {
    displayName: 'Authentication Model',
    description: 'Authentication model support for the Travetto framework'
  },
  '@travetto/auth-session': {
    displayName: 'Auth Session',
    description: 'Session provider for the travetto auth module.'
  },
  '@travetto/auth-web': {
    displayName: 'Web Auth',
    description: 'Web authentication integration support for the Travetto framework'
  },
  '@travetto/auth-web-oidc': {
    displayName: 'Web Auth OIDC',
    description: 'OpenID Connect web authentication integration for the Travetto framework using openid-client v6'
  },
  '@travetto/auth-web-session': {
    displayName: 'Web Auth Session',
    description: 'Web authentication session integration support for the Travetto framework'
  },
  '@travetto/cache': {
    displayName: 'Caching',
    description: 'Caching functionality with decorators for declarative use.'
  },
  '@travetto/cli': {
    displayName: 'Command Line Interface',
    description: 'CLI infrastructure for Travetto framework'
  },
  '@travetto/compiler': {
    displayName: 'Compiler',
    description: 'The compiler infrastructure for the Travetto framework'
  },
  '@travetto/config': {
    displayName: 'Configuration',
    description: 'Configuration support'
  },
  '@travetto/context': {
    displayName: 'Async Context',
    description: 'Async-aware state management, maintaining context across asynchronous calls.'
  },
  '@travetto/di': {
    displayName: 'Dependency Injection',
    description: 'Dependency registration/management and injection support.'
  },
  '@travetto/doc': {
    displayName: 'Documentation',
    description: 'Documentation support for the Travetto framework'
  },
  '@travetto/email': {
    displayName: 'Email',
    description: 'Email transmission module.'
  },
  '@travetto/email-compiler': {
    displayName: 'Email Compilation Support',
    description: 'Email compiling module'
  },
  '@travetto/email-inky': {
    displayName: 'Email Inky Templates',
    description: 'Email Inky templating module'
  },
  '@travetto/email-nodemailer': {
    displayName: 'Email Nodemailer Support',
    description: 'Email transmission module.'
  },
  '@travetto/image': {
    displayName: 'Image',
    description: 'Image support, resizing, and optimization'
  },
  '@travetto/lint': {
    displayName: 'Lint Support',
    description: 'Linting and Formatting integration for Travetto'
  },
  '@travetto/llm-support': {
    displayName: 'LLM Support',
    description: 'Task-oriented synthesized LLM guidance for Travetto modules.'
  },
  '@travetto/log': {
    displayName: 'Logging',
    description: 'Logging framework that integrates at the console.log level.'
  },
  '@travetto/manifest': {
    displayName: 'Manifest',
    description: 'Support for project indexing, manifesting, along with file watching'
  },
  '@travetto/model': {
    displayName: 'Data Modeling Support',
    description: 'Datastore abstraction for core operations.'
  },
  '@travetto/model-dynamodb': {
    displayName: 'DynamoDB Model Support',
    description: 'DynamoDB backing for the travetto model module.'
  },
  '@travetto/model-elasticsearch': {
    displayName: 'Elasticsearch Model Source',
    description: 'Elasticsearch backing for the travetto model module, with real-time modeling support for Elasticsearch mappings.'
  },
  '@travetto/model-file': {
    displayName: 'File Model Support',
    description: 'File system backing for the travetto model module.'
  },
  '@travetto/model-firestore': {
    displayName: 'Firestore Model Support',
    description: 'Firestore backing for the travetto model module.'
  },
  '@travetto/model-indexed': {
    displayName: 'Data Model Indexing Support',
    description: 'Basic indexing support for model sources that support it.'
  },
  '@travetto/model-memory': {
    displayName: 'Memory Model Support',
    description: 'Memory backing for the travetto model module.'
  },
  '@travetto/model-mongo': {
    displayName: 'MongoDB Model Support',
    description: 'Mongo backing for the travetto model module.'
  },
  '@travetto/model-mysql': {
    displayName: 'MySQL Model Service',
    description: 'MySQL backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/model-postgres': {
    displayName: 'PostgreSQL Model Service',
    description: 'PostgreSQL backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/model-query': {
    displayName: 'Data Model Querying',
    description: 'Datastore abstraction for advanced query support.'
  },
  '@travetto/model-query-language': {
    displayName: 'Data Model Query Language',
    description: 'Datastore query language.'
  },
  '@travetto/model-redis': {
    displayName: 'Redis Model Support',
    description: 'Redis backing for the travetto model module.'
  },
  '@travetto/model-s3': {
    displayName: 'S3 Model Support',
    description: 'S3 backing for the travetto model module.'
  },
  '@travetto/model-sql': {
    displayName: 'SQL Model Service',
    description: 'SQL backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/model-sqlite': {
    displayName: 'SQLite Model Service',
    description: 'SQLite backing for the travetto model module, with real-time modeling support for SQL schemas.'
  },
  '@travetto/openapi': {
    displayName: 'OpenAPI Specification',
    description: 'OpenAPI integration support for the Travetto framework'
  },
  '@travetto/pack': {
    displayName: 'Pack',
    description: 'Code packing utilities'
  },
  '@travetto/repo': {
    displayName: 'Repo',
    description: 'Monorepo utilities'
  },
  '@travetto/runtime': {
    displayName: 'Runtime',
    description: 'Runtime for travetto applications.'
  },
  '@travetto/schema': {
    displayName: 'Schema',
    description: 'Data type registry for runtime validation, reflection and binding.'
  },
  '@travetto/schema-faker': {
    displayName: 'Schema Faker',
    description: 'Data generation for schema-registered objects.'
  },
  '@travetto/terminal': {
    displayName: 'Terminal',
    description: 'General terminal support'
  },
  '@travetto/test': {
    displayName: 'Testing',
    description: 'Declarative test framework'
  },
  '@travetto/todo-app': {
    displayName: 'Todo Application',
    description: ''
  },
  '@travetto/transformer': {
    displayName: 'Transformation',
    description: 'Functionality for AST transformations, with transformer registration, and general utils'
  },
  '@travetto/watch': {
    displayName: 'Watch',
    description: 'File system watching for Travetto workspaces and compiled outputs'
  },
  '@travetto/web': {
    displayName: 'Web API',
    description: 'Declarative support for creating Web Applications'
  },
  '@travetto/web-aws-lambda': {
    displayName: 'Web AWS Lambda',
    description: 'Web APIs entry point support for AWS Lambdas.'
  },
  '@travetto/web-http': {
    displayName: 'Web HTTP Server Support',
    description: 'Web HTTP Server Support'
  },
  '@travetto/web-rpc': {
    displayName: 'Web RPC Support',
    description: 'RPC support for a Web Application'
  },
  '@travetto/web-upload': {
    displayName: 'Web Upload Support',
    description: 'Provides integration between the travetto asset and web module.'
  },
  '@travetto/worker': {
    displayName: 'Worker',
    description: 'Process management utilities, with a focus on inter-process communication'
  }
};
