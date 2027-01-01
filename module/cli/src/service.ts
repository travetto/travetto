import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import net from 'node:net';
import rl from 'node:readline/promises';

import { ExecUtil, Runtime, RuntimeIndex, TimeUtil, Util } from '@travetto/runtime';

import { ServiceRegistryUtil } from './internal/service-registry.ts';

const ports = (value: number | `${number}:${number}`): [number, number] =>
  typeof value === 'number' ? [value, value] : (value.split(':').map(number => parseInt(number, 10)) as [number, number]);

type BodyCheck = (body: string) => boolean;

/**
 * This represents the schema for defined services
 */
export interface ServiceDescriptor {
  name: string;
  version: string | number;
  port?: number | `${number}:${number}`;
  privileged?: boolean;
  image: string;
  args?: string[];
  ready?: { url: string; test?: BodyCheck };
  volumes?: Record<string, string>;
  env?: Record<string, string>;
  startupTimeout?: number;
}

export type ServiceAction = 'start' | 'stop' | 'status' | 'restart' | 'check' | 'upgrade';

export interface ServiceActionOptions {
  major?: boolean;
}

/**
 * Service runner
 */
export class ServiceRunner {
  static #sourceFiles = new WeakMap<ServiceDescriptor, string>();

  /**
   * Find all services
   */
  static async findServices(services: string[]): Promise<ServiceDescriptor[]> {
    return (
      await Promise.all(
        RuntimeIndex.find({
          module: module => module.roles.includes('std'),
          folder: folder => folder === 'support',
          file: file => /support\/service[.]/.test(file.moduleFile)
        }).map(async file => {
          const loaded = await Runtime.importFrom<{ service: ServiceDescriptor }>(file.import);
          if (loaded.service) {
            this.#sourceFiles.set(loaded.service, file.sourceFilePath);
          }
          return loaded.service;
        })
      )
    )
      .filter(file => !!file)
      .filter(file => (services?.length ? services.includes(file.name) : true))
      .toSorted((a, b) => a.name.localeCompare(b.name));
  }

  #descriptor: ServiceDescriptor;
  constructor(descriptor: ServiceDescriptor) {
    this.#descriptor = descriptor;
  }

  async #isRunning(full = false): Promise<boolean> {
    const port = ports(this.#descriptor.port!)[0];
    const start = Date.now();
    const timeoutMs = TimeUtil.duration(full ? (this.#descriptor.startupTimeout ?? 5000) : 100, 'ms');
    while (Date.now() - start < timeoutMs) {
      try {
        const sock = net.createConnection(port, 'localhost');
        await new Promise<void>((resolve, reject) => sock.on('connect', resolve).on('timeout', reject).on('error', reject)).finally(() =>
          sock.destroy()
        );

        if (!this.#descriptor.ready?.url || !full) {
          return true;
        } else {
          const response = await fetch(this.#descriptor.ready.url, { method: 'GET' });
          const text = await response.text();
          if (response.ok && (this.#descriptor.ready.test?.(text) ?? true)) {
            return true;
          }
        }
      } catch {
        await Util.blockingTimeout(50);
      }
    }

    return false;
  }

  async #hasImage(): Promise<boolean> {
    const result = await ExecUtil.getResult(spawn('docker', ['image', 'inspect', this.#descriptor.image]), { catch: true });
    return result.valid;
  }

  async *#pullImage(): AsyncIterable<string> {
    const subProcess = spawn('docker', ['pull', this.#descriptor.image], { stdio: [0, 'pipe', 'pipe'] });
    yield* rl.createInterface(subProcess.stdout!);
    await ExecUtil.getResult(subProcess);
  }

  async #startContainer(): Promise<string> {
    const args = [
      'run',
      '--rm',
      '--detach',
      ...(this.#descriptor.privileged ? ['--privileged'] : []),
      '--label',
      `trv-${this.#descriptor.name}`,
      ...Object.entries(this.#descriptor.env ?? {}).flatMap(([key, value]) => ['--env', `${key}=${value}`]),
      ...(this.#descriptor.port ? ['-p', ports(this.#descriptor.port).join(':')] : []),
      ...Object.entries(this.#descriptor.volumes ?? {}).flatMap(([key, value]) => ['--volume', `${key}:${value}`]),
      this.#descriptor.image,
      ...(this.#descriptor.args ?? [])
    ];

    for (const item of Object.keys(this.#descriptor.volumes ?? {})) {
      await fs.mkdir(item, { recursive: true });
    }

    return (await ExecUtil.getResult(spawn('docker', args, { stdio: [0, 'pipe', 2] }))).stdout;
  }

  async #getContainerId(): Promise<string | undefined> {
    return (await ExecUtil.getResult(spawn('docker', ['ps', '-q', '--filter', `label=trv-${this.#descriptor.name}`]))).stdout.trim();
  }

  async #killContainer(containerId: string): Promise<void> {
    await ExecUtil.getResult(spawn('docker', ['kill', containerId]));
  }

  async *action(operation: ServiceAction, options: ServiceActionOptions = {}): AsyncIterable<['success' | 'failure' | 'message', string]> {
    if (operation === 'check' || operation === 'upgrade') {
      try {
        return yield* ServiceRegistryUtil.checkVersion(this.#descriptor.image, this.#descriptor.version, {
          includeMajor: options.major ?? true,
          upgrade: operation === 'upgrade',
          sourceFilePath: ServiceRunner.#sourceFiles.get(this.#descriptor)
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : `${error}`;
        return yield ['failure', `Failed to check registry: ${message}`];
      }
    }

    try {
      const containerId = await this.#getContainerId();
      const port = this.#descriptor.port ? ports(this.#descriptor.port)[0] : 0;
      const running = port ? await this.#isRunning() : !!containerId;

      if (running && !containerId) {
        // We don't own
        return yield [operation === 'status' ? 'message' : 'failure', 'Running but not managed'];
      }

      if (operation === 'status') {
        return yield !containerId ? ['message', 'Not running'] : ['success', `Running ${containerId}`];
      } else if (operation === 'start' && running) {
        return yield ['message', 'Skipping, already running'];
      } else if (operation === 'stop' && !running) {
        return yield ['message', 'Skipping, already stopped'];
      }

      if (running && containerId && (operation === 'restart' || operation === 'stop')) {
        yield ['message', 'Stopping'];
        await this.#killContainer(containerId);
        yield ['success', 'Stopped'];
      }

      if (operation === 'restart' || operation === 'start') {
        if (!(await this.#hasImage())) {
          yield ['message', 'Starting image download'];
          for await (const line of this.#pullImage()) {
            yield ['message', `Downloading: ${line}`];
          }
          yield ['message', 'Image download complete'];
        }

        yield ['message', 'Starting'];
        const out = await this.#startContainer();

        if (port) {
          yield ['message', `Waiting for ${this.#descriptor.ready?.url ?? 'container'}...`];
          if (!(await this.#isRunning(true))) {
            yield ['failure', 'Failed to start service correctly'];
          }
        }
        yield ['success', `Started ${out.substring(0, 12)}`];
      }
    } catch {
      yield ['failure', 'Failed to start'];
    }
  }
}
