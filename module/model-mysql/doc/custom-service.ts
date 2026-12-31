import { InjectableFactory } from '@travetto/di';
import { type MysqlConnection, MysqlModelService } from '@travetto/model-mysql';

export class Init {
  @InjectableFactory()
  static getModelService(connection: MysqlConnection) {
    return new MysqlModelService(connection);
  }
}
