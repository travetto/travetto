import { InjectableFactory } from '@travetto/di';
import { type DynamoDBModelConfig, DynamoDBModelService } from '@travetto/model-dynamodb';

export class Init {
  @InjectableFactory()
  static getModelService(config: DynamoDBModelConfig) {
    return new DynamoDBModelService(config);
  }
}
