import { DependencyRegistryIndex } from '@travetto/di';
import { Registry, type RegistryIndex, RegistryIndexStore } from '@travetto/registry';
import { type Class, type ClassInstance, castTo, getClass, getConstructor } from '@travetto/runtime';
import { SchemaRegistryIndex } from '@travetto/schema';

import { WebAsyncContext } from '../context.ts';
import type { WebInterceptor, WebInterceptorConfigInput } from '../types/interceptor.ts';
import { ControllerRegistryAdapter } from './registry-adapter.ts';
import type { ControllerConfig, EndpointConfig, EndpointDecorator } from './types.ts';

export class ControllerRegistryIndex implements RegistryIndex {
  static #instance = Registry.registerIndex(this);

  static getClasses(): Class[] {
    return this.#instance.store.getClasses();
  }

  static getForRegister(cls: Class): ControllerRegistryAdapter {
    return this.#instance.store.getForRegister(cls);
  }

  static getConfig(cls: Class): ControllerConfig {
    return this.#instance.store.get(cls).get();
  }

  static getEndpointConfigById(id: string): EndpointConfig | undefined {
    return this.#instance.getEndpointById(id);
  }

  static bindContextParamsOnPostConstruct(cls: Class): void {
    this.#instance.bindContextParamsOnPostConstruct(cls);
  }

  /**
   * Register a controller/endpoint with specific config for an interceptor
   * @param cls The interceptor to register data for
   * @param config The partial config override
   */
  static createInterceptorConfigDecorator<T extends WebInterceptor>(
    cls: Class<T>,
    config: WebInterceptorConfigInput<T>,
    extra?: Partial<EndpointConfig & ControllerConfig>
  ): EndpointDecorator {
    return (target: Class | ClassInstance, property?: string): void => {
      const adapter = ControllerRegistryIndex.getForRegister(getClass(target));
      if (typeof target === 'function') {
        adapter.registerInterceptorConfig(cls, config, extra);
      } else {
        adapter.registerEndpointInterceptorConfig(property!, cls, config, extra);
      }
    };
  }

  #endpointsById = new Map<string, EndpointConfig>();

  store = new RegistryIndexStore(ControllerRegistryAdapter);

  /** @private */ constructor(source: unknown) {
    Registry.validateConstructor(source);
  }

  async #bindContextParams<T>(instance: ClassInstance<T>): Promise<void> {
    const ctx = await DependencyRegistryIndex.getInstance(WebAsyncContext);
    const cls = getConstructor(instance);
    const map = this.getController(cls).contextParams;
    const fieldMap = SchemaRegistryIndex.get(cls).getFields();
    for (const field of Object.keys(map)) {
      const { type } = fieldMap[field];
      if (typeof type === 'function') {
        Object.defineProperty(instance, field, { get: ctx.getSource(castTo(type)) });
      }
    }
  }

  /**
   * Register a controller to bind context params on post construct
   * @param target Controller class
   */
  bindContextParamsOnPostConstruct(cls: Class): void {
    const bind = (instance: ClassInstance): Promise<void> => this.#bindContextParams(instance);
    DependencyRegistryIndex.registerPostConstruct(cls, {
      operation(this: ClassInstance): Promise<void> {
        return bind(this);
      },
      priority: 100
    });
  }

  getController(cls: Class): ControllerConfig {
    return this.store.get(cls).get();
  }

  getEndpointById(id: string): EndpointConfig | undefined {
    return this.#endpointsById.get(id.replace(':', '#'));
  }

  onCreate(cls: Class): void {
    for (const endpoint of this.getController(cls).endpoints) {
      this.#endpointsById.set(endpoint.id, endpoint);
    }
  }
}
