import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';

import { AppEnvService } from '../../config/app-env.service.js';
import { buildQueueConnection, MAIL_QUEUE } from '../redis/redis.constants.js';
import { MailProcessor } from './mail.processor.js';
import { MailService } from './mail.service.js';

/**
 * BullMQ 的根配置在 AppModule 里（forRootAsync），这里只注册 mail 队列。
 * 导出成全局模块：auth 模块要用 MailService，没必要层层 import。
 */
@Global()
@Module({
  imports: [
    BullModule.registerQueueAsync({
      name: MAIL_QUEUE,
      useFactory: (env: AppEnvService) => ({
        connection: buildQueueConnection(env),
        defaultJobOptions: { attempts: 3, backoff: { type: 'exponential', delay: 5_000 } },
      }),
      inject: [AppEnvService],
    }),
  ],
  providers: [MailService, MailProcessor],
  exports: [MailService],
})
export class MailModule {}
