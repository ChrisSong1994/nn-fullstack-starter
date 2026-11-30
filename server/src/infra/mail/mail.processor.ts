/**
 * 邮件队列的消费者。只有配了 SMTP 才会有任务进来。
 */
import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import type { Job } from 'bullmq';

import { MAIL_QUEUE } from '../redis/redis.constants.js';
import { MailService } from './mail.service.js';
import type { MailJob } from './mail.types.js';

@Processor(MAIL_QUEUE, { concurrency: 5 })
export class MailProcessor extends WorkerHost {
  private readonly logger = new Logger(MailProcessor.name);

  constructor(private readonly mail: MailService) {
    super();
  }

  async process(job: Job<MailJob>): Promise<void> {
    // 让 BullMQ 自己按 attempts/backoff 重试，这里不吞异常。
    await this.mail.deliver(job.data);
    this.logger.debug(`邮件任务完成：${job.id} (${job.name})`);
  }
}
