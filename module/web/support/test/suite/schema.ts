import assert from 'node:assert/strict';

import { Schema, SchemaRegistryIndex, type ValidationResultError, Validator } from '@travetto/schema';
import { Suite, Test } from '@travetto/test';
import { Controller, ControllerRegistryIndex, Get, type HttpMethod, PathParam, Post, QueryParam, WebResponse } from '@travetto/web';

import { BaseWebSuite } from './base.ts';

interface UserShape {
  id: number | undefined;
  age: number;
  name: string;
  active: boolean;
}

@Schema()
class SimpleUser {
  id: number;
  age: number;
  name: string;
  active: boolean;
}

@Validator(user => {
  if (user && user.age === 300) {
    return { kind: 'value', message: 'Age cannot be 300', path: 'age' };
  }
})
@Schema()
class User {
  id: number = -1;
  name: string;
  age: number;
  active: boolean;
}

async function getUser(x: number) {
  return User.from({});
}

@Controller('/test/schema')
class SchemaAPI {
  @Post('/user')
  async saveUser(user: User) {
    return user;
  }

  @Get('/user')
  async queryUser(user: User) {
    return user;
  }

  @Get('/interface')
  async ifUser(user: UserShape) {
    return user;
  }

  @Get('/interface-prefix')
  async ifUserPrefix(user: User, @QueryParam({ prefix: 'user2' }) user3: User) {
    return user;
  }

  @Get('/void')
  async voidUser() {
    return Promise.resolve((() => {})());
  }

  @Get('/voidAll')
  async voidAllUser() {
    await Promise.resolve([1, 2, 3]);
  }

  @Get('/users')
  async allUsers() {
    return Promise.all([1, 2, 3].map(x => getUser(x)));
  }

  @Get('/allShapes')
  async allShape() {
    return Promise.all([1, 2, 3].map(async x => ({ key: x, count: 5 })));
  }

  @Get('/classShape/:shape')
  async classShape(@PathParam('shape') sh: string) {
    return new SimpleUser();
  }

  @Get('/responseString/:age')
  async responseString(age: number) {
    return WebResponse.redirect('google.com');
  }

  @Get('/customSerialize')
  async customSerialize() {
    return new WebResponse({ body: new User() });
  }

  /**
   * @returns {Promise<User>}
   */
  @Get('/customSerialize2')
  async customSerialize2() {}
}

function getEndpoint(path: string, method: HttpMethod) {
  return ControllerRegistryIndex.getConfig(SchemaAPI).endpoints.find(x => x.path === path && x.httpMethod === method)!;
}

function getEndpointResponse(path: string, method: HttpMethod) {
  const ep = getEndpoint(path, method);
  const resp = SchemaRegistryIndex.get(SchemaAPI).getMethod(ep.methodName);
  return resp?.returnType;
}

@Suite()
export abstract class SchemaWebServerSuite extends BaseWebSuite {
  @Test()
  async verifyBody() {
    const user = { id: '0', name: 'bob', age: '20', active: 'false' };

    const response1 = await this.request<UserShape>({ context: { httpMethod: 'POST', path: '/test/schema/user' }, body: user });

    assert.strictEqual(response1.body?.name, user.name);

    const response2 = await this.request<ValidationResultError>(
      { context: { httpMethod: 'POST', path: '/test/schema/user' }, body: { id: 'orange' } },
      false
    );

    assert.strictEqual(response2.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response2.body?.message ?? ''));
    assert.strictEqual(response2.body?.details.errors[0].path, 'id');

    const response3 = await this.request<ValidationResultError>(
      { context: { httpMethod: 'POST', path: '/test/schema/user' }, body: { id: 0, name: 'bob', age: 'a' } },
      false
    );

    assert.strictEqual(response3.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response3.body?.message ?? ''));
    assert.strictEqual(response3.body?.details.errors[0].path, 'age');
  }

  @Test()
  async verifyQuery() {
    const user = { id: '0', name: 'bob', age: '20', active: 'false' };

    const response1 = await this.request<UserShape>({ context: { httpMethod: 'GET', path: '/test/schema/user', httpQuery: user } });

    assert.strictEqual(response1.body?.name, user.name);

    const response2 = await this.request<ValidationResultError>(
      { context: { httpMethod: 'GET', path: '/test/schema/user', httpQuery: { id: 'orange' } } },
      false
    );

    assert.strictEqual(response2.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response2.body?.message ?? ''));
    assert.strictEqual(response2.body?.details.errors[0].path, 'id');

    const response3 = await this.request<ValidationResultError>(
      {
        context: {
          httpMethod: 'GET',
          path: '/test/schema/user',
          httpQuery: { id: '0', name: 'bob', age: 'a' }
        }
      },
      false
    );

    assert.strictEqual(response3.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response3.body?.message ?? ''));
    assert.strictEqual(response3.body?.details.errors[0].path, 'age');
  }

  @Test()
  async verifyInterface() {
    const user = { id: '0', name: 'bob', age: '20', active: 'false' };

    const response1 = await this.request<UserShape>({ context: { httpMethod: 'GET', path: '/test/schema/interface', httpQuery: user } });

    assert.strictEqual(response1.body?.name, user.name);
    assert.strictEqual(response1.body?.age, 20);

    const response2 = await this.request<ValidationResultError>(
      { context: { httpMethod: 'GET', path: '/test/schema/interface', httpQuery: { id: 'orange' } } },
      false
    );

    assert.strictEqual(response2.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response2.body?.message ?? ''));
    assert.strictEqual(response2.body?.details.errors[0].path, 'id');

    const response3 = await this.request<ValidationResultError>(
      {
        context: {
          httpMethod: 'GET',
          path: '/test/schema/interface',
          httpQuery: { id: '0', name: 'bob', age: 'a' }
        }
      },
      false
    );

    assert.strictEqual(response3.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response3.body?.message ?? ''));
    assert.strictEqual(response3.body?.details.errors[0].path, 'age');
  }

  @Test()
  async verifyPrefix() {
    const user = { id: '0', name: 'bob', age: '20', active: 'false' };

    const response1 = await this.request<ValidationResultError>(
      { context: { httpMethod: 'GET', path: '/test/schema/interface-prefix', httpQuery: user } },
      false
    );

    assert.strictEqual(response1.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response1.body?.message ?? ''));
    console.error(response1.body);
    assert.ok(response1.body?.details.errors[0].path);
    assert(response1.body.details.errors[0].path.startsWith('user2'));

    const response2 = await this.request<ValidationResultError>(
      { context: { httpMethod: 'GET', path: '/test/schema/interface-prefix', httpQuery: { user3: user } } },
      false
    );

    assert.strictEqual(response2.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response2.body?.message ?? ''));
    assert.ok(response2.body?.details.errors[0].path);
    assert(!response2.body.details.errors[0].path.startsWith('user'));

    const response3 = await this.request<User>({
      context: { httpMethod: 'GET', path: '/test/schema/interface-prefix', httpQuery: { ...user, user2: user } }
    });

    assert.strictEqual(response3.context.httpStatusCode, 200);
    assert.strictEqual(response3.body?.name, user.name);
    assert.strictEqual(response3.body?.age, 20);

    const response4 = await this.request<ValidationResultError>(
      {
        context: {
          httpMethod: 'GET',
          path: '/test/schema/interface-prefix',
          httpQuery: { ...user, user2: { ...user, age: '300' } }
        }
      },
      false
    );

    assert.strictEqual(response4.context.httpStatusCode, 400);
    assert(/Validation errors have occurred/.test(response4.body?.message ?? ''));
    assert.ok(response4.body?.details.errors[0].path);
    assert(!response4.body.details.errors[0].path.startsWith('user2.age'));
  }

  @Test()
  async verifyVoid() {
    const responseType = getEndpointResponse('/void', 'GET');
    assert.strictEqual(responseType?.type, undefined);
  }

  @Test()
  async verifyVoidAll() {
    const responseType = getEndpointResponse('/voidAll', 'GET');
    assert.strictEqual(responseType?.type, undefined);
  }

  @Test()
  async verifyList() {
    const responseType = getEndpointResponse('/users', 'GET');
    assert.strictEqual(responseType?.type, User);
  }

  @Test()
  async verifyShapeAll() {
    const responseType = getEndpointResponse('/allShapes', 'GET');
    console.log(`${responseType}`);
  }

  @Test()
  async verifyShapeClass() {
    const responseType = getEndpointResponse('/classShape/:shape', 'GET');
    assert.ok(SchemaRegistryIndex.has(responseType?.type));
  }

  @Test()
  async verifyResponseString() {
    const responseType = getEndpointResponse('/responseString/:age', 'GET');
    assert.strictEqual(responseType?.type, undefined);
  }

  @Test()
  async verifyCustomSerializable() {
    const responseType = getEndpointResponse('/customSerialize', 'GET');
    assert.strictEqual(responseType?.type, User);
  }

  @Test()
  async verifyCustomSerializable2() {
    const responseType = getEndpointResponse('/customSerialize2', 'GET');
    assert.strictEqual(responseType?.type, User);
  }
}
