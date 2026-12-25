import assert from 'node:assert/strict';

import { Registry } from '@travetto/registry';
import { LongText, Schema, Text } from '@travetto/schema';
import { BeforeAll, Suite, Test } from '@travetto/test';

import { ElasticsearchSchemaUtil } from '@travetto/model-elasticsearch/src/internal/schema.ts';

@Schema()
class TextAble {
  @LongText()
  bio: string;

  @Text()
  messages: string[];
}

@Suite()
class TextTestSuite {
  @BeforeAll()
  async init() {
    await Registry.init();
  }

  @Test()
  async validateTextSchema() {
    const schema = ElasticsearchSchemaUtil.generateSingleMapping(TextAble);

    assert(schema.properties);
    assert(schema.properties.bio);
    assert.strictEqual(schema.properties.bio.type, 'keyword');
    assert(schema.properties.bio.fields);
    assert(schema.properties.bio.fields.text);
    assert.strictEqual(schema.properties.bio.fields.text.type, 'text');

    assert(schema.properties.messages);
    assert.strictEqual(schema.properties.messages.type, 'keyword');
    assert(schema.properties.messages.fields);
    assert(schema.properties.messages.fields.text);
    assert.strictEqual(schema.properties.messages.fields.text.type, 'text');
  }
}
