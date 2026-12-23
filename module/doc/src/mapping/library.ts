export const LIBRARIES = {
  Travetto: { title: 'Travetto', href: 'https://travetto.dev' },
  Typescript: { title: 'Typescript', href: 'https://typescriptlang.org' },
  Javascript: { title: 'Javascript', href: 'https://developer.mozilla.org/en-US/docs/Web/JavaScript' },
  Node: { title: 'Node', href: 'https://nodejs.org' },
  TravettoPlugin: { title: 'VSCode plugin', href: 'https://marketplace.visualstudio.com/items?itemName=arcsine.travetto-plugin' },
  Npm: { title: 'Npm', href: 'https://docs.npmjs.com/downloading-and-installing-node-js-and-npm' },
  Yarn: { title: 'Yarn', href: 'https://yarnpkg.com' },
  Pnpm: { title: 'Pnpm', href: 'https://pnpm.io/' },
  Oxlint: { title: 'Oxlint', href: 'https://oxc.rs/docs/guide/usage/linter.html' },
  Oxfmt: { title: 'Oxfmt', href: 'https://oxc.rs/docs/guide/usage/formatter.html' },
  CSpell: { title: 'CSpell', href: 'https://cspell.org' },
  Rollup: { title: 'Rollup', href: 'https://rollupjs.org/' },
  Rolldown: { title: 'Rolldown', href: 'https://rolldown.rs/' },
  TSConfig: { title: 'TS Config', href: 'https://www.typescriptlang.org/docs/handbook/tsconfig-json.html' },

  // Module
  CommonJS: { title: 'CommonJS', href: 'https://nodejs.org/api/modules.html' },
  EcmascriptModule: { title: 'Ecmascript Module', href: 'https://nodejs.org/api/esm.html' },
  PackageJson: { title: 'Package JSON', href: 'https://docs.npmjs.com/cli/v9/configuring-npm/package-json' },

  // Download
  NodeDownload: { title: 'Node', href: 'https://nodejs.org/en/download/current/' },
  MongoDownload: { title: 'Mongodb', href: 'https://docs.mongodb.com/manual/administration/install-community/' },
  VSCodeDownload: { title: 'VSCode', href: 'https://code.visualstudio.com/download' },

  // Data formats
  YAML: { title: 'YAML', href: 'https://en.wikipedia.org/wiki/YAML' },
  JSON: { title: 'JSON', href: 'https://www.json.org' },
  Base64: { title: 'Base64', href: 'https://en.wikipedia.org/wiki/Base64' },
  TAP: { title: 'TAP 13', href: 'https://testanything.org/tap-version-13-specification.html' },
  XUnit: { title: 'xUnit', href: 'https://en.wikipedia.org/wiki/XUnit' },
  Markdown: { title: 'Markdown', href: 'https://en.wikipedia.org/wiki/Markdown' },
  HTML: { title: 'HTML', href: 'https://en.wikipedia.org/wiki/HTML' },
  JSX: { title: 'JSX', href: 'https://en.wikipedia.org/wiki/JSX_(JavaScript)' },

  // Info
  DependencyInjection: { title: 'Dependency injection', href: 'https://en.wikipedia.org/wiki/Dependency_injection' },
  OpenAPI: { title: 'OpenAPI', href: 'https://github.com/OAI/OpenAPI-Specification' },
  JSDoc: { title: 'JSDoc', href: 'http://usejsdoc.org/about-getting-started.html' },
  CodeLens: {
    title: 'CodeLens',
    href: 'https://code.visualstudio.com/api/language-extensions/programmatic-language-features#codelens-show-actionable-context-information-within-source-code'
  },
  ORM: { title: 'Object Relationship Mapping', href: 'https://en.wikipedia.org/wiki/Object%E2%80%93relational_mapping' },
  UUID: { title: 'UUID', href: 'https://en.wikipedia.org/wiki/Universally_unique_identifier' },

  // Node
  NodeProcess: { title: 'process', href: 'https://nodejs.org/api/process.html' },
  NodeChildProcess: { title: 'child_process', href: 'https://nodejs.org/api/child_process.html' },
  NodeAsyncHooks: { title: 'async_hooks', href: 'https://nodejs.org/api/async_hooks.html' },
  NodeHttp: { title: 'http', href: 'https://nodejs.org/api/http.html' },
  NodePath: { title: 'path', href: 'https://nodejs.org/api/path.html' },
  NodeHttps: { title: 'https', href: 'https://nodejs.org/api/https.html' },
  NodeHttp2: { title: 'http2', href: 'https://nodejs.org/api/http2.html' },
  NodeConsole: { title: 'console', href: 'https://nodejs.org/api/console.html' },
  NodeAssert: { title: 'assert', href: 'https://nodejs.org/api/assert.html' },
  NodeEventEmitter: { title: 'EventEmitter', href: 'https://nodejs.org/api/events.html#class-eventemitter' },
  NodeBuffer: { title: 'Buffer', href: 'https://nodejs.org/api/buffer.html' },
  NodeZlib: { title: 'Buffer', href: 'https://nodejs.org/api/zlib.html' },
  NodeFile: { title: 'Buffer', href: 'https://nodejs.org/api/buffer.html#class-file' },

  // Cloud
  AwsCloudwatch: { title: 'AWS Cloudwatch', href: 'https://aws.amazon.com/cloudwatch/' },
  AwsLambda: { title: 'AWS Lambda', href: 'https://aws.amazon.com/lambda/' },

  // Utils
  Lodash: { title: 'lodash', href: 'https://lodash.com' },
  Docker: { title: 'docker', href: 'https://www.docker.com/community-edition' },
  Debug: { title: 'debug', href: 'https://www.npmjs.com/package/debug' },
  OpenAPIGenerator: { title: 'OpenAPI client generation tools', href: 'https://github.com/OpenAPITools/openapi-generator' },
  Gaze: { title: 'gaze', href: 'https://github.com/shama/gaze' },
  Chokidar: { title: 'chokidar', href: 'https://github.com/paulmillr/chokidar' },
  Faker: { title: 'faker', href: 'https://github.com/faker-js/faker' },
  Yeoman: { title: 'yeoman', href: 'http://yeoman.io' },
  Commander: { title: 'commander', href: 'https://www.npmjs.com/package/commander' },
  Curl: { title: 'curl', href: 'https://curl.haxx.se/' },
  Fetch: { title: 'fetch', href: 'https://nodejs.org/api/globals.html#fetch' },
  ParcelWatcher: { title: '@parcel/watcher', href: 'https://www.npmjs.com/package/@parcel/watcher' },
  Preact: { title: 'preact', href: 'https://preactjs.com' },
  NodeYaml: { title: 'yaml', href: 'https://github.com/eemeli/yaml' },
  OpenSSL: { title: 'OpenSSL', href: 'https://docs.openssl.org/master/man1/' },

  // JWT
  JWT: { title: 'JWT', href: 'https://jwt.io/' },

  // Email
  NodeMailer: { title: 'nodemailer', href: 'https://nodemailer.com/about/' },
  Inky: { title: 'inky', href: 'https://github.com/zurb/inky' },
  Sass: { title: 'sass', href: 'https://github.com/sass/dart-sass' },
  Mustache: { title: 'mustache', href: 'https://github.com/janl/mustache.js/' },

  // Image
  ImageMagick: { title: 'ImageMagick', href: 'https://imagemagick.org/index.php' },
  Sharp: { title: 'sharp', href: 'https://sharp.pixelplumbing.com/' },

  // Dbs
  MongoDB: { title: 'mongodb', href: 'https://mongodb.com' },
  S3: { title: 's3', href: 'https://aws.amazon.com/documentation/s3/' },
  Redis: { title: 'redis', href: 'https://redis.io' },
  Memcached: { title: 'memcached', href: 'https://memcached.org' },
  Elasticsearch: { title: 'elasticsearch', href: 'https://elastic.co' },
  SQL: { title: 'SQL', href: 'https://en.wikipedia.org/wiki/SQL' },
  MySQL: { title: 'MySQL', href: 'https://www.mysql.com/' },
  Postgres: { title: 'Postgres', href: 'https://postgresql.org' },
  DynamoDB: { title: 'DynamoDB', href: 'https://aws.amazon.com/dynamodb/' },
  Firestore: { title: 'Firestore', href: 'https://firebase.google.com/docs/firestore' },
  SQLite: { title: 'SQLite', href: 'https://www.sqlite.org/' },

  // Web
  Connect: { title: 'connect', href: 'https://github.com/senchalabs/connect' },
  Express: { title: 'express', href: 'https://expressjs.com' },
  OpenIdClient: { title: 'openid-client', href: 'https://github.com/panva/openid-client' },
  Passport: { title: 'passport', href: 'http://passportjs.org' },
  Busboy: { title: '@fastify/busboy', href: 'https://github.com/fastify/busboy' },
  Cookies: { title: 'cookies', href: 'https://www.npmjs.com/package/cookies' },
  ServerlessExpress: { title: 'aws-serverless-express', href: 'https://github.com/awslabs/aws-serverless-express/blob/master/README.md' },
  AwsLambdaFastify: { title: '@fastify/aws-lambda', href: 'https://github.com/fastify/aws-lambda-fastify/blob/master/README.md' },
  Fastify: { title: 'fastify', href: 'https://www.fastify.io/' },
  Koa: { title: 'koa', href: 'https://koajs.com/' }
} as const;
