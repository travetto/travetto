import { type ClassInstance, getConstructor } from '@travetto/runtime';

import { ControllerRegistryIndex } from '../registry/registry-index.ts';
import type { EndpointConfig, EndpointFunctionDescriptor } from '../registry/types.ts';

type EndpointFunctionDecorator = <T>(instance: T, property: string, descriptor: EndpointFunctionDescriptor) => EndpointFunctionDescriptor;

type EndpointDecConfig = Partial<EndpointConfig> & { path: string };

/**
 * Generic Endpoint Decorator
 */
export function Endpoint(config: EndpointDecConfig): EndpointFunctionDecorator {
  return function (instance: ClassInstance, property: string, descriptor: EndpointFunctionDescriptor): EndpointFunctionDescriptor {
    ControllerRegistryIndex.getForRegister(getConstructor(instance)).registerEndpoint(property, { methodName: property }, config);
    return descriptor;
  };
}

/**
 * Registers GET requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Get(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'GET', path });
}
/**
 * Registers POST requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Post(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'POST', path });
}
/**
 * Registers PUT requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Put(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'PUT', path });
}
/**
 * Registers PATCH requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Patch(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'PATCH', path });
}
/**
 * Registers DELETE requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Delete(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'DELETE', path });
}
/**
 * Registers HEAD requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Head(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'HEAD', path });
}
/**
 * Registers OPTIONS requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Options(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'OPTIONS', path });
}
/**
 * Registers QUERY requests
 * @param path The endpoint path for the request
 * @augments `@travetto/schema:Method`
 * @kind decorator
 */
export function Query(path = '/'): EndpointFunctionDecorator {
  return Endpoint({ httpMethod: 'QUERY', path });
}
