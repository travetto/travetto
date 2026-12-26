import { Registry } from '@travetto/registry';
import { LongText, Schema, Text } from '@travetto/schema';
import { assert, BeforeAll, Suite, Test } from '@travetto/test';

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

    assert.exists(schema.properties);
    assert.exists(schema.properties.bio);
    assert.strictEqual(schema.properties.bio.type, 'keyword');
    assert.exists(schema.properties.bio.fields);
    assert.exists(schema.properties.bio.fields.text);
    assert.strictEqual(schema.properties.bio.fields.text.type, 'text');

    assert.exists(schema.properties.messages);
    assert.strictEqual(schema.properties.messages.type, 'keyword');
    assert.exists(schema.properties.messages.fields);
    assert.exists(schema.properties.messages.fields.text);
    assert.strictEqual(schema.properties.messages.fields.text.type, 'text');
  }
}
