import type { Any, Class } from '@travetto/runtime';
import { SchemaValidator } from '@travetto/schema';
import { assert, Suite, Test } from '@travetto/test';

import {
  handleMcpRequest,
  JsonRpcResponseSchema,
  McpInitializeResultSchema,
  McpToolCallResultSchema,
  McpToolsListResultSchema
} from '../src/mcp.ts';
import { RecommendationResponseSchema } from '../src/types.ts';

async function bindAndValidate<T extends object>(schema: Class<T>, payload: unknown): Promise<T> {
  const bound = schema.from(payload as Any);
  await SchemaValidator.validate(schema, bound);
  return bound;
}

@Suite()
class LlmSupportMcpTest {
  @Test()
  async initializeRespondsWithToolCapability() {
    const output = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize'
    });

    assert.exists(output);
    const response = await bindAndValidate(JsonRpcResponseSchema, output);
    const result = await bindAndValidate(McpInitializeResultSchema, response.result);
    assert.exists(result.capabilities?.tools);
    assert.strictEqual(result.serverInfo?.name, '@travetto/llm-support');
    assert.ok(result.instructions);
    assert.includes(result.instructions, 'llm_support_recommend');
    assert.includes(result.instructions, 'runLlmSupportFlow');
  }

  @Test()
  async listsTools() {
    const output = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/list'
    });

    assert.exists(output);
    const response = await bindAndValidate(JsonRpcResponseSchema, output);
    const result = await bindAndValidate(McpToolsListResultSchema, response.result);
    const tools = result.tools;
    const names = tools.map(item => item.name);
    assert.includes(names, 'llm_support_recommend');
    assert.includes(names, 'llm_support_plan');
    assert.includes(names, 'llm_support_execute');
  }

  @Test()
  async callsRecommendTool() {
    const output = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'llm_support_recommend',
        arguments: { categories: ['web'] }
      }
    });

    assert.exists(output);
    const response = await bindAndValidate(JsonRpcResponseSchema, output);
    const result = await bindAndValidate(McpToolCallResultSchema, response.result);
    const structured = await bindAndValidate(RecommendationResponseSchema, result.structuredContent);
    assert.exists(structured?.operations);
    assert.isNotEmpty(structured.operations);
    assert.allSatisfy(structured.operations, item => item.category === 'web');
  }

  @Test()
  async rejectsUnknownMethod() {
    const output = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 4,
      method: 'unknown/method'
    });

    assert.exists(output);
    const response = await bindAndValidate(JsonRpcResponseSchema, output);
    assert.exists(response.error);
    assert.strictEqual(response.error?.code, -32601);
  }

  @Test()
  async mapsToolExecutionFailuresToServerError() {
    const output = await handleMcpRequest({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'llm_support_execute',
        arguments: {
          operations: 5,
          targetDir: '.'
        }
      }
    });

    assert.exists(output);
    const response = await bindAndValidate(JsonRpcResponseSchema, output);
    assert.exists(response.error);
    assert.strictEqual(response.error?.code, -32000);
    assert.greaterThan((response.error?.message ?? '').length, 0);
  }
}
