import type { ServiceDescriptor } from '@travetto/cli';

const version = process.env.MYSQL_VERSION || '26.10';

/* cspell:words innodb binlog */

export const service: ServiceDescriptor = {
  name: 'mysql',
  version,
  image: `mysql:${version}`,
  port: 3306,
  args: ['--skip-name-resolve', '--innodb-flush-log-at-trx-commit=0', '--sync-binlog=0'],
  env: {
    MYSQL_RANDOM_ROOT_PASSWORD: '1',
    MYSQL_PASSWORD: 'travetto',
    MYSQL_USER: 'travetto',
    MYSQL_DATABASE: 'app'
  }
};
