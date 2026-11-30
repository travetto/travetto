import { DependencyRegistryIndex, Injectable, PostConstruct } from '@travetto/di';
import { type Class, toConcrete } from '@travetto/runtime';

import { ControllerRegistryIndex } from '../registry/registry-index.ts';
import type { ControllerConfig, EndpointConfig } from '../registry/types.ts';
import type { WebRouter } from '../types/dispatch.ts';
import type { WebFilterContext } from '../types/filter.ts';
import type { WebInterceptor } from '../types/interceptor.ts';
import type { WebResponse } from '../types/response.ts';
import { EndpointUtil } from '../util/endpoint.ts';

/**
 * Supports the base pattern for the most common web router implementations
 */
@Injectable()
export abstract class BaseWebRouter implements WebRouter {
  #interceptors: WebInterceptor[];

  async #register(cls: Class): Promise<void> {
    const config = ControllerRegistryIndex.getConfig(cls);

    let endpoints = await EndpointUtil.getBoundEndpoints(cls);
    endpoints = EndpointUtil.orderEndpoints(endpoints);

    for (const endpoint of endpoints) {
      endpoint.filter = EndpointUtil.createEndpointHandler(this.#interceptors, endpoint, config);
    }

    await this.register(endpoints, config);
  }

  /**
   * Initialize router, encapsulating common patterns for standard router setup
   */
  @PostConstruct()
  async registerRoutes(): Promise<void> {
    this.#interceptors = await DependencyRegistryIndex.getInstances(toConcrete<WebInterceptor>());
    this.#interceptors = EndpointUtil.orderInterceptors(this.#interceptors);
    const names = this.#interceptors.map(interceptor => interceptor.constructor.name);
    console.debug('Sorting interceptors', { count: names.length, names });

    // Register all active
    for (const cls of ControllerRegistryIndex.getClasses()) {
      await this.#register(cls);
    }
  }

  abstract register(endpoints: EndpointConfig[], controller: ControllerConfig): Promise<void>;
  abstract dispatch(ctx: WebFilterContext): Promise<WebResponse>;
}
