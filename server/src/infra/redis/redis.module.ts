import { Global, Module } from '@nestjs/common';
import { Redis } from 'ioredis';

import { AppEnvService } from '../../config/app-env.service.js';
import { buildRedisConnection, REDIS_CLIENT } from './redis.constants.js';
import { RedisService } from './redis.service.js';

@Global()
@Module({
  providers: [
    {
      provide: REDIS_CLIENT,
      useFactory: (env: AppEnvService) => new Redis(buildRedisConnection(env)),
      inject: [AppEnvService],
    },
    RedisService,
  ],
  exports: [REDIS_CLIENT, RedisService],
})
export class RedisModule {}
