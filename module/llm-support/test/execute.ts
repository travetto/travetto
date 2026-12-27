import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { FileLoader, JSONUtil, RuntimeResources } from '@travetto/runtime';
import { SchemaValidator } from '@travetto/schema';
import { assert, Suite, Test } from '@travetto/test';

import { executeOperations, getUnimplementedOperations } from '../src/execute.ts';
import { recommendOperations } from '../src/recommendation.ts';
import { PackageJsonSchema } from '../src/template-shapes.ts';

async function readSnippet(name: string): Promise<string> {
  return RuntimeResources.readUTF8(`snippets/code/${name}`);
}

async function renderSnippet(name: string, params: Record<string, string> = {}): Promise<string> {
  const source = await readSnippet(name);
  return source.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_all, key: string) => params[key] ?? '');
}

type TargetContext = {
  target: string;
  loader: FileLoader;
};

async function createTarget(prefix: string): Promise<TargetContext> {
  const target = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  return { target, loader: new FileLoader([target]) };
}

async function assertFilesExist(loader: FileLoader, files: string[]): Promise<void> {
  for (const file of files) {
    await loader.resolve(file);
  }
}

@Suite()
class LlmSupportExecuteTest {
  @Test()
  async dryRunDoesNotCreateFiles() {
    const { target, loader } = await createTarget('llm-support-dry-run-');

    const output = await executeOperations({
      operations: ['project-bootstrap'],
      targetDir: target,
      dryRun: true
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'planned');
    assert.anySatisfy(output.artifacts, item => item.file.endsWith('package.json'));

    await assert.rejects(() => loader.resolve('resources/application.yml'), /Unable to find/);

    await assert.rejects(() => loader.resolve('package.json'), /Unable to find/);
  }

  @Test()
  async projectBootstrapCreatesPackageAndCoreFiles() {
    const { target, loader } = await createTarget('llm-support-bootstrap-');

    const output = await executeOperations({
      operations: ['project-bootstrap'],
      targetDir: target,
      dryRun: false,
      projectName: 'sample-bootstrap-app'
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');

    await assertFilesExist(loader, [
      'package.json',
      'tsconfig.json',
      '.gitignore',
      'resources/application.yml',
      'src/service/home.ts',
      'src/web/home.ts',
      '.agents/AGENTS.md'
    ]);

    const tsconfig: { extends?: string } = JSONUtil.fromUTF8(await loader.readUTF8('tsconfig.json'));
    assert.strictEqual(tsconfig.extends, '@travetto/transformer/tsconfig.trv.json');

    const gitignore = await loader.readUTF8('.gitignore');
    assert.includes(gitignore, 'node_modules/');
    assert.includes(gitignore, 'dist/');
    assert.includes(gitignore, '.trv/');
    assert.includes(gitignore, '*.tsbuildinfo');
    assert.includes(gitignore, 'local.yml');

    const pkgRaw: {
      name?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    } = JSONUtil.fromUTF8(await loader.readUTF8('package.json'));

    assert.strictEqual(pkgRaw.name, 'sample-bootstrap-app');
    assert.strictEqual(pkgRaw.scripts?.start, 'trv web:http');
    assert.strictEqual(pkgRaw.scripts?.test, 'trv test');
    assert.ok(pkgRaw.dependencies?.['@travetto/web']);
    assert.ok(pkgRaw.dependencies?.['@travetto/web-http']);
    assert.ok(pkgRaw.dependencies?.['@travetto/di']);
    assert.ok(pkgRaw.devDependencies?.['@travetto/cli']);
    assert.ok(pkgRaw.devDependencies?.['@travetto/compiler']);
  }

  @Test()
  async projectBootstrapCreatesMonorepoLayout() {
    const { target, loader } = await createTarget('llm-support-bootstrap-mono-');

    const output = await executeOperations({
      operations: ['project-bootstrap'],
      targetDir: target,
      dryRun: false,
      projectName: 'sample-mono-app',
      monorepo: true
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');

    await assertFilesExist(loader, [
      'package.json',
      'tsconfig.json',
      '.gitignore',
      'packages/app/package.json',
      'packages/app/resources/application.yml',
      'packages/app/src/service/home.ts',
      'packages/app/src/web/home.ts',
      '.agents/AGENTS.md'
    ]);

    const tsconfig: { extends?: string } = JSONUtil.fromUTF8(await loader.readUTF8('tsconfig.json'));
    assert.strictEqual(tsconfig.extends, '@travetto/transformer/tsconfig.trv.json');

    const gitignore = await loader.readUTF8('.gitignore');
    assert.includes(gitignore, 'dist/');
    assert.includes(gitignore, '.trv/');

    const rootPkgRaw: {
      name?: string;
      workspaces?: string[];
      scripts?: Record<string, string>;
    } = JSONUtil.fromUTF8(await loader.readUTF8('package.json'));
    const appPkgRaw: {
      name?: string;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    } = JSONUtil.fromUTF8(await loader.readUTF8('packages/app/package.json'));

    assert.strictEqual(rootPkgRaw.name, 'sample-mono-app');
    assert.ok(rootPkgRaw.workspaces);
    assert.includes(rootPkgRaw.workspaces, 'packages/*');
    assert.strictEqual(rootPkgRaw.scripts?.start, 'npm run -w sample-mono-app-app start');
    assert.strictEqual(rootPkgRaw.scripts?.test, 'npm run -w sample-mono-app-app test');

    assert.strictEqual(appPkgRaw.name, 'sample-mono-app-app');
    assert.ok(appPkgRaw.dependencies?.['@travetto/web']);
    assert.ok(appPkgRaw.dependencies?.['@travetto/web-http']);
    assert.ok(appPkgRaw.devDependencies?.['@travetto/cli']);
  }

  @Test()
  async projectBootstrapSupportsCustomMonorepoWorkspace() {
    const { target, loader } = await createTarget('llm-support-bootstrap-mono-custom-');

    const output = await executeOperations({
      operations: ['project-bootstrap'],
      targetDir: target,
      dryRun: false,
      projectName: 'sample-mono-custom',
      monorepo: true,
      workspacePath: 'packages/api',
      workspaceName: 'sample-mono-workspace'
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');

    await assertFilesExist(loader, [
      'package.json',
      'packages/api/package.json',
      'packages/api/resources/application.yml',
      '.agents/AGENTS.md'
    ]);

    const rootPkgRaw: {
      scripts?: Record<string, string>;
    } = JSONUtil.fromUTF8(await loader.readUTF8('package.json'));
    const appPkgRaw: {
      name?: string;
    } = JSONUtil.fromUTF8(await loader.readUTF8('packages/api/package.json'));

    assert.strictEqual(rootPkgRaw.scripts?.start, 'npm run -w sample-mono-workspace start');
    assert.strictEqual(rootPkgRaw.scripts?.test, 'npm run -w sample-mono-workspace test');
    assert.strictEqual(appPkgRaw.name, 'sample-mono-workspace');
  }

  @Test()
  async applyCreatesFiles() {
    const { target, loader } = await createTarget('llm-support-apply-');

    const output = await executeOperations({
      operations: ['create-web-route'],
      targetDir: target,
      dryRun: false,
      routePath: 'orders',
      serviceName: 'OrderService',
      controllerName: 'OrderController'
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');
    assert.anySatisfy(output.artifacts, item => item.stepId === 'generate-artifacts');
    await assertFilesExist(loader, ['src/service/order.ts', 'src/web/order.ts']);

    const expectedService = await renderSnippet('create-web-route.service.ts.tpl', {
      serviceName: 'OrderService'
    });
    const expectedController = await renderSnippet('create-web-route.controller.ts.tpl', {
      serviceName: 'OrderService',
      serviceFile: 'order',
      routePath: 'orders',
      controllerName: 'OrderController'
    });

    assert.strictEqual(await loader.readUTF8('src/service/order.ts'), expectedService);
    assert.strictEqual(await loader.readUTF8('src/web/order.ts'), expectedController);
  }

  @Test()
  async warnsOnUnknownOperation() {
    const target = await fs.mkdtemp(path.join(os.tmpdir(), 'llm-support-unknown-'));

    const output = await executeOperations({
      operations: ['unknown-op'],
      targetDir: target,
      dryRun: true
    });

    assert.hasSize(output.warnings, 1);
    assert.includes(output.warnings[0], 'unknown-op');
  }

  @Test()
  async applyCreatesEmailArtifacts() {
    const { target, loader } = await createTarget('llm-support-email-');

    const output = await executeOperations({
      operations: [
        'email-create-template',
        'email-context-schema',
        'email-render-pipeline',
        'email-transport-provider',
        'email-preview-snapshot',
        'email-send-flow',
        'email-test-fixtures'
      ],
      targetDir: target,
      dryRun: false,
      emailName: 'welcome',
      sendRoutePath: 'mail/send'
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');
    await assertFilesExist(loader, [
      'src/email/templates/welcome.mustache',
      'src/email/schema.ts',
      'src/email/render.ts',
      'src/email/provider.ts',
      'src/config/email.ts',
      'src/web/email.ts',
      'test/email/preview.ts',
      'test/email/fixtures/transactional.json'
    ]);
    assert.strictEqual(await loader.readUTF8('test/email/fixtures/transactional.json'), await renderSnippet('email-fixture.json.tpl'));
  }

  @Test()
  async applyCreatesModelArtifacts() {
    const { target, loader } = await createTarget('llm-support-model-');

    const output = await executeOperations({
      operations: ['model-indexed-assistant', 'model-query-assistant'],
      targetDir: target,
      dryRun: false,
      modelName: 'OrderItem'
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');
    await assertFilesExist(loader, [
      'src/model/order-item.ts',
      'src/model/order-item.indexes.ts',
      'src/service/order-item-indexed.ts',
      'src/service/order-item-query.ts'
    ]);
  }

  @Test()
  async applyCreatesAdditionalCoreArtifacts() {
    const { target, loader } = await createTarget('llm-support-core-');

    const output = await executeOperations({
      operations: ['rest-rpc-client', 'generate-config', 'generate-test-suite'],
      targetDir: target,
      dryRun: false,
      routePath: 'orders',
      projectName: 'support-app'
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');
    await assertFilesExist(loader, [
      'src/client/orders.ts',
      'src/client/index.ts',
      'src/config/app.ts',
      'resources/application.yml',
      'resources/local.yml',
      'test/unit/example.ts',
      'test/fixtures/example.json'
    ]);
  }

  @Test()
  async applyCreatesWorkflowAndPlatformArtifacts() {
    const { target, loader } = await createTarget('llm-support-platform-');

    const output = await executeOperations({
      operations: ['workflow-gcp-deploy', 'workflow-cloudfront-deploy', 'create-web-interceptor', 'cache-enhancements'],
      targetDir: target,
      dryRun: false
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');
    await assertFilesExist(loader, [
      '.github/workflows/deploy-api.yml',
      '.github/workflows/deploy-ui.yml',
      'src/interceptor/request-logging.ts',
      'src/service/cacheable.ts',
      'src/config/cache.ts'
    ]);
  }

  @Test()
  async applyCreatesReleasePipelineArtifacts() {
    const { target, loader } = await createTarget('llm-support-release-');

    const output = await executeOperations({
      operations: [
        'openapi-spec-pipeline',
        'openapi-client-generation',
        'aws-lambda-package-and-deploy',
        'pack-docker-release',
        'repo-version-release'
      ],
      targetDir: target,
      dryRun: false
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');
    await assertFilesExist(loader, [
      '.github/workflows/openapi-spec.yml',
      '.github/workflows/openapi-client.yml',
      '.github/workflows/deploy-lambda.yml',
      '.github/workflows/docker-release.yml',
      '.github/workflows/repo-version-release.yml',
      'src/client/README.md'
    ]);
  }

  @Test()
  async statusShowsRemainingUnimplemented() {
    const missing = getUnimplementedOperations([
      'workflow-gcp-deploy',
      'workflow-cloudfront-deploy',
      'create-web-interceptor',
      'cache-enhancements',
      'enable-file-upload',
      'enable-auth-session',
      'enable-linting',
      'excluded-log-config'
    ]);

    assert.doesNotInclude(missing, 'workflow-gcp-deploy');
    assert.doesNotInclude(missing, 'workflow-cloudfront-deploy');
    assert.doesNotInclude(missing, 'create-web-interceptor');
    assert.doesNotInclude(missing, 'cache-enhancements');
    assert.doesNotInclude(missing, 'enable-file-upload');
    assert.doesNotInclude(missing, 'enable-auth-session');
    assert.doesNotInclude(missing, 'enable-linting');
    assert.includes(missing, 'excluded-log-config');
  }

  @Test()
  async allNonExcludedOperationsImplemented() {
    const ids = recommendOperations({ includeExcluded: false }).map(item => item.id);
    const missing = getUnimplementedOperations(ids);

    assert.hasSize(missing, 0);
  }

  @Test()
  async applyCreatesAuthUploadLintArtifacts() {
    const { target, loader } = await createTarget('llm-support-auth-upload-lint-');

    const output = await executeOperations({
      operations: ['enable-file-upload', 'enable-auth-session', 'enable-linting'],
      targetDir: target,
      dryRun: false
    });

    assert.anySatisfy(output.artifacts, item => item.status === 'created');
    await assertFilesExist(loader, [
      'src/web/upload.ts',
      'src/config/upload.ts',
      'src/web/auth.ts',
      'src/web/auth.config.ts',
      'package.json'
    ]);

    const pkg = await loader.readUTF8('package.json');
    assert.includes(pkg, 'trv lint:register');
  }

  @Test()
  async enableLintingMergesPackageJson() {
    const { target, loader } = await createTarget('llm-support-lint-merge-');
    const pkgFile = path.join(target, 'package.json');

    await fs.writeFile(
      pkgFile,
      JSONUtil.toUTF8(
        {
          name: 'existing-app',
          scripts: {
            test: 'node --test',
            lint: 'eslint .'
          },
          devDependencies: {
            typescript: '^5.0.0'
          }
        },
        { indent: 2 }
      )
    );

    await executeOperations({
      operations: ['enable-linting'],
      targetDir: target,
      dryRun: false
    });

    const raw: PackageJsonSchema = JSONUtil.fromUTF8(await loader.readUTF8('package.json'));
    const merged = PackageJsonSchema.from(raw);
    await SchemaValidator.validate(PackageJsonSchema, merged);

    assert.strictEqual(merged.scripts?.test, 'node --test');
    assert.strictEqual(merged.scripts?.lint, 'eslint .');
    assert.strictEqual(merged.scripts?.['lint:register'], 'trv lint:register');
    assert.strictEqual(merged.devDependencies?.typescript, '^5.0.0');
    assert.ok(!!merged.devDependencies?.['@travetto/lint']);
  }
}
