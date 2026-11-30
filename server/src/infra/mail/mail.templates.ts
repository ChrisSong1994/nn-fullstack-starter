/**
 * 邮件模板。样式全部内联 —— 邮件客户端不吃 <style> 外链和 class，
 * 简单点反而不容易在 Outlook 里散架。
 */
import type { MailContent, MailJob } from './mail.types.js';

function layout(title: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="zh-CN">
  <body style="margin:0;padding:24px;background:#f5f5f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,'PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif;color:#1f1f1f;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border-radius:12px;padding:32px;">
      <h1 style="margin:0 0 16px;font-size:20px;font-weight:600;">${title}</h1>
      ${bodyHtml}
      <hr style="margin:32px 0 16px;border:none;border-top:1px solid #f0f0f0;" />
      <p style="margin:0;font-size:12px;color:#8c8c8c;">如果这封邮件不是你触发的，忽略它即可。</p>
    </div>
  </body>
</html>`;
}

function button(link: string, label: string): string {
  return `<p style="margin:0 0 24px;">
    <a href="${link}" style="display:inline-block;background:#1677ff;color:#ffffff;text-decoration:none;padding:10px 20px;border-radius:6px;font-size:14px;">${label}</a>
  </p>
  <p style="margin:0 0 8px;font-size:13px;color:#595959;">按钮点不动的话，把下面的链接复制到浏览器：</p>
  <p style="margin:0;font-size:13px;word-break:break-all;"><a href="${link}" style="color:#1677ff;">${link}</a></p>`;
}

/** 把队列里的任务渲染成可发送的内容。 */
export function renderMail(job: MailJob): MailContent {
  switch (job.kind) {
    case 'verify-email':
      return {
        subject: '验证你的邮箱',
        html: layout(
          `你好，${job.name}`,
          `<p style="margin:0 0 24px;font-size:14px;line-height:1.6;">点击下面的按钮完成邮箱验证，链接 ${job.expiresInMinutes} 分钟内有效。</p>
           ${button(job.link, '验证邮箱')}`,
        ),
        text: `你好，${job.name}\n\n请在 ${job.expiresInMinutes} 分钟内打开下面的链接完成邮箱验证：\n${job.link}\n`,
      };
    case 'reset-password':
      return {
        subject: '重置密码',
        html: layout(
          `你好，${job.name}`,
          `<p style="margin:0 0 24px;font-size:14px;line-height:1.6;">点击下面的按钮设置新密码，链接 ${job.expiresInMinutes} 分钟内有效。</p>
           ${button(job.link, '重置密码')}`,
        ),
        text: `你好，${job.name}\n\n请在 ${job.expiresInMinutes} 分钟内打开下面的链接重置密码：\n${job.link}\n`,
      };
    case 'raw':
      return { subject: job.subject, html: job.html, text: job.text };
  }
}
