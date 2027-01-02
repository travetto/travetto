import path from 'node:path';

import { CliCommand, CliFlag, CliUtil } from '@travetto/cli';
import { RuntimeIndex } from '@travetto/runtime';
import { Ignore, Max, Min, Required } from '@travetto/schema';

import type { DockerPackConfig } from '../src/types.ts';
import { DockerPackOperation } from './bin/docker-operation.ts';
import { BasePackCommand, type PackOperationShape } from './pack.base.ts';

const NODE_MAJOR = process.version.match(/\d+/)?.[0] ?? '26';
const asNumber = (input?: string): number | undefined => (!input || Number.isNaN(+input) ? undefined : +input);
const asString = (input?: string): string | undefined => (input && asNumber(input) === undefined ? input : undefined);

/**
 * Build container-ready artifacts and optionally publish Docker images.
 *
 * Extends the core pack pipeline with Dockerfile generation and image build/
 * push operations, including runtime user and registry customization.
 */
@CliCommand()
export class PackDockerCommand extends BasePackCommand {
  /**  Docker Factory source */
  @CliFlag({ envVars: ['PACK_DOCKER_FACTORY'] })
  dockerFactory = '@travetto/pack/support/pack.dockerfile.ts';
  /**  Docker Image to extend */
  @CliFlag({ envVars: ['PACK_DOCKER_IMAGE'] })
  dockerImage = `node:${NODE_MAJOR}-alpine`;
  /**  Docker Image Name */
  @CliFlag({ envVars: ['PACK_DOCKER_NAME'] })
  @Required(false)
  dockerName: string;
  /**  Docker Runtime user */
  @CliFlag({ short: 'u', full: 'runtime-user', envVars: ['PACK_DOCKER_RUNTIME_USER'] })
  dockerRuntimeUser?: string;
  /**  Docker Runtime Packages */
  @CliFlag({ full: 'runtime-package', envVars: ['PACK_DOCKER_RUNTIME_PACKAGES'] })
  dockerRuntimePackages: string[] = [];
  /**  Docker Image Port */
  @CliFlag({ envVars: ['PACK_DOCKER_PORT'] })
  @Min(1)
  @Max(65536)
  dockerPort: number[] = [];

  // Publish flags
  /**  Docker Stage Only */
  @CliFlag({ envVars: ['PACK_DOCKER_STAGE'] })
  dockerStageOnly: boolean = false;
  /**  Docker Image Tag */
  @CliFlag({ short: 't', envVars: ['PACK_DOCKER_TAGS'] })
  dockerTag: string[] = ['latest'];
  /**  Docker Push Tags */
  @CliFlag({ envVars: ['PACK_DOCKER_PUSH'] })
  dockerPush = false;
  /**  Docker Build Platform */
  @CliFlag({ envVars: ['PACK_DOCKER_BUILD_PLATFORM'] })
  dockerBuildPlatform?: string;
  /**  Docker Registry */
  @CliFlag({ envVars: ['PACK_DOCKER_REGISTRY'] })
  dockerRegistry?: string;

  @Ignore()
  dockerRuntime: DockerPackConfig['dockerRuntime'];

  @Ignore()
  appFolder = 'app';

  @Ignore()
  defaultUser = this.appFolder;

  @Ignore()
  defaultUserId = 2000;

  finalize(forHelp?: boolean): void {
    if (forHelp) {
      this.dockerName = '<module>';
    }

    if (this.dockerFactory.startsWith('.')) {
      this.dockerFactory = RuntimeIndex.getFromSource(path.resolve(this.dockerFactory))?.import ?? this.dockerFactory;
    }
    this.dockerName ??= CliUtil.getSimpleModuleName('<module>', this.module);

    // Finalize user/group and ids
    const [userOrUserId, groupOrGroupId = userOrUserId] = (this.dockerRuntimeUser ?? '').split(':');
    this.dockerRuntime = {
      user: asString(userOrUserId) ?? this.defaultUser,
      userId: asNumber(userOrUserId) ?? this.defaultUserId,
      group: asString(groupOrGroupId) ?? this.defaultUser,
      groupId: asNumber(groupOrGroupId) ?? this.defaultUserId,
      folder: `/${this.appFolder}`,
      packages: this.dockerRuntimePackages
    };

    if (this.dockerStageOnly) {
      if (this.dockerRegistry) {
        console.warn('Docker Registry is currently ignored due to --dockerStageOnly');
      }
      if (this.dockerBuildPlatform) {
        console.warn('Docker Build Platform is currently ignored due to --dockerStageOnly');
      }
      if (this.dockerPush) {
        console.warn('Docker Push is currently ignored due to --dockerStageOnly');
      }
      if (this.dockerTag.some(tag => tag !== 'latest')) {
        console.warn('Docker Tag is currently ignored due to --dockerStageOnly');
      }
    }
  }

  getOperations(): PackOperationShape<this>[] {
    return [
      ...super.getOperations(),
      DockerPackOperation.pullDockerBaseImage,
      DockerPackOperation.detectDockerImageOs,
      DockerPackOperation.writeDockerFile,
      ...(this.dockerStageOnly ? [] : [DockerPackOperation.buildDockerContainer, DockerPackOperation.pushDockerContainer])
    ];
  }
}
