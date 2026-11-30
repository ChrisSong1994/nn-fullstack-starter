/**
 * 邮件发送入口。
 *
 * 三条路径，按环境自动选：
 *  - 配了 SMTP：任务进 BullMQ 队列，由 MailProcessor 异步发送（失败可重试）；
 *  - 没配 SMTP：**不打信，把链接打进日志**，本地开发直接点日志里的链接即可；
 *  - 队列不可用（Redis 没起来）：降级为直接发送，不让「注册收不到验证邮件」这种
 *    与队列无关的故障挡住主流程。
 */
import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { Queue } from 'bullmq';
import nodemailer, { type Transporter } from 'nodemailer';

import { AppEnvService } from '../../config/app-env.service.js';
import { MAIL_QUEUE } from '../redis/redis.constants.js';
import { renderMail } from './mail.templates.js';
import type { MailJob } from './mail.types.js';

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter: Transporter | null = null;

  constructor(
    private readonly env: AppEnvService,
    @InjectQueue(MAIL_QUEUE) private readonly queue: Queue<MailJob>,
  ) {}

  /** 验证邮件。link 指向前端的验证页，带 token。 */
  async sendVerifyEmail(params: {
    to: string;
    name: string;
    token: string;
    expiresInMinutes?: number;
  }): Promise<void> {
    await this.dispatch({
      kind: 'verify-email',
      to: params.to,
      name: params.name,
      link: `${this.env.webUrl}/verify-email?token=${encodeURIComponent(params.token)}`,
      expiresInMinutes: params.expiresInMinutes ?? 60,
    });
  }

  /** 重置密码邮件。 */
  async sendResetPassword(params: {
    to: string;
    name: string;
    token: string;
    expiresInMinutes?: number;
  }): Promise<void> {
    await this.dispatch({
      kind: 'reset-password',
      to: params.to,
      name: params.name,
      link: `${this.env.webUrl}/reset-password?token=${encodeURIComponent(params.token)}`,
      expiresInMinutes: params.expiresInMinutes ?? 60,
    });
  }

  /** 投递一个任务：决定是进队列、直接发，还是只打日志。 */
  async dispatch(job: MailJob): Promise<void> {
    const content = renderMail(job);

    if (!this.env.mailEnabled) {
      this.logMail(job, content.subject);
      return;
    }

    try {
      await this.queue.add(job.kind, job, {
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      });
      this.logger.log(`邮件任务已入队：${job.kind} -> ${job.to}`);
    } catch (error) {
      this.logger.warn(
        `邮件队列不可用（${(error as Error).message}），改为直接发送：${job.kind} -> ${job.to}`,
      );
      await this.deliver(job);
    }
  }

  /** 真正发信。由 MailProcessor 调用，也用于队列不可用时的降级。 */
  async deliver(job: MailJob): Promise<void> {
    const content = renderMail(job);

    if (!this.env.mailEnabled) {
      this.logMail(job, content.subject);
      return;
    }

    const transport = this.getTransporter();
    await transport.sendMail({
      from: this.env.get('MAIL_FROM'),
      to: job.to,
      subject: content.subject,
      html: content.html,
      text: content.text,
    });
    this.logger.log(`邮件已发送：${job.kind} -> ${job.to}`);
  }

  /**
   * 没有 SMTP 时把内容打到日志。
   *
   * 验证/重置邮件里唯一的「干货」就是那条链接，把它单独拎出来醒目标注，
   * 本地开发就不用去翻 HTML 里的 href 了。
   */
  private logMail(job: MailJob, subject: string): void {
    const link = 'link' in job ? job.link : '(无链接)';
    this.logger.log(
      [
        '未配置 SMTP，邮件内容打印如下：',
        `  收件人: ${job.to}`,
        `  主题:   ${subject}`,
        `  链接:   ${link}`,
      ].join('\n'),
    );
  }

  private getTransporter(): Transporter {
    if (this.transporter) return this.transporter;
    const user = this.env.get('SMTP_USER');
    this.transporter = nodemailer.createTransport({
      host: this.env.get('SMTP_HOST'),
      port: this.env.get('SMTP_PORT'),
      secure: this.env.get('SMTP_SECURE'),
      ...(user ? { auth: { user, pass: this.env.get('SMTP_PASSWORD') } } : {}),
    });
    return this.transporter;
  }
}
