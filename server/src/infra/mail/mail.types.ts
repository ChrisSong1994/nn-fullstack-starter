/**
 * 邮件任务的数据结构。放进队列的就是它，落库/日志里也能直接看懂。
 */
export type MailJob =
  | { kind: 'verify-email'; to: string; name: string; link: string; expiresInMinutes: number }
  | { kind: 'reset-password'; to: string; name: string; link: string; expiresInMinutes: number }
  | { kind: 'raw'; to: string; subject: string; html: string; text: string };

export type MailJobKind = MailJob['kind'];

export interface MailContent {
  subject: string;
  html: string;
  text: string;
}
